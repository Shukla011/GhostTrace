import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { HttpError } from './domain.js';

const roster = [
  ['Frontend', 'FRONTEND'], ['API Gateway', 'BACKEND'], ['Auth Service', 'AUTH'],
  ['Order Service', 'BACKEND'], ['Database', 'DATABASE']
];
const links = [[0, 1], [1, 2], [1, 3], [3, 4]];
export const scenarios = ['normal', 'database', 'latency', 'auth', 'external', 'recovery'];
const healthy = roster.map(([name], index) => [index, 'INFO', 'HEALTH_CHECK_PASSED', `${name} health check passed`, 23 + index * 13, 200]);

const streams = {
  normal: [
    [0, 'INFO', 'PAGE_VIEW', 'Order history requested', 32, 200],
    [1, 'INFO', 'REQUEST_FORWARDED', 'Forwarded GET /orders to Order Service', 67, 200],
    [2, 'INFO', 'AUTH_VERIFIED', 'Session verified', 24, 200],
    [4, 'INFO', 'QUERY_COMPLETE', 'Order history query completed', 28, 200],
    [3, 'INFO', 'ORDERS_LOADED', 'Order history response assembled', 91, 200]
  ],
  database: [
    [0, 'INFO', 'PAGE_VIEW', 'User requested order history', 21, 200],
    [1, 'INFO', 'REQUEST_FORWARDED', 'Request forwarded to Order Service', 44, 200],
    [2, 'INFO', 'AUTH_VERIFIED', 'Session verified', 26, 200],
    [3, 'INFO', 'QUERY_STARTED', 'Order history query initiated', 73, 200],
    [4, 'WARN', 'QUERY_LATENCY', 'Query latency exceeded the normal baseline', 1700],
    [4, 'ERROR', 'DATABASE_TIMEOUT', 'Database connection timed out', 5000],
    [4, 'ERROR', 'DATABASE_TIMEOUT', 'Database connection timed out on first retry', 5000],
    [4, 'ERROR', 'DATABASE_TIMEOUT', 'Database connection timed out on second retry', 5000],
    [3, 'ERROR', 'UPSTREAM_DATABASE', 'Order history failed while waiting for the database', 5200, 503],
    [1, 'ERROR', 'UPSTREAM_UNAVAILABLE', 'Gateway returned HTTP 503 from Order Service', 5300, 503],
    [0, 'ERROR', 'REQUEST_FAILED', 'Order history could not be loaded', 5480, 503]
  ],
  latency: [0, 1, 2].map(index => [1, 'WARN', 'HIGH_LATENCY', 'Gateway latency exceeded the expected baseline', 1800 + index * 400, 200]),
  auth: [
    [0, 'INFO', 'SIGN_IN', 'Sign-in request submitted', 25],
    [2, 'FATAL', 'AUTH_UNAVAILABLE', 'Authentication service could not initialize its session store', 1200, 503],
    [1, 'ERROR', 'AUTH_UPSTREAM', 'Gateway returned HTTP 503 from Auth Service', 1300, 503]
  ],
  external: [
    [3, 'INFO', 'PROVIDER_CALL', 'Requesting delivery estimate from external provider', 60],
    [5, 'FATAL', 'EXTERNAL_UNAVAILABLE', 'Delivery estimate provider returned HTTP 503', 1900, 503],
    [3, 'ERROR', 'EXTERNAL_UPSTREAM', 'Delivery estimate temporarily unavailable', 2100, 503]
  ]
};

export function createDemo(db, ingest, publish) {
  const running = new Set();
  function send(projectId, services, row, traceId, timestamp = new Date()) {
    const [index, level, eventType, message, responseTimeMs, statusCode] = row;
    return ingest(projectId, {
      eventKey: randomUUID(), serviceId: services[index].id, level, eventType, message, traceId,
      timestamp: timestamp.toISOString(), responseTimeMs, statusCode, metadata: { environment: 'demo' }
    });
  }

  async function seed(projectId) {
    const services = await db.$transaction(async tx => {
      const items = [];
      for (const [name, type] of roster) items.push(await tx.service.create({ data: { projectId, name, type } }));
      await tx.serviceDependency.createMany({
        data: links.map(([source, target]) => ({
          projectId, sourceServiceId: items[source].id, targetServiceId: items[target].id
        }))
      });
      return items;
    });
    const start = Date.now() - 9 * 60000;
    for (let index = 0; index < services.length; index++) {
      await send(projectId, services, healthy[index], undefined, new Date(start + index));
    }
    // Seed recorded traffic through ingestion so charts and counts reflect persisted data.
    for (let minute = 0; minute < 9; minute++) {
      const volume = [5, 9, 6, 12, 8, 16, 10, 13, 8][minute];
      for (let index = 0; index < volume; index++) {
        const row = streams.normal[index % streams.normal.length];
        await send(projectId, services, row, undefined, new Date(start + 1000 + minute * 60000 + index * 2100));
      }
    }
  }

  async function run(projectId, scenario, delay = 340) {
    if (running.has(projectId)) throw new HttpError(409, 'A scenario is already running.');
    running.add(projectId);
    const work = async () => {
      const records = await db.service.findMany({ where: { projectId } });
      const services = roster.map(([name]) => records.find(service => service.name === name));
      if (services.some(service => !service)) throw new HttpError(409, 'Reset the demo to restore its original services.');
      if (scenario === 'external') {
        const external = await db.service.upsert({
          where: { projectId_name: { projectId, name: 'Delivery API' } },
          create: { projectId, name: 'Delivery API', type: 'EXTERNAL_API' }, update: {}
        });
        services.push(external);
        const edge = { projectId, sourceServiceId: services[3].id, targetServiceId: external.id };
        await db.serviceDependency.upsert({
          where: { projectId_sourceServiceId_targetServiceId: edge }, create: edge, update: {}
        });
      }
      const recovery = records.map(record => {
        let index = services.findIndex(service => service.id === record.id);
        if (index === -1) index = services.push(record) - 1;
        return [index, 'INFO', 'SERVICE_RECOVERED', `${record.name} health check passed after recovery`, 38, 200];
      });
      const rows = scenario === 'recovery' ? recovery : streams[scenario];
      const traceId = randomUUID();
      for (const row of rows) {
        await send(projectId, services, row, traceId);
        if (delay) await wait(delay);
      }
    };
    try {
      await work();
      publish(projectId, 'demo:finished', { scenario });
    } catch (error) {
      publish(projectId, 'demo:finished', { scenario, error: error instanceof HttpError ? error.message : 'Simulation could not finish.' });
      throw error;
    } finally {
      running.delete(projectId);
    }
  }

  return {
    seed, run, running,
    async reset(projectId) {
      if (running.has(projectId)) throw new HttpError(409, 'Wait for the current simulation to finish.');
      running.add(projectId);
      try {
        await db.$transaction([
          db.incident.deleteMany({ where: { projectId } }),
          db.service.deleteMany({ where: { projectId } }),
          db.project.update({ where: { id: projectId }, data: { detectionConfig: {} } })
        ]);
        await seed(projectId);
        publish(projectId, 'project:updated', { projectId });
      } finally {
        running.delete(projectId);
      }
    }
  };
}
