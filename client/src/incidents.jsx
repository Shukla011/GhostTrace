import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, CircleAlert, Download, Pause, Play, RotateCcw, Sparkles } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { api, base, publicDemo, useResource, useWorkspace } from './data.jsx';
import { ServiceGraph } from './services.jsx';
import { Button, clock, dateTime, Empty, EventTable, Failure, Loading, Page, Panel, shortId, Status, titleCase } from './ui.jsx';

const states = ['OPEN', 'INVESTIGATING', 'MITIGATED', 'RESOLVED'];
export function Incidents() {
  const { projectId } = useWorkspace();
  const [status, setStatus] = useState('');
  const { data, error } = useResource(`/projects/${projectId}/incidents`);
  const incidents = data?.filter(record => !status || record.status === status);
  return <Page title="Incidents" description="Investigate detected failures and track them through resolution."
    actions={<select aria-label="Filter incident status" value={status} onChange={event => setStatus(event.target.value)}><option value="">All statuses</option>{states.map(value => <option key={value} value={value}>{titleCase(value)}</option>)}</select>}>
    <Failure error={error} />
    {incidents ? <Panel title="Incident queue" subtitle={`${incidents.length} ${incidents.length === 1 ? 'incident' : 'incidents'}`}>
      {incidents.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Incident</th><th>Severity</th><th>Primary service</th><th>Status</th><th>Detected</th><th>Last update</th><th>Events</th></tr></thead>
        <tbody>{incidents.map(record => <tr key={record.id}><td><Link className="incident-title" to={`/incidents/${record.id}`}><strong>{record.title}</strong><small className="mono faint">{shortId(record.id)}</small></Link></td>
          <td><Status value={record.severity} /></td><td>{record.primaryService.name}</td><td><Status value={record.status} /></td><td>{dateTime(record.detectedAt)}</td><td>{dateTime(record.updatedAt)}</td><td className="mono">{record._count.events}</td></tr>)}</tbody>
      </table></div> : <Empty title="No incidents match" icon={CircleAlert}><Link to="/dashboard">Return to overview</Link> to monitor events or run a demo scenario.</Empty>}
    </Panel> : !error && <Loading />}
  </Page>;
}

function Notes({ incident }) {
  const { refresh, setNotice } = useWorkspace();
  const [status, setStatus] = useState(incident.status);
  const [investigationNotes, setInvestigationNotes] = useState(incident.investigationNotes);
  const [resolutionNotes, setResolutionNotes] = useState(incident.resolutionNotes ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  return <Panel title="Investigation notes" subtitle="Track status, observations, and resolution.">
    <form className="section-pad field-stack" onSubmit={async event => {
      event.preventDefault();
      setSaving(true);
      setError('');
      try {
        await api(`/incidents/${incident.id}/status`, 'PATCH', { status, investigationNotes, resolutionNotes });
        refresh();
        setNotice('Incident updated.');
      } catch (failure) { setError(failure.message); }
      finally { setSaving(false); }
    }}>
      <label>Status<select value={status} onChange={event => setStatus(event.target.value)}>{states.map(value => <option key={value} value={value}>{titleCase(value)}</option>)}</select></label>
      <label>Investigation notes<textarea rows={3} maxLength={8000} value={investigationNotes} onChange={event => setInvestigationNotes(event.target.value)} placeholder="Record observations and decisions…" /></label>
      <label>Resolution notes<textarea rows={3} maxLength={8000} value={resolutionNotes} onChange={event => setResolutionNotes(event.target.value)} placeholder="Record what restored service…" /></label>
      <Failure error={error} />
      <Button variant="primary" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</Button>
    </form>
  </Panel>;
}

function Analysis({ incident, analysis }) {
  const { refresh, setNotice } = useWorkspace();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  return <Panel title="Root cause analysis" subtitle="Evidence-backed hypotheses and diagnostic steps" icon={Sparkles}
    action={<Button variant="primary" disabled={pending} onClick={async () => {
      setError(''); setPending(true);
      try {
        const result = await api(`/incidents/${incident.id}/analyze`, 'POST', {});
        setNotice(result.provider === 'rules' ? 'Rule-based summary generated.' : 'AI analysis completed.');
        refresh();
      } catch (failure) { setError(failure.message); }
      finally { setPending(false); }
    }}><Sparkles size={15} /> {pending ? 'Analyzing…' : analysis ? 'Refresh analysis' : publicDemo ? 'Generate summary' : 'Analyze with AI'}</Button>}>
    <Failure error={error} />
    {analysis ? <div className="analysis section-pad">
      <div className="analysis-meta"><span className="chip">{analysis.provider === 'rules' ? 'Rule-based summary' : `Local AI · ${analysis.model}`}</span><span className="chip">{titleCase(analysis.confidence)} confidence</span></div>
      {analysis.provider === 'rules' && <p className="faint">{publicDemo ? 'Generated from the recorded events by the browser demo.' : 'Generated from incident rules while local AI is unconfigured or unavailable.'}</p>}
      <p>{analysis.summary}</p><p className="faint">Verify this hypothesis against application and infrastructure observations.</p>
      <h3>Probable root cause</h3><p>{analysis.probableRootCause}</p>
      <h3>Supporting evidence</h3>{analysis.evidence.length ? <ul>{analysis.evidence.map((item, index) =>
        <li key={`${item.eventId}-${index}`}><Link className="mono" to={`/events?event=${item.eventId}`}>{item.eventId.slice(0, 8)}</Link> · {item.explanation}</li>)}</ul> : <p className="faint">No retained event evidence.</p>}
      <h3>Potentially affected services</h3><p>{analysis.affectedServices.join(', ') || '—'}</p>
      {analysis.alternatives.length > 0 && <><h3>Alternative explanations</h3><ul>{analysis.alternatives.map((item, index) => <li key={index}>{item}</li>)}</ul></>}
      <h3>Recommendations</h3><ol>{analysis.recommendations.map((item, index) => <li key={index}>{item}</li>)}</ol>
    </div> : <Empty title={pending ? 'Analyzing incident' : 'No analysis generated'} icon={Sparkles}>Analyze the stored timeline and service dependencies.</Empty>}
  </Panel>;
}

function ReportDownload({ id, format }) {
  const [error, setError] = useState('');
  const path = `/incidents/${id}/report?format=${format}`;
  const label = format === 'md' ? 'Markdown' : 'JSON';
  if (!publicDemo) return <a className="button button-default" href={base + path} download><Download size={14} /> {label}</a>;
  return <><Button onClick={async () => {
    try {
      const content = await api(path);
      const url = URL.createObjectURL(new Blob([content], { type: format === 'md' ? 'text/markdown' : 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `ghosttrace-${id}.${format}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setError('');
    } catch (failure) { setError(failure.message); }
  }}><Download size={14} /> {label}</Button><Failure error={error} /></>;
}

export function IncidentDetails() {
  const { incidentId } = useParams();
  const { data, error } = useResource(`/incidents/${incidentId}`);
  if (!data) return <Page title="Incident investigation"><Failure error={error} />{!error && <Loading />}</Page>;
  const { incident, events, graph, analysis } = data;
  return <Page title={incident.title} eyebrow={shortId(incident.id)} description={incident.description}
    actions={<><Button to="/incidents"><ArrowLeft size={15} /> Incidents</Button><Button variant="primary" to={`/incidents/${incident.id}/replay`}><Play size={15} /> Replay incident</Button></>}>
    <Failure error={error} />
    <div className="incident-meta panel">
      <div><small>Severity</small><Status value={incident.severity} /></div>
      <div><small>Status</small><Status value={incident.status} /></div>
      <div><small>Detected</small><strong>{dateTime(incident.detectedAt)}</strong></div>
      <div><small>Last event</small><strong>{dateTime(incident.lastEventAt)}</strong></div>
      <div><small>Resolved</small><strong>{dateTime(incident.resolvedAt)}</strong></div>
    </div>
    <div className="investigation-grid">
      <Analysis incident={incident} analysis={analysis} />
      <Notes key={incident.id} incident={incident} />
    </div>
    <Panel title="Affected service graph" subtitle="Potential impact based on registered dependencies">
      <ServiceGraph graph={graph} className="short-flow" />
    </Panel>
    <Panel title="Associated events" subtitle={`${events.length} recorded events in chronological order`}
      action={<div className="export-actions">{['md', 'json'].map(format =>
        <ReportDownload key={format} id={incident.id} format={format} />)}</div>}>
      <EventTable events={events} />
    </Panel>
  </Page>;
}

export function IncidentReplay() {
  const { incidentId } = useParams();
  const { data, error } = useResource(`/incidents/${incidentId}/replay`, false);
  const [current, setCurrent] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const events = data?.events;
  useEffect(() => {
    if (!playing || !events?.length || current >= events.length - 1) return;
    const gap = current < 0 ? 0 : new Date(events[current + 1].timestamp) - new Date(events[current].timestamp);
    const timer = setTimeout(() => {
      if (current + 1 >= events.length - 1) setPlaying(false);
      setCurrent(current + 1);
    }, Math.max(180, Math.min(gap, 2000)) / speed);
    return () => clearTimeout(timer);
  }, [playing, current, speed, events]);
  if (!data) return <Page title="Incident replay"><Failure error={error} />{!error && <Loading />}</Page>;
  const { incident, graph, baseline } = data;
  const event = events[current];
  const history = { ...baseline };
  for (const record of events.slice(0, current + 1)) history[record.serviceId] = record.healthAfter;
  const failureSeen = events.slice(0, current + 1).some(record =>
    record.serviceId === incident.primaryServiceId && record.severity === incident.severity);
  const historicalGraph = {
    ...graph, affected: failureSeen ? graph.affected : [],
    services: graph.services.map(service => ({ ...service, status: history[service.id] ?? 'UNKNOWN' }))
  };
  const seek = index => { setPlaying(false); setCurrent(index); };
  return <Page title="Incident replay" eyebrow={shortId(incident.id)} description={incident.title}
    actions={<Button to={`/incidents/${incident.id}`}><ArrowLeft size={15} /> Incident details</Button>}>
    {events.length ? <>
      <Panel title="Playback" action={<span className="chip mono">{current + 1} / {events.length} events</span>}>
        <div className="section-pad">
          <div className="replay-current"><span className="mono faint">{event ? `${clock(event.timestamp)} · ${event.service.name}` : 'Beginning of timeline'}</span>
            <h3>{event?.message ?? 'Ready to replay recorded events'}</h3>{event && <Status value={event.level} raw />}</div>
          <input className="replay-range" aria-label="Replay position" type="range" min={-1} max={events.length - 1} value={current} onChange={e => seek(Number(e.target.value))} />
          <div className="replay-controls">
            <Button aria-label="Restart" onClick={() => seek(-1)}><RotateCcw size={15} /></Button>
            <Button aria-label="Previous event" disabled={current < 0} onClick={() => seek(current - 1)}><ChevronLeft size={16} /></Button>
            <Button variant="primary" onClick={() => {
              if (playing) setPlaying(false);
              else {
                if (current >= events.length - 1) setCurrent(-1);
                setPlaying(true);
              }
            }}>{playing ? <Pause size={16} /> : <Play size={16} />} {playing ? 'Pause' : 'Play'}</Button>
            <Button aria-label="Next event" disabled={current >= events.length - 1} onClick={() => seek(current + 1)}><ChevronRight size={16} /></Button>
            <select value={speed} aria-label="Playback speed" onChange={e => setSpeed(Number(e.target.value))}>{[0.5, 1, 2, 4].map(value => <option key={value} value={value}>{value}×</option>)}</select>
          </div>
        </div>
      </Panel>
      <Panel title="Historical service health" subtitle="State at the current playback position"><ServiceGraph graph={historicalGraph} className="short-flow" /></Panel>
      <Panel title="Event timeline"><div className="replay-list">{events.map((record, index) =>
        <button key={record.id} className={index === current ? 'selected' : ''} onClick={() => seek(index)}>
          <time className="mono faint" dateTime={record.timestamp}>{clock(record.timestamp)}</time><Status value={record.level} raw /><div><strong>{record.message}</strong><span>{record.service.name}</span></div>{index === current && <ArrowRight size={16} />}
        </button>)}</div></Panel>
    </> : <Panel><Empty title="No retained replay events">This incident has no events within the retention window.</Empty></Panel>}
  </Page>;
}
