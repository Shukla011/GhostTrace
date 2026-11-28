import { expect, it } from 'vitest';
import { createHostedDemo } from '../client/src/hosted-demo.js';

it('runs the credential-free hosted incident workflow and restores state after reload', async () => {
  const saved = new Map();
  const storage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
  const demo = createHostedDemo({ storage, stepDelay: 0 });
  const request = demo.request;
  expect(() => request('/auth/me')).toThrow('Launch the demo workspace');
  const { project } = request('/auth/demo', 'POST');
  const base = '/projects/' + project.id;
  expect(request(base + '/metrics').healthyServices).toBe(5);
  const received = [];
  const unsubscribe = demo.subscribe((name, event) => {
    if (name === 'event:new') received.push(event);
  });
  request(base + '/demo/run', 'POST', { scenario: 'database' });
  expect(received).toHaveLength(11);
  const [incident] = request(base + '/incidents');
  const path = '/incidents/' + incident.id;
  const analysis = request(path + '/analyze', 'POST');
  expect(analysis.provider).toBe('rules');
  expect(analysis.evidence[0].eventId).toBeDefined();
  const replay = request(path + '/replay');
  expect(replay.events).toHaveLength(11);
  expect(Object.values(replay.baseline)).toEqual(Array(5).fill('HEALTHY'));
  expect(replay.graph.affected).toHaveLength(4);
  expect(request(base + '/events?level=ERROR&q=timeout').total).toBe(3);
  request(base + '/demo/run', 'POST', { scenario: 'recovery' });
  expect(request(base + '/metrics').healthyServices).toBe(5);
  request(path + '/status', 'PATCH', { status: 'RESOLVED', resolutionNotes: 'Synthetic health checks passed.' });
  expect(request(path + '/report?format=md')).toContain('Synthetic health checks passed');
  expect(JSON.parse(request(path + '/report?format=json')).incident.status).toBe('RESOLVED');
  unsubscribe();
  const reloaded = createHostedDemo({ storage, stepDelay: 0 });
  expect(reloaded.request(path).incident.status).toBe('RESOLVED');
  reloaded.request(base + '/demo/reset', 'POST');
  expect(reloaded.request(base + '/incidents')).toEqual([]);
});
