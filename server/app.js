import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import express from 'express';
import helmet from 'helmet';
import { Server } from 'socket.io';
import { z, ZodError } from 'zod';
import { createAuth, limiter } from './auth.js';
import { createDemo } from './demo.js';
import { HttpError } from './domain.js';
import { createIngest } from './ingestion.js';
import { incidentRoutes } from './incidents.js';
import { keyHash, workspaceRoutes } from './workspaces.js';

const send = (res, data, status = 200) => res.status(status).json({ success: true, data });
const room = id => `project:${id}`;

export function createApp(db, options) {
  const app = express();
  const server = createServer(app);
  const validOrigin = origin => !origin || options.origins.includes(origin);
  const io = new Server(server, { allowRequest: (req, done) => done(null, validOrigin(req.headers.origin)) });
  const publish = (projectId, event, data) => io.to(room(projectId)).emit(event, data);
  const ingest = createIngest(db, publish);
  const demo = createDemo(db, ingest, publish);
  const auth = createAuth(db, options, demo);
  const destructive = new Set(['POST', 'PATCH', 'DELETE', 'PUT']);

  app.disable('x-powered-by');
  if (options.trustProxy) app.set('trust proxy', 1);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        'script-src': ["'self'"], 'style-src': ["'self'", "'unsafe-inline'"],
        'connect-src': ["'self'", ...options.origins, ...options.origins.map(origin => origin.replace(/^http/, 'ws'))],
        'upgrade-insecure-requests': options.secureCookies ? [] : null
      }
    }
  }));
  app.use('/api/v1', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (destructive.has(req.method) && req.path !== '/events/ingest') {
      if (!validOrigin(req.headers.origin) || req.get('Sec-Fetch-Site') === 'cross-site') {
        return next(new HttpError(403, 'Request origin is not allowed.'));
      }
    }
    next();
  }, express.json({ limit: '32kb' }));

  const router = express.Router();
  router.get('/health', async (_req, res) => {
    try {
      await db.$queryRaw`SELECT 1`;
      send(res, { status: 'ok', ai: options.model.model ? 'ollama' : 'rules' });
    } catch {
      throw new HttpError(503, 'Database unavailable.');
    }
  });
  router.post('/events/ingest', limiter(1200, 60000), async (req, res) => {
    const value = req.get('X-API-Key');
    if (!value || !/^gt_[a-f0-9]{48}$/.test(value)) throw new HttpError(401, 'Valid ingestion key required.');
    const key = await db.apiKey.findFirst({ where: { keyHash: keyHash(value), revokedAt: null } });
    if (!key) throw new HttpError(401, 'Invalid ingestion key.');
    const result = await ingest(key.projectId, req.body, key.id);
    send(res, {
      eventId: result.event.id, duplicate: result.duplicate,
      incidentCreated: Boolean(result.incidentCreated), incidentId: result.incident?.id ?? null
    }, result.duplicate ? 200 : 201);
  });
  router.use(limiter(600, 60000));
  router.post('/incidents/:id/analyze', limiter(12, 60000));
  auth.routes(router, send);
  workspaceRoutes(router, { db, auth, demo, publish, send, simulationDelay: options.simulationDelay });
  incidentRoutes(router, { db, auth, publish, send, model: options.model });
  router.use((_req, _res, next) => next(new HttpError(404, 'API endpoint not found.')));
  app.use('/api/v1', router);

  const dist = resolve('dist');
  if (existsSync(resolve(dist, 'index.html'))) {
    app.use(express.static(dist));
    app.get('/{*path}', (_req, res) => res.sendFile(resolve(dist, 'index.html')));
  }
  app.use((error, _req, res, _next) => {
    let status = 500;
    let message = 'An unexpected error occurred.';
    if (error instanceof HttpError) ({ status, message } = error);
    else if (error instanceof ZodError) {
      status = 400;
      message = error.issues.map(issue => `${issue.path.join('.') || 'request'}: ${issue.message}`).join(' · ');
    } else if (error.code === 'P2002') {
      status = 409;
      message = 'A record with these details already exists.';
    } else if (['P2003', 'P2025'].includes(error.code)) {
      status = 404;
      message = 'A required record is no longer available.';
    } else if (error.type === 'entity.too.large' || error.type === 'entity.parse.failed') {
      status = error.status;
      message = status === 413 ? 'Request exceeds 32 KB.' : 'Request contains invalid JSON.';
    } else {
      console.error(error.name, error.code ?? '');
    }
    res.status(status).json({ success: false, error: message });
  });

  io.use(async (socket, next) => {
    try {
      const user = await auth.read(socket.request.headers.cookie);
      if (!user) return next(new Error('Session unavailable.'));
      socket.data.userId = user.id;
      next();
    } catch {
      next(new Error('Session unavailable.'));
    }
  });
  io.on('connection', socket => {
    socket.on('project:subscribe', async (value, acknowledge) => {
      const reply = typeof acknowledge === 'function' ? acknowledge : () => {};
      const id = z.uuid().safeParse(value);
      if (!id.success) return reply({ ok: false });
      try {
        const project = await db.project.findFirst({ where: { id: id.data, userId: socket.data.userId } });
        if (!project) return reply({ ok: false });
        await socket.join(room(project.id));
        reply({ ok: true });
      } catch {
        reply({ ok: false });
      }
    });
    socket.on('project:unsubscribe', value => {
      if (typeof value === 'string') void socket.leave(room(value));
    });
  });
  return { app, server, io, ingest, demo };
}
