import { createApp } from './app.js';
import { connectDatabase } from './db.js';

const { DATABASE_URL, JWT_SECRET, OLLAMA_MODEL } = process.env;
const port = Number(process.env.PORT ?? 4173);
const host = process.env.HOST ?? '127.0.0.1';
const retentionDays = Number(process.env.RETENTION_DAYS ?? 7);
const base = process.env.APP_ORIGIN ?? `http://127.0.0.1:${port}`;
if (!DATABASE_URL || !JWT_SECRET || JWT_SECRET.length < 32) {
  throw new Error('Set DATABASE_URL and a JWT_SECRET of at least 32 characters, or use npm run local.');
}
if (!Number.isInteger(retentionDays) || retentionDays < 1) throw new Error('RETENTION_DAYS must be a positive integer.');
if (OLLAMA_MODEL?.endsWith('-cloud') || OLLAMA_MODEL?.includes(':cloud')) throw new Error('Use a local Ollama model.');
const db = connectDatabase(DATABASE_URL);
const { server, io } = createApp(db, {
  origins: [...new Set([base, `http://localhost:${port}`, ...((process.env.DEV_ORIGIN ?? '').split(',').filter(Boolean))])],
  jwtSecret: JWT_SECRET, secureCookies: process.env.SECURE_COOKIES === 'true',
  trustProxy: process.env.TRUST_PROXY === 'true',
  model: { model: OLLAMA_MODEL, url: process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434' }
});

async function clean() {
  const cutoff = new Date(Date.now() - retentionDays * 86400000);
  await db.$transaction([
    db.aIAnalysis.deleteMany({ where: { incident: { events: { some: { logEvent: { receivedAt: { lt: cutoff } } } } } } }),
    db.logEvent.deleteMany({ where: { receivedAt: { lt: cutoff } } }),
    db.user.deleteMany({ where: { demo: true, createdAt: { lt: cutoff } } })
  ]);
}
await db.$connect();
await clean();
const cleanup = setInterval(() => void clean().catch(error => console.error('Retention cleanup failed', error.code ?? '')), 3600000);
cleanup.unref();
server.listen(port, host, () => console.log(`GhostTrace is ready at ${base}`));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    clearInterval(cleanup);
    io.close(async () => db.$disconnect());
  });
}
