import { z } from 'zod';
import { getAnalysis, reportMarkdown } from './analysis.js';
import { HttpError, lockProject, ordered, redactText, statuses } from './domain.js';
import { getGraph } from './workspaces.js';

const incidentInclude = { primaryService: { select: { id: true, name: true, type: true } }, _count: { select: { events: true } } };
const notes = z.string().max(8000).transform(redactText);
const statusesInput = z.object({
  status: z.enum(statuses).optional(), investigationNotes: notes.optional(), resolutionNotes: notes.optional()
});

export function incidentRoutes(router, { db, auth, publish, send, model }) {
  const pending = new Map();
  router.get('/projects/:id/incidents', async (req, res) => send(res, await db.incident.findMany({
    where: { projectId: req.project.id },
    include: incidentInclude, orderBy: [{ detectedAt: 'desc' }, { id: 'asc' }]
  })));
  router.use('/incidents/:id', auth.requireUser, async (req, _res, next) => {
    req.incident = await db.incident.findFirst({
      where: { id: z.uuid().parse(req.params.id), project: { userId: req.user.id } },
      include: incidentInclude
    });
    if (!req.incident) throw new HttpError(404, 'Incident not found.');
    next();
  });

  const analysisFor = incidentId => db.aIAnalysis.findUnique({ where: { incidentId } });
  const eventsFor = incident => db.logEvent.findMany({
    where: { projectId: incident.projectId, incidents: { some: { incidentId: incident.id } } },
    orderBy: ordered, include: { service: { select: { id: true, name: true, type: true } } }
  });

  async function details(incident) {
    const [graph, events, analysis] = await Promise.all([
      getGraph(db, incident.projectId), eventsFor(incident), analysisFor(incident.id)
    ]);
    const impacted = graph.services.filter(service => incident.affectedServiceIds.includes(service.id));
    return { incident, events, impacted, graph: { ...graph, affected: incident.affectedServiceIds }, analysis };
  }

  router.get('/incidents/:id', async (req, res) => send(res, await details(req.incident)));
  router.get('/incidents/:id/events', async (req, res) => send(res, await eventsFor(req.incident)));
  router.patch('/incidents/:id/status', async (req, res) => {
    const data = statusesInput.parse(req.body);
    const result = await db.$transaction(async tx => {
      await lockProject(tx, req.incident.projectId);
      const record = await tx.incident.findUnique({ where: { id: req.incident.id } });
      if (!record) throw new HttpError(404, 'Incident not found.');
      if (data.status && data.status !== 'RESOLVED' && record.status === 'RESOLVED') {
        const open = await tx.incident.findFirst({
          where: { projectId: record.projectId, fingerprint: record.fingerprint, status: { not: 'RESOLVED' } }
        });
        if (open) throw new HttpError(409, 'A newer incident for this failure is already open.');
      }
      const resolvedAt = data.status === 'RESOLVED' ? record.resolvedAt ?? new Date() : data.status ? null : undefined;
      return tx.incident.update({ where: { id: record.id }, data: { ...data, resolvedAt } });
    });
    publish(result.projectId, 'incident:updated', result);
    send(res, result);
  });

  router.get('/incidents/:id/analysis', async (req, res) => send(res, await analysisFor(req.incident.id)));
  router.post('/incidents/:id/analyze', async (req, res) => {
    const incident = req.incident;
    const existing = pending.get(incident.id);
    if (existing) return send(res, await existing);
    const job = (async () => {
      const context = await details(incident);
      const result = await getAnalysis(db, {
        incident, events: context.events, impacted: context.impacted,
        edges: context.graph.edges.map(({ sourceServiceId, targetServiceId }) => ({ sourceServiceId, targetServiceId }))
      }, model);
      publish(incident.projectId, 'analysis:completed', { incidentId: incident.id, analysis: result });
      return result;
    })();
    pending.set(incident.id, job);
    try {
      send(res, await job);
    } finally {
      pending.delete(incident.id);
    }
  });
  router.get('/incidents/:id/replay', async (req, res) => {
    const { incident, events, graph } = await details(req.incident);
    const included = new Set([...Object.keys(incident.baseline), ...events.map(event => event.serviceId)]);
    send(res, {
      incident, events, baseline: incident.baseline,
      graph: {
        ...graph, services: graph.services.filter(service => included.has(service.id)),
        edges: graph.edges.filter(edge => included.has(edge.sourceServiceId) && included.has(edge.targetServiceId))
      }
    });
  });
  router.get('/incidents/:id/report', async (req, res) => {
    const format = z.enum(['md', 'json']).default('md').parse(req.query.format);
    const context = await details(req.incident);
    const data = { incident: context.incident, impacted: context.impacted, events: context.events, analysis: context.analysis };
    res.attachment(`ghosttrace-${req.incident.id}.${format}`);
    if (format === 'json') return res.json(data);
    res.type('text/markdown').send(reportMarkdown(data));
  });
}
