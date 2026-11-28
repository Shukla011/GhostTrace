export function rules(context) {
  const { incident, events, impacted } = context;
  const primary = events.filter(event => event.serviceId === incident.primaryServiceId);
  const relevant = primary.filter(event => ['ERROR', 'FATAL', 'WARN'].includes(event.level) || event.severity === 'MEDIUM');
  const records = (relevant.length ? relevant : primary.length ? primary : events).slice(0, 5);
  const event = records[0];
  const timeout = records.some(record => record.eventType === 'DATABASE_TIMEOUT');
  const latency = incident.severity === 'MEDIUM';
  return {
    summary: `${incident.primaryService.name} triggered a ${incident.severity.toLowerCase()} incident. The dependency graph identifies ${Math.max(0, impacted.length - 1)} potentially impacted dependent services.`,
    probableRootCause: timeout
      ? 'Database connection timeouts are the earliest recorded failure on the primary service. Connection saturation or interruption could explain failures in dependent requests.'
      : latency ? 'Repeated slow responses exceeded the configured latency threshold. Request load or a slow upstream dependency may explain the degradation.'
        : event ? `The earliest selected symptom on the primary service was: ${event.message}` : 'Recorded evidence is insufficient to identify a cause.',
    confidence: records.length > 1 ? 'MEDIUM' : 'LOW',
    evidence: records.map(record => ({ eventId: record.id, explanation: `${record.level} · ${record.message.slice(0, 970)}` })),
    affectedServices: impacted.map(service => service.name),
    alternatives: timeout ? ['A temporary network interruption', 'An exhausted connection pool'] : ['A recent configuration change', 'Upstream service degradation'],
    recommendations: timeout
      ? ['Verify database availability from the affected application.', 'Review pool wait times and active connections around the first timeout.', 'Confirm successful requests after recovery.']
      : ['Inspect the earliest event and compare it with recent changes.', 'Check upstream health and response times.', 'Verify successful health checks after mitigation.'],
    provider: 'rules',
    model: 'ghosttrace-rules-v1'
  };
}

const inline = value => String(value ?? '—').replace(/[\r\n]+/g, ' ').replace(/[\\`*_{}\[\]()#+.!|<>]/g, '\\$&');
export function reportMarkdown({ incident, events, impacted, analysis }) {
  const date = value => value ? new Date(value).toISOString() : '—';
  const duration = incident.resolvedAt ? `${Math.round((new Date(incident.resolvedAt) - new Date(incident.startedAt)) / 1000)} seconds` : 'Ongoing';
  const list = (records, render) => records?.length ? records.map(item => `- ${render(item)}`).join('\n') : '—';
  return [
    `# ${inline(incident.title)}`, 'GhostTrace incident report',
    list([
      ['Incident ID', incident.id], ['Severity', incident.severity], ['Status', incident.status],
      ['Detected', date(incident.detectedAt)], ['First event', date(incident.startedAt)],
      ['Last event', date(incident.lastEventAt)], ['Resolved', date(incident.resolvedAt)],
      ['Duration', duration], ['Potentially affected services', impacted.map(service => service.name).join(', ')]
    ], ([key, value]) => `**${key}** · ${inline(value)}`),
    '## Timeline', list(events, event => `${date(event.timestamp)} · ${inline(event.service.name)} · ${event.level} · ${inline(event.message)} · ${event.id}`),
    '## Suspected root cause', analysis ? `${inline(analysis.probableRootCause)}\n\nSource · ${inline(analysis.provider)} · Confidence · ${inline(analysis.confidence)}` : 'No analysis recorded.',
    '## Supporting evidence', list(analysis?.evidence, item => `${item.eventId} · ${inline(item.explanation)}`),
    '## Alternative explanations', list(analysis?.alternatives, inline),
    '## Recommendations', list(analysis?.recommendations, inline),
    '## Investigation notes', inline(incident.investigationNotes || '—'),
    '## Resolution notes', inline(incident.resolutionNotes || '—')
  ].join('\n\n') + '\n';
}
