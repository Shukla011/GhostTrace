import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { defaults, dependents, detectionSchema, healthStatuses, HttpError, levels, lockProject, newest, redactText, serviceTypes } from './domain.js';

export const keyHash = value => createHash('sha256').update(value).digest('hex');
const id = z.uuid();
const name = z.string().trim().min(1).max(80).transform(redactText);
const projectInput = z.object({ name, description: z.string().trim().max(500).transform(redactText).optional() });
const serviceInput = z.object({ name, type: z.enum(serviceTypes) });
const keySelect = { id: true, name: true, keyPrefix: true, createdAt: true, revokedAt: true };
export const withService = { service: { select: { id: true, name: true, type: true } } };
export async function getGraph(db, projectId) {
  const [services, edges, incidents] = await Promise.all([
    db.service.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } }),
    db.serviceDependency.findMany({ where: { projectId } }),
    db.incident.findMany({ where: { projectId, status: { not: 'RESOLVED' } }, select: { primaryServiceId: true } })
  ]);
  const sources = new Set([
    ...incidents.map(record => record.primaryServiceId),
    ...services.filter(record => record.status === 'UNHEALTHY').map(record => record.id)
  ]);
  const affected = [...new Set([...sources].flatMap(source => dependents(source, edges)))];
  return { services, edges, affected };
}

export function workspaceRoutes(router, { db, auth, demo, publish, send, simulationDelay }) {
  const user = auth.requireUser;
  const project = async (req, _res, next) => {
    req.project = await db.project.findFirst({ where: { id: id.parse(req.params.id), userId: req.user.id } });
    if (!req.project) throw new HttpError(404, 'Workspace not found.');
    next();
  };
  const registeredService = async (req, _res, next) => {
    req.service = await db.service.findFirst({
      where: { id: id.parse(req.params.id), project: { userId: req.user.id } }
    });
    if (!req.service) throw new HttpError(404, 'Service not found.');
    next();
  };

  router.get('/projects', user, async (req, res) => send(res, await db.project.findMany({
    where: { userId: req.user.id }, orderBy: { createdAt: 'asc' }
  })));
  router.post('/projects', user, async (req, res) => {
    if (req.user.demo) throw new HttpError(403, 'Create an account to add a workspace.');
    send(res, await db.project.create({ data: { ...projectInput.parse(req.body), userId: req.user.id } }), 201);
  });
  router.use('/projects/:id', user, project);
  router.get('/projects/:id', (req, res) => send(res, { ...req.project, simulationRunning: demo.running.has(req.project.id) }));
  router.patch('/projects/:id', async (req, res) => {
    const schema = projectInput.partial().extend({ detectionConfig: detectionSchema.optional() });
    const record = await db.project.update({ where: { id: req.project.id }, data: schema.parse(req.body) });
    publish(record.id, 'project:updated', { projectId: record.id });
    send(res, record);
  });
  router.get('/projects/:id/services', async (req, res) => send(res, (await getGraph(db, req.project.id)).services));
  router.post('/projects/:id/services', async (req, res) => {
    const service = await db.service.create({ data: { ...serviceInput.parse(req.body), projectId: req.project.id } });
    publish(req.project.id, 'service:updated', service);
    send(res, service, 201);
  });
  router.get('/services/:id', user, registeredService, async (req, res) => {
    const { id: serviceId, projectId } = req.service;
    const [recentErrors, incidents, graph] = await Promise.all([
      db.logEvent.findMany({ where: { projectId, serviceId, level: { in: ['ERROR', 'FATAL'] } }, orderBy: newest, take: 8 }),
      db.incident.findMany({ where: { projectId, OR: [{ primaryServiceId: serviceId }, { affectedServiceIds: { has: serviceId } }] }, orderBy: { detectedAt: 'desc' }, take: 8 }),
      getGraph(db, projectId)
    ]);
    send(res, { ...req.service, recentErrors, incidents, dependencies: graph.edges.filter(edge => edge.sourceServiceId === serviceId) });
  });
  router.patch('/services/:id', user, registeredService, async (req, res) => {
    const schema = serviceInput.partial().extend({ status: z.enum(healthStatuses).optional() });
    const service = await db.service.update({
      where: { id: req.service.id }, data: schema.parse(req.body)
    });
    publish(service.projectId, 'service:updated', service);
    send(res, service);
  });
  router.get('/projects/:id/graph', async (req, res) => send(res, await getGraph(db, req.project.id)));
  router.post('/projects/:id/dependencies', async (req, res) => {
    const edge = z.object({ sourceServiceId: id, targetServiceId: id })
      .refine(value => value.sourceServiceId !== value.targetServiceId, 'Select two different services.').parse(req.body);
    const projectId = req.project.id;
    const count = await db.service.count({ where: { projectId, id: { in: [edge.sourceServiceId, edge.targetServiceId] } } });
    if (count !== 2) throw new HttpError(404, 'Select services in this workspace.');
    const stored = await db.serviceDependency.create({ data: { ...edge, projectId } });
    publish(projectId, 'project:updated', { projectId });
    send(res, stored, 201);
  });
  router.delete('/projects/:id/dependencies/:edgeId', async (req, res) => {
    const { count } = await db.serviceDependency.deleteMany({ where: { id: id.parse(req.params.edgeId), projectId: req.project.id } });
    if (!count) throw new HttpError(404, 'Dependency not found.');
    publish(req.project.id, 'project:updated', { projectId: req.project.id });
    send(res, {});
  });

  router.get('/projects/:id/events', async (req, res) => {
    const filters = z.object({
      serviceId: id.optional(), level: z.enum(levels).optional(),
      from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional(),
      q: z.string().trim().max(180).optional(), page: z.coerce.number().int().min(1).max(100000).default(1),
      limit: z.coerce.number().int().min(1).max(50).default(50)
    }).parse(req.query);
    const { serviceId, level, from, to, q, page, limit } = filters;
    const where = {
      projectId: req.project.id, serviceId, level,
      timestamp: { gte: from ? new Date(from) : undefined, lte: to ? new Date(to) : undefined },
      ...(q ? { OR: [
        { message: { contains: q, mode: 'insensitive' } },
        { eventType: { contains: q.toUpperCase() } },
        { service: { name: { contains: q, mode: 'insensitive' } } },
        { traceId: { contains: q, mode: 'insensitive' } }
      ] } : {})
    };
    const [events, total] = await db.$transaction([
      db.logEvent.findMany({ where, include: withService, orderBy: newest, skip: (page - 1) * limit, take: limit }),
      db.logEvent.count({ where })
    ], { isolationLevel: 'RepeatableRead' });
    send(res, { events, total, page, limit });
  });
  router.get('/events/:id', user, async (req, res) => {
    const event = await db.logEvent.findFirst({
      where: { id: id.parse(req.params.id), project: { userId: req.user.id } }, include: withService
    });
    if (!event) throw new HttpError(404, 'Event not found.');
    send(res, event);
  });
  router.get('/projects/:id/metrics', async (req, res) => {
    const projectId = req.project.id;
    const range = z.coerce.number().int().refine(value => [15, 60, 360, 1440].includes(value)).default(15).parse(req.query.minutes);
    const stride = { 15: 1, 60: 5, 360: 30, 1440: 120 }[range] * 60000;
    const end = Date.now();
    const boundary = Math.floor(end / stride) * stride;
    const start = new Date(boundary - (range * 60000 - stride));
    const timestamp = { gte: start, lte: new Date(end) };
    const [graph, openIncidents, aggregate, errorCount, buckets, recentEvents, recentIncidents] = await Promise.all([
      getGraph(db, projectId),
      db.incident.count({ where: { projectId, status: { not: 'RESOLVED' } } }),
      db.logEvent.aggregate({ where: { projectId, timestamp }, _count: true, _avg: { responseTimeMs: true } }),
      db.logEvent.count({ where: { projectId, timestamp, level: { in: ['ERROR', 'FATAL'] } } }),
      db.$queryRaw`SELECT floor(extract(epoch from "timestamp") * 1000 / ${stride})::bigint AS bucket,
        count(*)::int AS total, count(*) FILTER (WHERE level IN ('ERROR', 'FATAL'))::int AS errors
        FROM "LogEvent" WHERE "projectId" = ${projectId} AND "timestamp" >= ${start} AND "timestamp" <= ${new Date(end)}
        GROUP BY bucket`,
      db.logEvent.findMany({ where: { projectId, timestamp }, include: withService, orderBy: newest, take: 6 }),
      db.incident.findMany({ where: { projectId }, include: { primaryService: true }, orderBy: { detectedAt: 'desc' }, take: 4 })
    ]);
    const lookup = new Map(buckets.map(bucket => [Number(bucket.bucket), bucket]));
    const activity = Array.from({ length: range * 60000 / stride }, (_, index) => {
      const milliseconds = start.getTime() + index * stride;
      const bucket = lookup.get(milliseconds / stride);
      return { timestamp: new Date(milliseconds), total: bucket?.total ?? 0, errors: bucket?.errors ?? 0 };
    });
    send(res, {
      services: graph.services, affected: graph.affected, openIncidents,
      healthyServices: graph.services.filter(service => service.status === 'HEALTHY').length,
      unhealthyServices: graph.services.filter(service => service.status === 'UNHEALTHY').length,
      totalEvents: aggregate._count, averageLatency: aggregate._avg.responseTimeMs,
      errorRate: aggregate._count ? errorCount / aggregate._count : 0,
      activity, recentEvents, recentIncidents
    });
  });
  router.post('/projects/:id/keys', async (req, res) => {
    const { label } = z.object({ label: name }).parse(req.body);
    const value = `gt_${randomBytes(24).toString('hex')}`;
    const record = await db.apiKey.create({
      data: { projectId: req.project.id, name: label, keyPrefix: value.slice(0, 11), keyHash: keyHash(value) }, select: keySelect
    });
    send(res, { ...record, key: value }, 201);
  });
  router.get('/projects/:id/keys', async (req, res) => send(res, await db.apiKey.findMany({
    where: { projectId: req.project.id }, select: keySelect, orderBy: { createdAt: 'desc' }
  })));
  router.delete('/keys/:id', user, async (req, res) => {
    const key = await db.apiKey.findFirst({
      where: { id: id.parse(req.params.id), project: { userId: req.user.id } }
    });
    if (!key) throw new HttpError(404, 'Ingestion key not found.');
    await db.$transaction(async tx => {
      await lockProject(tx, key.projectId);
      await tx.apiKey.updateMany({ where: { id: key.id, revokedAt: null }, data: { revokedAt: new Date() } });
    });
    send(res, {});
  });
  router.post('/projects/:id/demo/run', (req, res) => {
    if (!req.user.demo) throw new HttpError(403, 'Launch an isolated demo workspace to run a scenario.');
    const { scenario } = z.object({ scenario: z.enum(['normal', 'database', 'latency', 'auth', 'external', 'recovery']) }).parse(req.body);
    if (demo.running.has(req.project.id)) throw new HttpError(409, 'A scenario is already running.');
    void demo.run(req.project.id, scenario, simulationDelay).catch(error => console.error('Simulation failed', error.name, error.code ?? ''));
    send(res, { scenario }, 202);
  });
  router.post('/projects/:id/demo/reset', async (req, res) => {
    if (!req.user.demo) throw new HttpError(403, 'This action is only available in demo workspaces.');
    await demo.reset(req.project.id);
    send(res, { defaults });
  });
  return project;
}
