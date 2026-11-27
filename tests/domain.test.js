import { randomUUID } from 'node:crypto';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { reportMarkdown, validateAnalysis } from '../server/analysis.js';
import { classify, defaults, dependents, eventSchema, fingerprint, sanitize } from '../server/domain.js';

describe('domain rules', () => {
  it('rejects malformed ingestion', () => {
    expect(eventSchema.safeParse({ serviceId: 'invalid', level: 'DEBUG' }).success).toBe(false);
    expect(eventSchema.safeParse({
      serviceId: randomUUID(), eventKey: 'e1', level: 'INFO', message: 'ok',
      eventType: 'success', timestamp: new Date().toISOString(), responseTimeMs: -1
    }).success).toBe(false);
  });

  it('classifies equivalent inputs consistently and separates latency from errors', () => {
    fc.assert(fc.property(fc.constantFrom('INFO', 'WARN', 'ERROR', 'FATAL'), fc.nat(12000), (level, responseTimeMs) => {
      const input = { level, responseTimeMs, eventType: 'TEST' };
      expect(classify(input, defaults)).toEqual(classify({ ...input }, defaults));
    }));
    expect(classify({ level: 'INFO', responseTimeMs: 1600 }, defaults)).toMatchObject({ severity: 'MEDIUM', health: 'DEGRADED' });
    expect(classify({ level: 'ERROR' }, defaults).severity).toBe('HIGH');
    expect(classify({ level: 'FATAL' }, defaults)).toMatchObject({ severity: 'CRITICAL', immediate: true });
    expect(fingerprint('p', 's', 'FAILURE')).toBe('p:s:FAILURE');
  });

  it('traverses cycles once and includes only transitive dependents', () => {
    fc.assert(fc.property(fc.integer({ min: 2, max: 35 }), count => {
      const edges = Array.from({ length: count }, (_, i) => ({
        sourceServiceId: String((i + 1) % count), targetServiceId: String(i)
      }));
      edges.push({ sourceServiceId: 'independent', targetServiceId: 'other' });
      const affected = dependents('0', edges);
      expect(affected).toHaveLength(count);
      expect(new Set(affected).size).toBe(count);
      expect(affected).not.toContain('independent');
    }));
  });

  it('redacts nested secrets and common inline forms', () => {
    const sample = sanitize({
      message: 'Authorization: Bearer abcdef password="secret value" db=postgresql://user:secret@localhost/db',
      metadata: { password: 'value', array: [{ Cookie: 'session=abc', email: 'p@example.com', ok: 1 }] }
    });
    expect(sample.message).not.toMatch(/abcdef|secret value|user:secret/);
    expect(sample.metadata).toEqual({ password: '[redacted]', array: [{ Cookie: '[redacted]', email: '[redacted]', ok: 1 }] });
  });

  it('rejects invented evidence and out-of-scope service names', () => {
    const eventId = randomUUID();
    const scoped = { events: [{ id: eventId }], impacted: [{ name: 'Database' }] };
    const raw = {
      summary: 'Service failed', probableRootCause: 'Likely a timeout', confidence: 'LOW',
      evidence: [{ eventId, explanation: 'A timeout was recorded' }], affectedServices: ['Database'],
      alternativeExplanations: [], recommendations: ['Check health']
    };
    expect(validateAnalysis(raw, scoped)).toMatchObject({ confidence: 'LOW', evidence: raw.evidence });
    expect(() => validateAnalysis({ ...raw, evidence: [{ eventId: randomUUID(), explanation: 'Unknown' }] }, scoped)).toThrow();
    expect(() => validateAnalysis({ ...raw, affectedServices: ['Fake'] }, scoped)).toThrow();
  });

  it('renders plain Markdown reports with escaped user-supplied markup', () => {
    const date = new Date('2026-11-26T10:00:00Z');
    const report = reportMarkdown({
      incident: { id: 'i1', title: '<b>Failure</b>', status: 'OPEN', severity: 'HIGH', startedAt: date, detectedAt: date },
      events: [], impacted: [{ name: 'Database' }], analysis: null
    });
    expect(report).toContain('## Timeline');
    expect(report).toContain('2026-11-26T10:00:00');
    expect(report).not.toContain('<b>');
  });
});
