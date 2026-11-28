import { lazy, Suspense, useState } from 'react';
import { Activity, ArrowRight, ChartNoAxesCombined, ChevronDown, ChevronRight, CircleAlert, FlaskConical, Github, LayoutGrid, LogOut, Menu, Network, Radio, Settings as SettingsIcon, X } from 'lucide-react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, HashRouter, Link, Navigate, NavLink, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/inter/latin-800.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import { publicDemo, WorkspaceProvider, useWorkspace } from './data.jsx';
import { Brand, Button, Connection, Empty, Failure, Loading, Page, Radar } from './ui.jsx';
import './styles.css';

const Dashboard = lazy(() => import('./dashboard.jsx').then(module => ({ default: module.Dashboard })));
const Events = lazy(() => import('./events.jsx').then(module => ({ default: module.Events })));
const Services = lazy(() => import('./services.jsx').then(module => ({ default: module.Services })));
const Incidents = lazy(() => import('./incidents.jsx').then(module => ({ default: module.Incidents })));
const IncidentDetails = lazy(() => import('./incidents.jsx').then(module => ({ default: module.IncidentDetails })));
const IncidentReplay = lazy(() => import('./incidents.jsx').then(module => ({ default: module.IncidentReplay })));
const Settings = lazy(() => import('./settings.jsx').then(module => ({ default: module.Settings })));

const nav = [
  ['/dashboard', 'Overview', LayoutGrid], ['/events', 'Live events', Radio],
  ['/services', 'Service map', Network], ['/incidents', 'Incidents', CircleAlert], ['/settings', 'Settings', SettingsIcon]
];
const repository = import.meta.env.VITE_REPOSITORY_URL || (publicDemo ? 'https://github.com/Shukla011/GhostTrace' : '');
const Router = publicDemo ? HashRouter : BrowserRouter;

function DemoButton() {
  const { signIn } = useWorkspace();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  return <><Button variant="primary" disabled={pending} onClick={async () => {
    setPending(true); setError('');
    try { await signIn('demo'); navigate('/dashboard'); }
    catch (failure) { setError(failure.message); }
    finally { setPending(false); }
  }}><FlaskConical size={16} /> {pending ? 'Launching demo…' : 'Launch demo workspace'} <ArrowRight size={16} /></Button><Failure error={error} /></>;
}

function Landing() {
  const { user } = useWorkspace();
  return <div className="landing">
    <header className="public-header"><Brand /><div>{user ? <Button to="/dashboard">Open workspace <ArrowRight size={15} /></Button> : !publicDemo && <Button to="/login">Sign in <ArrowRight size={15} /></Button>}</div></header>
    <main>
      <section className="landing-hero">
        <div className="landing-copy">
          <div className="eyebrow"><Activity size={14} /> APPLICATION OBSERVABILITY</div>
          <h1>Every failure<br />leaves a <em>trace.</em></h1>
          <p>GhostTrace brings live telemetry, incident investigation, and service dependencies into one workspace.</p>
          {publicDemo && <p>Hosted test build with synthetic telemetry and rule-based incident analysis. No sign-in required.</p>}
          <div className="landing-actions"><DemoButton />{!publicDemo && !user && <Button to="/register">Create account</Button>}</div>
        </div>
        <div className="landing-art"><Radar /></div>
      </section>
      <div className="landing-features">
        {[
          [Radio, 'Monitor live events', 'Search structured telemetry and surface repeated failures as incidents.'],
          [Network, 'Trace service impact', 'Follow dependencies to see which application services could be affected.'],
          [ChartNoAxesCombined, 'Investigate and replay', 'Review evidence, replay recorded events, and export an incident report.']
        ].map(([Icon, title, description]) => <article className="panel" key={title}><span className="metric-icon"><Icon size={20} /></span><h2>{title}</h2><p>{description}</p></article>)}
      </div>
    </main>
    <footer className="landing-footer"><span>GhostTrace</span>{repository && <a href={repository} target="_blank" rel="noreferrer"><Github size={17} /> GitHub repository</a>}</footer>
  </div>;
}
function Auth({ register = false }) {
  const { signIn } = useWorkspace();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const navigate = useNavigate();
  return <div className="auth-screen">
    <header className="public-header"><Brand /></header>
    <main className="auth-main"><div className="auth-card panel">
      <h1>{register ? 'Create your account' : 'Welcome back'}</h1>
      <p>{register ? 'Start monitoring your application with GhostTrace.' : 'Sign in to your GhostTrace workspace.'}</p>
      <form className="field-stack" onSubmit={async event => {
        event.preventDefault();
        const data = Object.fromEntries(new FormData(event.currentTarget));
        setPending(true); setError('');
        try { await signIn(register ? 'register' : 'login', data); navigate('/dashboard'); }
        catch (failure) { setError(failure.message); }
        finally { setPending(false); }
      }}>
        {register && <label>Name<input name="name" autoComplete="name" required maxLength={80} /></label>}
        <label>Email<input type="email" name="email" autoComplete="email" required /></label>
        <label>Password<input type="password" name="password" minLength={8} maxLength={72} required autoComplete={register ? 'new-password' : 'current-password'} /></label>
        <Failure error={error} /><Button variant="primary" disabled={pending}>{pending ? 'Please wait…' : register ? 'Create account' : 'Sign in'}<ArrowRight size={16} /></Button>
      </form>
      <div className="auth-footer">{register ? <>Already have an account? <Link to="/login">Sign in</Link></> : <>New to GhostTrace? <Link to="/register">Create an account</Link></>}</div>
    </div></main>
  </div>;
}
function Layout() {
  const { user, project, projects, choose, connected, signOut, notice, setNotice, authError, identify } = useWorkspace();
  const [sidebar, setSidebar] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  if (user === undefined) return <Loading />;
  if (authError) return <main className="unavailable"><Failure error={authError} /><Button onClick={identify}>Retry</Button></main>;
  if (!user) return <Navigate to={publicDemo ? "/" : "/login"} replace />;
  const active = nav.find(([path]) => location.pathname.startsWith(path));
  return <div className="app-layout">
    {sidebar && <button className="sidebar-overlay" aria-label="Close navigation" onClick={() => setSidebar(false)} />}
    <aside className={`sidebar ${sidebar ? 'sidebar-open' : ''}`}>
      <div className="sidebar-brand"><Brand /><button className="icon-button close-nav" aria-label="Close navigation" onClick={() => setSidebar(false)}><X size={19} /></button></div>
      <div className="workspace-switch">
        <span className="workspace-icon"><ChartNoAxesCombined size={17} /></span>
        <div><small>Workspace</small>{projects.length > 1 ? <label><select aria-label="Active workspace" value={project?.id} onChange={event => {
          choose(event.target.value); setSidebar(false); navigate('/dashboard');
        }}>{projects.map(record => <option key={record.id} value={record.id}>{record.name}</option>)}</select><ChevronDown size={13} /></label> : <strong title={project?.name}>{project?.name || 'No workspace'}</strong>}</div>
      </div>
      <div className="nav-label">MONITORING</div>
      <nav className="app-nav" aria-label="Workspace navigation">
        {nav.slice(0, 4).map(([to, name, Icon]) => <NavLink to={to} key={to} onClick={() => setSidebar(false)}><Icon size={18} /><span>{name}</span></NavLink>)}
      </nav>
      <div className="nav-label configuration">CONFIGURATION</div>
      <nav className="app-nav" aria-label="Configuration navigation"><NavLink to="/settings" onClick={() => setSidebar(false)}><SettingsIcon size={18} /><span>Settings</span></NavLink></nav>
      <div className="sidebar-bottom">
        {user.demo && <div className="demo-tag"><FlaskConical size={16} /><div><strong>Demo workspace</strong><small>Synthetic telemetry</small></div></div>}
        <div className="profile"><div className="avatar">{user.name.slice(0, 1).toUpperCase()}</div><div><strong>{user.name}</strong><small>{user.demo ? 'Local session' : user.email}</small></div>
          <button className="icon-button" aria-label="Sign out" title="Sign out" onClick={async () => {
            try { await signOut(); navigate('/'); } catch (failure) { setNotice(failure.message); }
          }}><LogOut size={16} /></button></div>
      </div>
    </aside>
    <div className="workspace-main">
      <header className="topbar">
        <div className="breadcrumbs"><button className="icon-button open-nav" aria-label="Open navigation" onClick={() => setSidebar(true)}><Menu size={20} /></button>
          <span>{project?.name ?? 'Workspace'}</span><ChevronRight size={14} /><strong>{active?.[1] ?? 'Workspace'}</strong>
        </div><Connection connected={connected} demo={publicDemo} />
      </header>
      <main>{project ? <Suspense fallback={<Loading />}><Outlet key={project.id} /></Suspense> : <Page title="Workspace"><Empty title="No workspace available" /></Page>}</main>
    </div>
    {notice && <div role="status" className="toast"><Activity size={17} />{notice}<button className="icon-button" aria-label="Dismiss message" onClick={() => setNotice('')}><X size={16} /></button></div>}
  </div>;
}

createRoot(document.getElementById('root')).render(<Router><WorkspaceProvider><Routes>
  <Route path="/" element={<Landing />} />
  <Route path="/login" element={publicDemo ? <Navigate to="/" replace /> : <Auth key="login" />} />
  <Route path="/register" element={publicDemo ? <Navigate to="/" replace /> : <Auth key="register" register />} />
  <Route element={<Layout />}>
    <Route path="/dashboard" element={<Dashboard />} />
    <Route path="/events" element={<Events />} />
    <Route path="/services" element={<Services />} />
    <Route path="/incidents" element={<Incidents />} />
    <Route path="/incidents/:incidentId" element={<IncidentDetails />} />
    <Route path="/incidents/:incidentId/replay" element={<IncidentReplay />} />
    <Route path="/settings" element={<Settings />} />
  </Route>
  <Route path="*" element={<Navigate to="/" replace />} />
</Routes></WorkspaceProvider></Router>);
