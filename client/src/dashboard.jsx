import { useState } from 'react';
import { Activity, ArrowUpRight, Check, ChevronDown, CircleCheck, Clock3, Database, FlaskConical, Network, Server, ShieldCheck, TriangleAlert, Zap } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Link, useNavigate } from 'react-router-dom';
import { useResource, useWorkspace } from './data.jsx';
import { amount, Button, Empty, EventTable, Failure, Loading, Modal, Page, Panel, Radar, serviceIcons, shortId, Status, time, ViewLink } from './ui.jsx';

const scenarioOptions = [
  ['database', 'Database timeout', 'Database retries fail and dependent requests return HTTP 503.', Database],
  ['normal', 'Normal traffic', 'Record successful requests through the storefront services.', Activity],
  ['latency', 'High API latency', 'Trigger a performance incident with repeated slow gateway responses.', Clock3],
  ['auth', 'Authentication outage', 'Record a fatal failure in the authentication service.', ShieldCheck],
  ['external', 'External API unavailable', 'Simulate an upstream delivery provider failure.', Network],
  ['recovery', 'Service recovery', 'Record successful health checks across the demo services.', CircleCheck]
];

export function Simulator({ close }) {
  const { run, simulation } = useWorkspace();
  const [selected, setSelected] = useState('database');
  const [error, setError] = useState('');
  return <Modal title="Scenario simulator" onClose={close}>
    <p className="modal-description">Send synthetic telemetry through the event pipeline.</p>
    <div className="scenario-list">{scenarioOptions.map(([id, title, text, Icon]) =>
      <button key={id} className={`scenario ${selected === id ? 'selected' : ''}`} onClick={() => setSelected(id)}>
        <span className="scenario-icon"><Icon size={18} /></span><span><strong>{title}</strong><small>{text}</small></span>
        {selected === id && <Check size={17} className="accent" />}
      </button>)}</div>
    <Failure error={error} />
    <div className="modal-actions"><Button onClick={close}>Cancel</Button><Button variant="primary" disabled={simulation} onClick={async () => {
      try { await run(selected); close(); } catch (failure) { setError(failure.message); }
    }}><Zap size={15} /> Run scenario</Button></div>
  </Modal>;
}

function Metric({ icon: Icon, label, value, unit, detail, color }) {
  return <div className={`metric metric-${color}`}>
    <div className="metric-top"><span className="metric-icon"><Icon size={16} /></span><span>{label}</span></div>
    <div className="metric-value">{value}{unit && <small>{unit}</small>}</div>
    <div className="metric-detail">{detail}</div>
  </div>;
}

function ActivityChart({ data }) {
  return <Panel className="chart-panel" title="Event activity" subtitle="Application events across all services"
    action={<div className="chart-legend"><span><i /> Events</span><span><i /> Errors</span></div>}>
    <div className="chart" role="img" aria-label={`Event activity chart with ${data.reduce((sum, row) => sum + row.total, 0)} events and ${data.reduce((sum, row) => sum + row.errors, 0)} errors in the selected range`}>
      <ResponsiveContainer width="100%" height={218}>
        <AreaChart data={data} margin={{ top: 8, right: 7, left: -22, bottom: 0 }}>
          <defs><linearGradient id="event-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#a374ff" stopOpacity={0.34} /><stop offset="100%" stopColor="#8b5cf6" stopOpacity={0.015} /></linearGradient></defs>
          <CartesianGrid vertical={false} stroke="#292635" strokeDasharray="4 5" />
          <XAxis dataKey="timestamp" tickFormatter={time} tickLine={false} axisLine={false} minTickGap={24} tickMargin={12} tick={{ fill: '#918ba4', fontSize: 10 }} />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: '#918ba4', fontSize: 10 }} tickMargin={12} />
          <Tooltip labelFormatter={time} contentStyle={{ background: '#1c1929', border: '1px solid #39334b', borderRadius: 10 }} />
          <Area name="Events" type="monotone" dataKey="total" stroke="#a481ff" fill="url(#event-fill)" strokeWidth={2.5} isAnimationActive={false} />
          <Area name="Errors" type="monotone" dataKey="errors" stroke="#fb8296" fill="transparent" strokeWidth={2} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  </Panel>;
}

function Health({ services, affected }) {
  return <Panel title="Service health" subtitle="Current status of monitored services" action={<ViewLink to="/services">Service map</ViewLink>}>
    {services.length ? <div className="health-list">{services.slice(0, 5).map(service => {
      const Icon = serviceIcons[service.type] ?? Server;
      return <Link key={service.id} to={`/services?selected=${service.id}`} className="health-row">
        <span className="service-icon"><Icon size={15} /></span>
        <span className="health-service">{service.name}{service.status === 'HEALTHY' && affected.includes(service.id) && <small>Potential impact</small>}</span>
        <Status value={service.status} />
      </Link>;
    })}</div> : <Empty title="No services registered"><Link to="/settings">Register a service</Link> to start monitoring.</Empty>}
  </Panel>;
}

export function Dashboard() {
  const { projectId, project, user, simulation, signIn } = useWorkspace();
  const [range, setRange] = useState(15);
  const [show, setShow] = useState(false);
  const [actionError, setActionError] = useState('');
  const [demoPending, setDemoPending] = useState(false);
  const navigate = useNavigate();
  const { data, error } = useResource(`/projects/${projectId}/metrics?minutes=${range}`);
  return <Page title="Overview" description={`Monitor application health and investigate incidents across ${project.name}.`}
    actions={<><label className="range-select"><Clock3 size={15} /><select aria-label="Dashboard time range" value={range} onChange={event => setRange(Number(event.target.value))}>
      <option value={15}>Last 15 minutes</option><option value={60}>Last hour</option><option value={360}>Last 6 hours</option><option value={1440}>Last 24 hours</option>
    </select><ChevronDown size={13} /></label></>}>
    <section className="demo-banner">
      <Radar />
      <div className="banner-content">
        <span className="banner-label"><FlaskConical size={13} /> {user.demo ? 'SIMULATION LAB' : 'DEMO WORKSPACE'}</span>
        <h2>{user.demo ? 'Run an incident scenario' : 'Explore the simulation lab'}</h2>
        <p>{user.demo ? 'Generate synthetic traffic, trigger a failure, and trace it through your services in real time.' : 'Try GhostTrace with an isolated workspace and synthetic application telemetry.'}</p>
        <Button variant="primary" disabled={simulation || demoPending} onClick={async () => {
          if (user.demo) return setShow(true);
          setDemoPending(true);
          try { await signIn('demo'); navigate('/dashboard'); setShow(true); }
          catch (problem) { setActionError(problem.message); }
          finally { setDemoPending(false); }
        }}><Zap size={15} /> {simulation ? 'Simulation running…' : demoPending ? 'Opening demo…' : user.demo ? 'Launch simulator' : 'Open demo workspace'} <ArrowUpRight size={15} /></Button>
      </div>
    </section>
    <Failure error={actionError || error} />
    {data ? <>
      <div className="metrics">
        <Metric icon={Network} label="Total services" value={data.services.length} detail="Registered services" color="purple" />
        <Metric icon={CircleCheck} label="Healthy services" value={data.healthyServices} detail={`${data.unhealthyServices} unhealthy`} color="green" />
        <Metric icon={TriangleAlert} label="Open incidents" value={data.openIncidents} detail={data.openIncidents ? 'Requires investigation' : 'No active incidents'} color="orange" />
        <Metric icon={Activity} label="Total events" value={amount(data.totalEvents)} detail="In selected range" color="purple" />
        <Metric icon={Clock3} label="Average latency" value={amount(data.averageLatency)} unit={data.averageLatency == null ? '' : 'ms'} detail="Mean response time" color="cyan" />
        <Metric icon={Zap} label="Error rate" value={`${(data.errorRate * 100).toFixed(1)}%`} detail="Error and fatal events" color="pink" />
      </div>
      <div className="dashboard-grid">
        <ActivityChart data={data.activity} />
        <Health services={data.services} affected={data.affected} />
        <Panel title="Recent events" subtitle="Latest records in the selected range" action={<ViewLink to="/events">All events</ViewLink>}>
          <EventTable events={data.recentEvents} compact onSelect={event => navigate(`/events?event=${event.id}`)} />
        </Panel>
        <Panel title="Recent incidents" action={<ViewLink to="/incidents">All incidents</ViewLink>}>
          {data.recentIncidents.length ? <div className="recent-incidents">{data.recentIncidents.map(record =>
            <Link to={`/incidents/${record.id}`} key={record.id}><div><small className="mono faint">{shortId(record.id)}</small><strong>{record.title}</strong></div><Status value={record.severity} /></Link>
          )}</div> : <Empty title="No incidents yet" icon={CircleCheck}>Detected incidents will appear here.</Empty>}
        </Panel>
      </div>
    </> : !error && <Loading />}
    {show && <Simulator close={() => setShow(false)} />}
  </Page>;
}
