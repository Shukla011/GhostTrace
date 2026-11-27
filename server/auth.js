import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { parse } from 'cookie';
import jwt from 'jsonwebtoken';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { HttpError } from './domain.js';

const password = z.string().min(8).max(72).refine(value => Buffer.byteLength(value) <= 72, 'Password must fit within 72 bytes.');
const credentials = z.object({ email: z.email().trim().toLowerCase().max(254), password });
const register = credentials.extend({ name: z.string().trim().min(1).max(80) });
const dummyHash = bcrypt.hashSync('ghosttrace-timing-placeholder', 12);
const publicUser = { id: true, name: true, email: true, demo: true };
const cookieName = 'ghosttrace_session';

export function limiter(limit, windowMs) {
  return rateLimit({
    limit, windowMs, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ success: false, error: 'Too many requests. Try again shortly.' })
  });
}

export function createAuth(db, options, demo) {
  const cookie = { httpOnly: true, sameSite: 'lax', secure: options.secureCookies, path: '/' };
  const session = (res, user) => {
    const maxAge = user.demo ? 86400 : 604800;
    const token = jwt.sign({}, options.jwtSecret, {
      subject: user.id, expiresIn: maxAge, issuer: 'ghosttrace', algorithm: 'HS256'
    });
    res.cookie(cookieName, token, { ...cookie, maxAge: maxAge * 1000 });
  };

  async function read(header) {
    const token = parse(header ?? '')[cookieName];
    if (!token) return null;
    let identity;
    try {
      identity = jwt.verify(token, options.jwtSecret, { issuer: 'ghosttrace', algorithms: ['HS256'] });
    } catch {
      return null;
    }
    return db.user.findUnique({ where: { id: identity.sub }, select: publicUser });
  }

  async function requireUser(req, _res, next) {
    req.user = await read(req.headers.cookie);
    if (!req.user) throw new HttpError(401, 'Sign in or launch a demo workspace.');
    next();
  }

  function routes(router, send) {
    const authLimit = limiter(25, 15 * 60000);
    router.post('/auth/register', authLimit, async (req, res) => {
      const { password: plain, ...profile } = register.parse(req.body);
      const user = await db.user.create({
        data: {
          ...profile, passwordHash: await bcrypt.hash(plain, 12),
          projects: { create: { name: 'My application', description: 'Application monitoring workspace' } }
        },
        select: publicUser
      });
      session(res, user);
      send(res, user, 201);
    });
    router.post('/auth/login', authLimit, async (req, res) => {
      const { email, password: plain } = credentials.parse(req.body);
      const record = await db.user.findUnique({ where: { email } });
      const matches = await bcrypt.compare(plain, record?.demo ? dummyHash : record?.passwordHash ?? dummyHash);
      if (!record || record.demo || !matches) throw new HttpError(401, 'Email or password is incorrect.');
      const { passwordHash, createdAt, ...user } = record;
      session(res, user);
      send(res, user);
    });
    router.post('/auth/demo', authLimit, async (req, res) => {
      const existing = await read(req.headers.cookie);
      if (existing?.demo) {
        const project = await db.project.findFirst({ where: { userId: existing.id } });
        if (project) return send(res, { user: existing, project });
      }
      const record = await db.user.create({
        data: {
          name: 'Demo operator', email: `${randomUUID()}@demo.invalid`, demo: true, passwordHash: '',
          projects: { create: { name: 'Order Platform', description: 'Synthetic storefront telemetry' } }
        }, include: { projects: true }
      });
      const [project] = record.projects;
      try {
        await demo.seed(project.id);
      } catch (error) {
        await db.user.delete({ where: { id: record.id } });
        throw error;
      }
      const { id, name, email, demo: isDemo } = record;
      const user = { id, name, email, demo: isDemo };
      session(res, user);
      send(res, { user, project }, 201);
    });
    router.post('/auth/logout', (_req, res) => {
      res.clearCookie(cookieName, cookie);
      send(res, {});
    });
    router.get('/auth/me', requireUser, (req, res) => send(res, req.user));
    router.patch('/auth/me', requireUser, authLimit, async (req, res) => {
      if (req.user.demo) throw new HttpError(403, 'Create an account to edit your profile.');
      const schema = z.object({
        name: z.string().trim().min(1).max(80).optional(),
        currentPassword: password.optional(),
        newPassword: password.optional()
      });
      const { name, currentPassword, newPassword } = schema.parse(req.body);
      let passwordHash;
      if (newPassword) {
        const record = await db.user.findUniqueOrThrow({ where: { id: req.user.id } });
        if (!currentPassword || !await bcrypt.compare(currentPassword, record.passwordHash)) {
          throw new HttpError(401, 'Current password is incorrect.');
        }
        passwordHash = await bcrypt.hash(newPassword, 12);
      }
      const updated = await db.user.update({ where: { id: req.user.id }, data: { name, passwordHash }, select: publicUser });
      send(res, updated);
    });
  }
  return { read, requireUser, routes };
}
