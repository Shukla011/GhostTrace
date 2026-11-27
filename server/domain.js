import { z } from 'zod';

export const levels = ['INFO', 'WARN', 'ERROR', 'FATAL'];
export const severities = ['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
export const serviceTypes = ['FRONTEND', 'BACKEND', 'DATABASE', 'AUTH', 'EXTERNAL_API', 'OTHER'];
export const statuses = ['OPEN', 'INVESTIGATING', 'MITIGATED', 'RESOLVED'];
export const healthStatuses = ['HEALTHY', 'DEGRADED', 'UNHEALTHY', 'UNKNOWN'];
export const defaults = { errorCount: 3, slowCount: 3, slowMs: 800, windowSeconds: 60 };
export const ordered = [{ timestamp: 'asc' }, { receivedAt: 'asc' }, { id: 'asc' }];
export const newest = ordered.map(entry => Object.fromEntries(Object.keys(entry).map(key => [key, 'desc'])));
export const eventSchema = z.object({
  serviceId: z.uuid(),
  eventKey: z.string().trim().min(1).max(150),
  level: z.enum(levels),
  message: z.string().trim().min(1).max(2000),
  eventType: z.string().trim().toUpperCase().regex(/^[A-Z0-9_:-]{1,80}$/),
  timestamp: z.iso.datetime({ offset: true }),
  statusCode: z.number().int().min(100).max(599).optional(),
  responseTimeMs: z.number().int().min(0).max(3600000).optional(),
  traceId: z.string().trim().min(1).max(150).optional(),
  metadata: z.record(z.string(), z.json()).default({})
});
export const detectionSchema = z.object({
  errorCount: z.number().int().min(2).max(50),
  slowCount: z.number().int().min(2).max(50),
  slowMs: z.number().int().min(50).max(60000),
  windowSeconds: z.number().int().min(5).max(600)
});

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const secretKey = /authorization|password|passwd|passphrase|api[-_ ]?key|token|secret|cookie|private[-_ ]?key|credential|session|email|phone|ssn|credit[-_ ]?card/i;
export function redactText(value) {
  return value
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi, '[redacted]')
    .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9+/_=.~-]+/gi, '[redacted]')
    .replace(/\b(?:eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|gt_[a-f0-9]{48}|(?:sk|ghp|gho|xoxb)[_-][A-Za-z0-9_-]{10,})\b/gi, '[redacted]')
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[redacted]@')
    .replace(/(["']?(?:password|passwd|passphrase|api[-_ ]?key|access[-_ ]?token|refresh[-_ ]?token|token|secret|authorization|proxy-authorization|set-cookie|cookie|credential|session)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}]+)/gi, '$1[redacted]')
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[redacted]');
}
export function sanitize(value) {
  if (typeof value === 'string') return redactText(value);
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      redactText(key), secretKey.test(key) ? '[redacted]' : sanitize(item)
    ]));
  }
  return value;
}

export function classify(event, config) {
  if (event.level === 'FATAL') return { severity: 'CRITICAL', health: 'UNHEALTHY', rule: 'failure', immediate: true };
  if (event.eventType === 'HEALTH_CHECK_FAILED') return { severity: 'HIGH', health: 'UNHEALTHY', rule: 'failure', immediate: true };
  if (event.level === 'ERROR') return { severity: 'HIGH', health: 'UNHEALTHY', rule: 'failure' };
  if (event.eventType === 'HEALTH_CHECK_PASSED' || event.eventType === 'SERVICE_RECOVERED') return { severity: 'INFO', health: 'HEALTHY' };
  if (event.responseTimeMs >= config.slowMs) return { severity: 'MEDIUM', health: 'DEGRADED', rule: 'latency' };
  if (event.level === 'WARN') return { severity: 'LOW', health: 'DEGRADED' };
  return { severity: 'INFO' };
}

export function dependents(serviceId, edges) {
  const incoming = new Map();
  for (const { sourceServiceId, targetServiceId } of edges) {
    if (!incoming.has(targetServiceId)) incoming.set(targetServiceId, []);
    incoming.get(targetServiceId).push(sourceServiceId);
  }
  const found = new Set([serviceId]);
  const queue = [serviceId];
  for (let i = 0; i < queue.length; i++) {
    for (const source of incoming.get(queue[i]) ?? []) {
      if (found.has(source)) continue;
      found.add(source);
      queue.push(source);
    }
  }
  return queue;
}

export function fingerprint(projectId, serviceId, eventType) {
  return [projectId, serviceId, eventType].join(':');
}

export async function lockProject(tx, projectId) {
  await tx.$queryRaw`SELECT 1::int AS locked FROM "Project" WHERE "id" = ${projectId} FOR UPDATE`;
}
