import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { HttpError } from './domain.js';

import { roster, links, healthy, streams } from './demo-scenarios.js';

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
