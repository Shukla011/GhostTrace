import { classify, defaults, dependents, HttpError, redactText, statuses } from '../../server/domain.js';
import { reportMarkdown, rules } from '../../server/analysis-report.js';
import { healthy, links, roster, scenarios, streams } from '../../server/demo-scenarios.js';

const user = { id: 'demo-operator', name: 'Demo operator', demo: true };
const project = { id: 'browser-demo', name: 'Order Platform', description: 'Synthetic storefront telemetry', detectionConfig: {} };
const storageKey = 'ghosttrace-hosted-workspace-v1';
const errors = event => ['ERROR', 'FATAL'].includes(event.level);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export function createHostedDemo({ storage, stepDelay = 300, now = Date.now } = {}) {
  const listeners = new Set();
  let state;
  let running = false;
  try {
    state = JSON.parse(storage?.getItem(storageKey) ?? 'null');
  } catch {
    // A new workspace is always available when browser storage is unavailable.
  }

  const save = (name, data) => {
    try { storage?.setItem(storageKey, JSON.stringify(state)); } catch {}
    for (const listener of listeners) listener(name, data);
  };

  function seed() {
    const services = roster.map(([name, type]) => ({ id: crypto.randomUUID(), name, type, status: 'UNKNOWN' }));
    state = {
      services,
      edges: links.map(([source, target]) => ({ id: crypto.randomUUID(), sourceServiceId: services[source].id, targetServiceId: services[target].id })),
      events: [],
      incidents: []
    };
    const start = now() - 9 * 60000;
    for (const [index, row] of healthy.entries()) addEvent(row, null, start + index);
    for (const [minute, count] of [5, 9, 6, 12, 8, 16, 10, 13, 8].entries()) {
      for (let index = 0; index < count; index++) {
        addEvent(streams.normal[index % streams.normal.length], null, start + 1000 + minute * 60000 + index * 2100);
      }
    }
    save('project:updated');
  }

  function addEvent(row, traceId, timestamp = now()) {
    const [index, level, eventType, message, responseTimeMs, statusCode] = row;
    const service = state.services[index];
    const result = classify({ level, eventType, responseTimeMs }, defaults);
    service.status = result.health ?? (service.status === 'UNKNOWN' ? 'HEALTHY' : service.status);
    service.lastSeenAt = new Date(timestamp).toISOString();
    service.responseTimeMs = responseTimeMs;
    const event = {
      id: crypto.randomUUID(), serviceId: service.id, traceId, timestamp: service.lastSeenAt,
      service: { id: service.id, name: service.name }, level, eventType, message, responseTimeMs, statusCode,
      severity: result.severity, healthAfter: service.status, metadata: { environment: 'demo' }
    };
    state.events.push(event);
    if (state.events.length > 1000) state.events.shift();
    return { event, result };
  }

  function graph() {
    const affected = new Set();
    for (const service of state.services) {
      if (service.status === 'UNHEALTHY' || state.incidents.some(record =>
        record.status !== 'RESOLVED' && record.primaryServiceId === service.id)) {
        for (const id of dependents(service.id, state.edges)) affected.add(id);
      }
    }
    return { services: state.services, edges: state.edges, affected: [...affected] };
  }

  function getIncident(record) {
    const { events, baseline, analysis, eventType, affected, ...incident } = record;
    return { ...incident, _count: { events: events.length } };
  }

  function details(record) {
    const topology = graph();
    return {
      incident: getIncident(record), graph: { ...topology, affected: record.affected },
      impacted: state.services.filter(service => record.affected.includes(service.id)),
      events: record.events, baseline: record.baseline, analysis: record.analysis
    };
  }

  async function run(scenario) {
    let failure;
    try {
      if (scenario === 'external' && state.services.length === roster.length) {
        const service = { id: crypto.randomUUID(), name: 'Delivery API', type: 'EXTERNAL_API', status: 'UNKNOWN' };
        state.services.push(service);
        state.edges.push({ id: crypto.randomUUID(), sourceServiceId: state.services[3].id, targetServiceId: service.id });
      }
      const baseline = Object.fromEntries(state.services.map(service => [service.id, service.status]));
      const rows = scenario === 'recovery'
        ? state.services.map((service, index) => [index, 'INFO', 'SERVICE_RECOVERED', `${service.name} health check passed after recovery`, 38, 200])
        : streams[scenario];
      const traceId = crypto.randomUUID();
      const recorded = [];
      let incident;
      for (const row of rows) {
        if (stepDelay) await wait(stepDelay);
        const { event, result } = addEvent(row, traceId);
        recorded.push(event);
        const threshold = result.rule === 'latency' ? defaults.slowCount : defaults.errorCount;
        const matches = result.rule && recorded.filter(item => item.serviceId === event.serviceId &&
          item.eventType === event.eventType && (result.rule === 'latency' ? item.severity === 'MEDIUM' : errors(item))).length;
        if (!incident && (result.immediate || matches >= threshold)) {
          incident = state.incidents.find(item => item.status !== 'RESOLVED' && item.primaryServiceId === event.serviceId && item.eventType === event.eventType);
          if (!incident) {
            incident = {
              id: crypto.randomUUID(), title: `${event.service.name} · ${event.eventType.toLowerCase().replaceAll('_', ' ')}`,
              description: event.message, primaryService: event.service, primaryServiceId: event.serviceId, eventType: event.eventType,
              status: 'OPEN', severity: event.severity, detectedAt: event.timestamp, startedAt: recorded[0].timestamp,
              updatedAt: event.timestamp, lastEventAt: event.timestamp, investigationNotes: '', resolutionNotes: '', resolvedAt: null,
              baseline, events: [], analysis: null, affected: dependents(event.serviceId, state.edges)
            };
            state.incidents.unshift(incident);
          }
          incident.events.push(...recorded.slice(0, -1));
        }
        const affected = scenario === 'recovery'
          ? state.incidents.filter(item => item.status !== 'RESOLVED' && item.affected.includes(event.serviceId))
          : incident ? [incident] : [];
        for (const item of affected) {
          item.events.push(event);
          item.updatedAt = event.timestamp;
          item.lastEventAt = event.timestamp;
        }
        save('event:new', event);
      }
    } catch {
      failure = 'The simulation could not finish. Reset the demo and try again.';
    } finally {
      running = false;
      save('demo:finished', failure ? { error: failure } : {});
    }
  }

  function metrics(minutes) {
    const end = Math.floor(now() / 60000) * 60000;
    const step = minutes <= 15 ? 1 : minutes <= 60 ? 5 : minutes <= 360 ? 30 : 60;
    const start = end - (minutes - step) * 60000;
    const events = state.events.filter(record => Date.parse(record.timestamp) >= start);
    const times = events.map(event => event.responseTimeMs).filter(Number.isFinite);
    const buckets = Array.from({ length: minutes / step }, (_, index) => ({
      timestamp: new Date(start + index * step * 60000).toISOString(), total: 0, errors: 0
    }));
    for (const record of events) {
      const bucket = buckets[Math.floor((Date.parse(record.timestamp) - start) / (step * 60000))];
      if (!bucket) continue;
      bucket.total++;
      if (errors(record)) bucket.errors++;
    }
    return {
      ...graph(), healthyServices: state.services.filter(service => service.status === 'HEALTHY').length,
      unhealthyServices: state.services.filter(service => service.status === 'UNHEALTHY').length,
      openIncidents: state.incidents.filter(record => record.status !== 'RESOLVED').length,
      totalEvents: events.length, averageLatency: times.length ? times.reduce((sum, value) => sum + value, 0) / times.length : null,
      errorRate: events.length ? events.filter(errors).length / events.length : 0,
      activity: buckets, recentEvents: events.slice(-6).reverse(), recentIncidents: state.incidents.slice(0, 4).map(getIncident)
    };
  }

  function queryEvents(query) {
    const filter = query.get('q')?.toLowerCase();
    const level = query.get('level');
    const service = query.get('serviceId');
    const from = query.get('from');
    const to = query.get('to');
    const events = state.events.filter(event =>
      (!filter || [event.message, event.eventType, event.service.name, event.traceId].some(value => value?.toLowerCase().includes(filter))) &&
      (!level || event.level === level) && (!service || event.serviceId === service) &&
      (!from || event.timestamp >= from) && (!to || event.timestamp <= to)
    ).reverse();
    const page = Math.max(1, Number(query.get('page')) || 1);
    const limit = 50;
    return { events: events.slice((page - 1) * limit, page * limit), total: events.length, limit, page };
  }

  const missing = () => { throw new HttpError(404, 'This item is unavailable in the browser demo.'); };
  function request(path, method = 'GET', body = {}) {
    const [pathname, search] = path.split('?');
    const query = new URLSearchParams(search);
    const [, group, id, action, operation] = pathname.split('/');
    if (pathname === '/auth/demo' && method === 'POST') {
      if (!state) seed();
      return { user, project };
    }
    if (!state) throw new HttpError(401, 'Launch the demo workspace to continue.');
    if (pathname === '/auth/me') return user;
    if (pathname === '/auth/logout' && method === 'POST') {
      if (running) throw new HttpError(409, 'Wait for the current simulation to finish.');
      state = null;
      save('project:updated');
      return {};
    }
    if (pathname === '/projects') return [project];
    if (group === 'projects' && id === project.id) {
      if (!action) return { ...project, simulationRunning: running };
      if (action === 'metrics') {
        const range = Number(query.get('minutes'));
        return metrics([15, 60, 360, 1440].includes(range) ? range : 15);
      }
      if (action === 'graph') return graph();
      if (action === 'services') return state.services;
      if (action === 'events') return queryEvents(query);
      if (action === 'incidents') return state.incidents.map(getIncident);
      if (action === 'demo' && method === 'POST') {
        if (running) throw new HttpError(409, 'A simulation is already running.');
        if (operation === 'reset') { seed(); return {}; }
        if (operation === 'run' && scenarios.includes(body.scenario)) {
          running = true;
          void run(body.scenario);
          return {};
        }
      }
    }
    if (group === 'events') return state.events.find(event => event.id === id)
      ?? state.incidents.flatMap(record => record.events).find(event => event.id === id) ?? missing();
    if (group === 'services') {
      const service = state.services.find(item => item.id === id);
      if (!service) return missing();
      return {
        ...service, dependencies: state.edges.filter(edge => edge.sourceServiceId === id),
        incidents: state.incidents.filter(record => record.affected.includes(id)).map(getIncident),
        recentErrors: state.events.filter(event => event.serviceId === id && errors(event)).slice(-6).reverse()
      };
    }
    if (group === 'incidents') {
      const record = state.incidents.find(item => item.id === id);
      if (!record) return missing();
      if (!action || action === 'replay') return details(record);
      if (action === 'analyze' && method === 'POST') {
        record.analysis = { ...rules(details(record)), createdAt: new Date(now()).toISOString() };
        save('analysis:completed');
        return record.analysis;
      }
      if (action === 'status' && method === 'PATCH' && statuses.includes(body.status)) {
        record.status = body.status;
        record.updatedAt = new Date(now()).toISOString();
        record.resolvedAt = body.status === 'RESOLVED' ? record.resolvedAt ?? record.updatedAt : null;
        record.investigationNotes = redactText(String(body.investigationNotes ?? '').slice(0, 8000));
        record.resolutionNotes = redactText(String(body.resolutionNotes ?? '').slice(0, 8000));
        save('incident:updated');
        return getIncident(record);
      }
      if (action === 'report') {
        const { incident, events, impacted, analysis } = details(record);
        const report = { incident, events, impacted, analysis };
        return query.get('format') === 'json' ? JSON.stringify(report, null, 2) : reportMarkdown(report);
      }
    }
    return missing();
  }

  return {
    request: (...args) => structuredClone(request(...args)),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
}

let workspace;
export function browserDemo() {
  if (!workspace) {
    let storage;
    try { storage = globalThis.sessionStorage; } catch {}
    workspace = createHostedDemo({ storage });
  }
  return workspace;
}
