import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, ListFilter, Pause, Play, Search } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { publicDemo, useResource, useWorkspace } from './data.jsx';
import { Button, dateTime, EventTable, Failure, Loading, Modal, Page, Panel, Status } from './ui.jsx';

export function Events() {
  const { projectId, connected } = useWorkspace();
  const { data: services } = useResource(`/projects/${projectId}/services`);
  const [params, setParams] = useSearchParams();
  const [paused, setPaused] = useState(false);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [level, setLevel] = useState('');
  const [serviceId, setService] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [snapshot, setSnapshot] = useState(null);
  const eventId = params.get('event');
  useEffect(() => {
    const handle = setTimeout(() => setQuery(search.trim()), 220);
    return () => clearTimeout(handle);
  }, [search]);
  const filters = new URLSearchParams({ page: String(page) });
  if (query) filters.set('q', query);
  if (level) filters.set('level', level);
  if (serviceId) filters.set('serviceId', serviceId);
  if (from) filters.set('from', new Date(from).toISOString());
  if (to) filters.set('to', new Date(to).toISOString());
  const path = `/projects/${projectId}/events?${filters}`;
  const result = useResource(paused && snapshot?.path === path ? null : path, !paused);
  const { data, error } = paused && snapshot?.path === path ? snapshot : result;
  const { data: event, error: detailError } = useResource(eventId ? '/events/' + eventId : null, false);
  const setFilter = setter => e => { setter(e.target.value); setPage(1); };
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.limit ?? 50)));
  return <Page title="Live events" description="Search, filter, and inspect recorded application telemetry."
    actions={<Button onClick={() => {
      if (!paused) setSnapshot({ path, data, error });
      else setSnapshot(null);
      setPaused(!paused);
    }}>{paused ? <Play size={16} /> : <Pause size={16} />} {paused ? 'Resume live view' : 'Pause live view'}</Button>}>
    <Panel title="Event stream" subtitle={paused ? 'Live updates paused' : connected ? publicDemo ? 'Receiving simulated events' : 'Receiving committed events' : 'Polling for updates'} icon={ListFilter}>
      <div className="filters">
        <label className="search-field"><Search size={16} /><input aria-label="Search events" placeholder="Search messages, services, traces…" value={search} onChange={setFilter(setSearch)} /></label>
        <select aria-label="Log level" value={level} onChange={setFilter(setLevel)}><option value="">All levels</option>{['INFO', 'WARN', 'ERROR', 'FATAL'].map(value => <option key={value}>{value}</option>)}</select>
        <select aria-label="Service filter" value={serviceId} onChange={setFilter(setService)}><option value="">All services</option>{services?.map(service => <option key={service.id} value={service.id}>{service.name}</option>)}</select>
      </div>
      <div className="filters date-filters">
        <label>From <input type="datetime-local" value={from} onChange={setFilter(setFrom)} /></label>
        <label>To <input type="datetime-local" value={to} onChange={setFilter(setTo)} /></label>
        {(from || to || level || serviceId || search) && <Button onClick={() => {
          setSearch(''); setQuery(''); setLevel(''); setService(''); setFrom(''); setTo(''); setPage(1);
        }}>Clear filters</Button>}
      </div>
      <Failure error={error} />
      {data ? <>
        <EventTable events={data.events} onSelect={record => setParams({ event: record.id })} />
        <div className="pagination"><span>{data.total} matching {data.total === 1 ? 'event' : 'events'}</span><div>
          <button className="icon-button" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft size={17} /></button>
          <span>Page {page} of {totalPages}</span>
          <button className="icon-button" aria-label="Next page" disabled={page >= totalPages} onClick={() => setPage(page + 1)}><ChevronRight size={17} /></button>
        </div></div>
      </> : !error && <Loading />}
    </Panel>
    {eventId && <Modal title="Event details" onClose={() => setParams({})}>
      <Failure error={detailError} />
      {event ? <><p className="event-detail-message">{event.message}</p>
        <dl className="facts">
          <dt>Level</dt><dd><Status value={event.level} raw /></dd><dt>Severity</dt><dd><Status value={event.severity} /></dd><dt>Timestamp</dt><dd>{dateTime(event.timestamp)}</dd>
          <dt>Service</dt><dd>{event.service.name}</dd><dt>Type</dt><dd className="mono">{event.eventType}</dd>
          <dt>ID</dt><dd className="mono">{event.id}</dd><dt>Trace ID</dt><dd className="mono">{event.traceId || '—'}</dd>
          <dt>HTTP status</dt><dd>{event.statusCode ?? '—'}</dd><dt>Latency</dt><dd>{event.responseTimeMs == null ? '—' : `${event.responseTimeMs} ms`}</dd>
        </dl><h3>Metadata</h3><pre>{JSON.stringify(event.metadata, null, 2)}</pre></> : !detailError && <Loading />}
    </Modal>}
  </Page>;
}
