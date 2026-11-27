import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fc from 'fast-check';
import { io as clientSocket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.js';
import { connectDatabase } from '../server/db.js';

const url = process.env.GHOSTTRACE_TEST_DATABASE_URL;
describe.skipIf(!url)('PostgreSQL and HTTP integration', () => {
  const origin = 'http://127.0.0.1:4173';
  let db, app, owner, outsider, user, project, service, apiKey, listener;
  const cleanUsers = new Set();
  const id = randomUUID();
  const path = route => '/api/v1' + route;
  const model = { url: 'http://127.0.0.1:11434' };
  const eventInput = overrides => ({
    serviceId: service.id, eventKey: randomUUID(), level: 'INFO', message: 'Request complete',
    eventType: 'REQUEST_COMPLETE', timestamp: new Date().toISOString(), ...overrides
  });
  const register = async (agent, name) => {
    const result = await agent.post(path('/auth/register')).send({
      name, email: `${randomUUID()}@test.example`, password: 'demo-test-password'
    }).expect(201);
    cleanUsers.add(result.body.data.id);
    return result.body.data;
  };

  beforeAll(async () => {
    db = connectDatabase(url);
    await db.$connect();
    app = createApp(db, { origins: [origin], jwtSecret: randomUUID(), secureCookies: false, model, simulationDelay: 0 });
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
    listener = `http://127.0.0.1:${app.server.address().port}`;
    owner = request.agent(listener);
    outsider = request.agent(listener);
    user = await register(owner, 'Owner');
    await register(outsider, 'Outsider');
    project = (await owner.get(path('/projects')).expect(200)).body.data[0];
    service = (await owner.post(path(`/projects/${project.id}/services`)).send({ name: 'Database', type: 'DATABASE' }).expect(201)).body.data;
    apiKey = (await owner.post(path(`/projects/${project.id}/keys`)).send({ label: 'Test' }).expect(201)).body.data;
  }, 20000);

  afterAll(async () => {
    if (app) await new Promise(resolve => app.io.close(resolve));
    if (db) {
      await db.user.deleteMany({ where: { id: { in: [...cleanUsers] } } });
      await db.$disconnect();
    }
  });

  it('hashes passwords and keys, authenticates, and rejects foreign origins', async () => {
    const record = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(record.passwordHash).not.toBe('demo-test-password');
    expect((await owner.get(path('/auth/me')).expect(200)).body.data).not.toHaveProperty('passwordHash');
    await request(listener).post(path('/auth/login')).send({ email: user.email, password: 'wrong-password' }).expect(401);
    const login = await request(listener).post(path('/auth/login')).send({ email: user.email, password: 'demo-test-password' }).expect(200);
    expect(login.headers['set-cookie'][0]).toContain('HttpOnly');
    await owner.patch(path(`/projects/${project.id}`)).set('Origin', 'https://other.example').send({ name: 'Rejected' }).expect(403);
    const keys = (await owner.get(path(`/projects/${project.id}/keys`)).expect(200)).body.data;
    expect(keys[0]).not.toHaveProperty('keyHash');
    expect(keys[0]).not.toHaveProperty('key');
  });

  it('isolates project, service, key and ingestion authorization', async () => {
    const outsiders = (await outsider.get(path('/projects')).expect(200)).body.data;
    const otherProject = outsiders[0].id;
    const otherService = (await outsider.post(path(`/projects/${otherProject}/services`)).send({ name: 'Other', type: 'BACKEND' }).expect(201)).body.data;
    await fc.assert(fc.asyncProperty(fc.constantFrom('events', 'graph', 'keys', 'metrics', 'incidents'), async suffix => {
      await outsider.get(path(`/projects/${project.id}/${suffix}`)).expect(404);
    }), { numRuns: 10 });
    await outsider.get(path(`/services/${service.id}`)).expect(404);
    await outsider.delete(path(`/keys/${apiKey.id}`)).expect(404);
    await owner.post(path(`/projects/${project.id}/dependencies`)).send({ sourceServiceId: service.id, targetServiceId: otherService.id }).expect(404);
    await owner.post(path('/events/ingest')).set('X-API-Key', apiKey.key).send(eventInput({ serviceId: otherService.id })).expect(404);
    await owner.post(path('/events/ingest')).send(eventInput()).expect(401);
  });

  it('validates, deduplicates concurrent retries, and groups related failures', async () => {
    const ingest = body => owner.post(path('/events/ingest')).set('X-API-Key', apiKey.key).send(body);
    await ingest(eventInput({ level: 'DEBUG' })).expect(400);
    await fc.assert(fc.asyncProperty(fc.integer({ min: 2, max: 5 }), async copies => {
      const event = eventInput({ message: 'api_key=unsafe-sample' });
      const responses = await Promise.all(Array.from({ length: copies }, () => ingest(event)));
      expect(responses.filter(response => response.status === 201)).toHaveLength(1);
      expect(new Set(responses.map(response => response.body.data.eventId)).size).toBe(1);
      const stored = await db.logEvent.findUnique({ where: { id: responses[0].body.data.eventId } });
      expect(stored.message).toBe('api_key=[redacted]');
    }), { numRuns: 6 });
    const stamp = Date.now();
    await fc.assert(fc.asyncProperty(fc.integer({ min: 3, max: 6 }), async count => {
      const eventType = 'FAILURE_' + randomUUID().replaceAll('-', '');
      for (let index = 0; index < count; index++) {
        await ingest(eventInput({
          level: 'ERROR', eventType, timestamp: new Date(stamp + index).toISOString()
        })).expect(201);
      }
      const groups = await db.incident.findMany({
        where: { projectId: project.id, fingerprint: { endsWith: eventType.toUpperCase() } },
        include: { events: { include: { logEvent: true } } }
      });
      expect(groups).toHaveLength(1);
      expect(groups[0].events.filter(link => link.logEvent.eventType === eventType.toUpperCase())).toHaveLength(count);
    }), { numRuns: 4 });
  }, 20000);

  it('detects mixed error types on one service and starts a fresh window after resolution', async () => {
    const mixed = (await owner.post(path(`/projects/${project.id}/services`)).send({ name: 'Worker', type: 'BACKEND' }).expect(201)).body.data;
    const fire = async eventType => (await owner.post(path('/events/ingest'))
      .set('X-API-Key', apiKey.key).send(eventInput({ serviceId: mixed.id, level: 'ERROR', eventType })).expect(201)).body.data;
    expect((await fire('FIRST_ERROR')).incidentCreated).toBe(false);
    expect((await fire('SECOND_ERROR')).incidentCreated).toBe(false);
    const third = await fire('THIRD_ERROR');
    expect(third.incidentCreated).toBe(true);
    expect((await fire('FOURTH_ERROR')).incidentId).toBe(third.incidentId);
    await owner.patch(path(`/incidents/${third.incidentId}/status`)).send({ status: 'RESOLVED' }).expect(200);
    expect((await fire('FRESH_ERROR')).incidentCreated).toBe(false);
  });

  it('runs demo failure through Socket.io, analysis fallback, replay, recovery and export', async () => {
    const agent = request.agent(listener);
    const demo = await agent.post(path('/auth/demo')).send({}).expect(201);
    const workspace = demo.body.data.project;
    cleanUsers.add(demo.body.data.user.id);
    const cookie = demo.headers['set-cookie'][0].split(';')[0];
    const socket = clientSocket(listener, { extraHeaders: { Cookie: cookie }, autoConnect: false });
    try {
      socket.connect();
      await once(socket, 'connect');
      expect(await socket.emitWithAck('project:subscribe', project.id)).toEqual({ ok: false });
      expect(await socket.emitWithAck('project:subscribe', workspace.id)).toEqual({ ok: true });
      const endpoints = suffix => path(`/projects/${workspace.id}/${suffix}`);
      const metrics = (await agent.get(endpoints('metrics')).expect(200)).body.data;
      expect(metrics.healthyServices).toBe(5);
      expect(metrics.activity.reduce((sum, record) => sum + record.total, 0)).toBe(metrics.totalEvents);
      const first = once(socket, 'event:new');
      const complete = once(socket, 'demo:finished');
      await agent.post(endpoints('demo/run')).send({ scenario: 'database' }).expect(202);
      expect((await first)[0].projectId).toBe(workspace.id);
      expect((await complete)[0].error).toBeUndefined();
      const incidents = (await agent.get(endpoints('incidents')).expect(200)).body.data;
      expect(incidents).toHaveLength(1);
      const incident = `/incidents/${incidents[0].id}`;
      await outsider.get(path(incident)).expect(404);
      const replay = (await agent.get(path(incident + '/replay')).expect(200)).body.data;
      expect(replay.events).toHaveLength(11);
      expect(replay.events.map(event => event.timestamp)).toEqual(replay.events.map(event => event.timestamp).sort());
      expect(Object.values(replay.baseline)).toEqual(Array(5).fill('HEALTHY'));
      expect(replay.graph.affected).toHaveLength(4);
      const eventIds = new Set(replay.events.map(event => event.id));
      model.model = 'test-local';
      const unavailable = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('Model unavailable'));
      try {
        const summary = (await agent.post(path(incident + '/analyze')).send({}).expect(200)).body.data;
        expect(summary.provider).toBe('rules');
        expect(summary.evidence.every(item => eventIds.has(item.eventId))).toBe(true);
        const knownEvent = replay.events.find(event => event.eventType === 'DATABASE_TIMEOUT');
        unavailable.mockResolvedValueOnce(new Response(JSON.stringify({ message: { content: JSON.stringify({
          summary: 'Observed database timeout', probableRootCause: 'A connection interruption may explain the timeout.',
          confidence: 'MEDIUM', evidence: [{ eventId: knownEvent.id, explanation: 'Recorded timeout' }],
          affectedServices: ['Database'], alternativeExplanations: ['Connection pool exhaustion'], recommendations: ['Check service health']
        }) } })));
        const analysis = (await agent.post(path(incident + '/analyze')).send({}).expect(200)).body.data;
        expect(analysis.provider).toBe('ollama');
        expect(analysis.evidence[0].eventId).toBe(knownEvent.id);
      } finally { unavailable.mockRestore(); delete model.model; }
      const restored = once(socket, 'demo:finished');
      await agent.post(endpoints('demo/run')).send({ scenario: 'recovery' }).expect(202);
      await restored;
      expect((await agent.get(endpoints('metrics')).expect(200)).body.data.healthyServices).toBe(5);
      await agent.patch(path(incident + '/status')).send({ status: 'RESOLVED', resolutionNotes: 'Health checks passed.' }).expect(200);
      const report = await agent.get(path(incident + '/report?format=md')).expect(200);
      expect(report.headers['content-disposition']).toContain('.md');
      expect(report.text ?? report.body.toString()).toContain('Health checks passed');
      const json = await agent.get(path(incident + '/report?format=json')).expect(200);
      expect(json.body.incident.status).toBe('RESOLVED');
      expect(json.body.events.length).toBeGreaterThan(11);
      await agent.post(endpoints('demo/reset')).send({}).expect(200);
      expect((await agent.get(endpoints('incidents')).expect(200)).body.data).toEqual([]);
    } finally { socket.disconnect(); }
  }, 30000);

  it('revokes ingestion keys', async () => {
    await owner.delete(path(`/keys/${apiKey.id}`)).expect(200);
    await owner.post(path('/events/ingest')).set('X-API-Key', apiKey.key).send(eventInput({ eventKey: id })).expect(401);
  });
});
