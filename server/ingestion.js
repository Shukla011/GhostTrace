import { createHash } from 'node:crypto';
import { classify, defaults, dependents, eventSchema, fingerprint, HttpError, lockProject, newest, ordered, redactText, sanitize, severities } from './domain.js';

const includeService = { service: { select: { id: true, name: true, type: true } } };

export function createIngest(db, publish) {
  return async function ingest(projectId, input, keyId) {
    const { timestamp, metadata, message, traceId, eventKey, ...data } = eventSchema.parse(input);
    const time = new Date(timestamp);
    const storedKey = redactText(eventKey) === eventKey && !eventKey.startsWith('sha256:')
      ? eventKey : 'sha256:' + createHash('sha256').update(eventKey).digest('hex');
    const result = await db.$transaction(async tx => {
      await lockProject(tx, projectId);
      const project = await tx.project.findUnique({ where: { id: projectId } });
      if (!project) throw new HttpError(404, 'Workspace unavailable.');
      if (keyId && !await tx.apiKey.findFirst({ where: { id: keyId, projectId, revokedAt: null } })) {
        throw new HttpError(401, 'Invalid ingestion key.');
      }
      const service = await tx.service.findUnique({
        where: { projectId_id: { projectId, id: data.serviceId } }
      });
      if (!service) throw new HttpError(404, 'Service not found in this workspace.');
      const existing = await tx.logEvent.findUnique({
        where: { projectId_eventKey: { projectId, eventKey: storedKey } },
        include: { incidents: { select: { incidentId: true } } }
      });
      if (existing) return { duplicate: true, event: existing, incident: existing.incidents[0] ? { id: existing.incidents[0].incidentId } : null };

      const config = { ...defaults, ...project.detectionConfig };
      const rule = classify(data, config);
      const prior = await tx.logEvent.findFirst({
        where: { projectId, serviceId: service.id, timestamp: { lte: time } },
        orderBy: newest, select: { healthAfter: true }
      });
      const healthAfter = rule.health ?? prior?.healthAfter ?? 'HEALTHY';
      const event = await tx.logEvent.create({
        data: {
          ...data, projectId, eventKey: storedKey, timestamp: time, message: redactText(message),
          traceId: traceId && redactText(traceId) === traceId ? traceId : undefined,
          metadata: sanitize(metadata), healthAfter, severity: rule.severity
        },
        include: includeService
      });
      // Recompute later informational health snapshots when an earlier state-changing event arrives.
      if (rule.health && service.lastSeenAt && time < service.lastSeenAt) {
        const later = await tx.logEvent.findMany({
          where: { projectId, serviceId: service.id, timestamp: { gt: time } }, orderBy: ordered
        });
        const inherited = [];
        for (const record of later) {
          if (classify(record, config).health) break;
          inherited.push(record.id);
        }
        if (inherited.length) await tx.logEvent.updateMany({
          where: { id: { in: inherited } }, data: { healthAfter }
        });
      }
      const latest = await tx.logEvent.findFirst({
        where: { projectId, serviceId: service.id }, orderBy: newest
      });
      const updatedService = await tx.service.update({
        where: { id: service.id },
        data: { lastSeenAt: latest.timestamp, status: latest.healthAfter, responseTimeMs: latest.responseTimeMs ?? service.responseTimeMs }
      });

      const group = fingerprint(projectId, service.id, data.eventType);
      const repeatedErrors = fingerprint(projectId, service.id, 'REPEATED_SERVICE_ERRORS');
      const active = await tx.incident.findMany({ where: { projectId, status: { not: 'RESOLVED' } } });
      const own = active.find(incident => incident.fingerprint === group)
        ?? (data.level === 'ERROR' ? active.find(incident => incident.fingerprint === repeatedErrors) : undefined);
      const relatedTrace = event.traceId ? await tx.incident.findMany({
        where: {
          projectId, status: { not: 'RESOLVED' },
          events: { some: { logEvent: { traceId: event.traceId } } }
        }
      }) : [];
      const from = new Date(time.getTime() - config.windowSeconds * 1000);
      const until = new Date(time.getTime() + config.windowSeconds * 1000);
      const sample = rule.rule && !own ? await tx.logEvent.findMany({
        where: {
          projectId, serviceId: service.id, timestamp: { gte: from, lte: until },
          incidents: { none: { incident: { primaryServiceId: service.id } } },
          ...(rule.rule === 'latency' ? { severity: 'MEDIUM', eventType: data.eventType } : { level: 'ERROR' })
        },
        orderBy: ordered,
        select: { id: true, traceId: true, timestamp: true, eventType: true }
      }) : [];
      const threshold = rule.rule === 'latency' ? config.slowCount : config.errorCount;
      // A qualifying window must span at most the configured duration, even with late events.
      const windowMs = config.windowSeconds * 1000;
      const findWindow = records => {
        const index = records.findIndex((record, i) => records[i + threshold - 1] &&
          records[i + threshold - 1].timestamp - record.timestamp <= windowMs);
        return index === -1 ? null : records.slice(index, index + threshold);
      };
      const specific = findWindow(sample.filter(record => record.eventType === data.eventType));
      const qualifying = rule.immediate ? [event] : specific ?? findWindow(sample);
      let incident = own;
      let incidentCreated = false;
      if (!incident && qualifying) {
        const mixed = !specific && !rule.immediate && rule.rule === 'failure';
        const edges = await tx.serviceDependency.findMany({ where: { projectId } });
        const affectedServiceIds = dependents(service.id, edges);
        const traces = [...new Set([...qualifying.map(record => record.traceId), event.traceId].filter(Boolean))];
        const context = await tx.logEvent.findMany({
          where: {
            projectId, timestamp: { gte: from, lte: until },
            OR: [
              { id: { in: [...qualifying.map(record => record.id), event.id] } },
              ...(traces.length
                ? [{ traceId: { in: traces } }]
                : [{ serviceId: service.id, timestamp: { gte: from, lte: time } }])
            ]
          },
          orderBy: ordered, select: { id: true, timestamp: true }
        });
        const startedAt = context[0].timestamp;
        const services = await tx.service.findMany({ where: { projectId } });
        const priorStates = await tx.logEvent.findMany({
          where: { projectId, timestamp: { lt: startedAt } },
          distinct: ['serviceId'], orderBy: newest, select: { serviceId: true, healthAfter: true }
        });
        const baseline = Object.fromEntries(services.map(record => [
          record.id, priorStates.find(state => state.serviceId === record.id)?.healthAfter ?? 'UNKNOWN'
        ]));
        incident = await tx.incident.create({
          data: {
            projectId, primaryServiceId: service.id, fingerprint: mixed ? repeatedErrors : group, severity: rule.severity,
            title: `${service.name} · ${mixed ? 'repeated errors' : data.eventType.replaceAll('_', ' ').toLowerCase()}`,
            description: event.message, startedAt, lastEventAt: context.at(-1).timestamp, affectedServiceIds, baseline
          }
        });
        await tx.incidentEvent.createMany({
          data: context.map(record => ({ projectId, incidentId: incident.id, logEventId: record.id }))
        });
        incidentCreated = true;
      }

      const updates = new Map(relatedTrace.map(record => [record.id, record]));
      for (const record of active) {
        if ((record.affectedServiceIds.includes(service.id) && data.eventType === 'SERVICE_RECOVERED') ||
          (record.primaryServiceId === service.id && data.eventType === 'HEALTH_CHECK_PASSED')) {
          updates.set(record.id, record);
        }
      }
      if (own) updates.set(own.id, own);
      updates.delete(incidentCreated ? incident.id : '');
      const updatedIncidents = [];
      for (const record of updates.values()) {
        await tx.incidentEvent.createMany({ data: [{ projectId, incidentId: record.id, logEventId: event.id }], skipDuplicates: true });
        const update = await tx.incident.update({
          where: { id: record.id },
          data: {
            startedAt: time < record.startedAt ? time : record.startedAt,
            lastEventAt: time > record.lastEventAt ? time : record.lastEventAt,
            severity: record.fingerprint === group && severities.indexOf(rule.severity) > severities.indexOf(record.severity) ? rule.severity : record.severity
          }
        });
        updatedIncidents.push(update);
        if (!incident || incident.id === update.id) incident = update;
      }
      return { event, incident, incidentCreated, service: updatedService, updatedIncidents, duplicate: false };
    }, { timeout: 15000 });
    if (!result.duplicate) {
      publish(projectId, 'event:new', result.event);
      publish(projectId, 'service:updated', result.service);
      if (result.incidentCreated) publish(projectId, 'incident:created', result.incident);
      for (const incident of result.updatedIncidents) publish(projectId, 'incident:updated', incident);
    }
    return result;
  };
}
