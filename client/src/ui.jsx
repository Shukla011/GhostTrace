import { useEffect, useRef } from 'react';
import { ArrowUpRight, CircleAlert, Database, Ghost, Inbox, Network, Radio, Server, ShieldCheck, X } from 'lucide-react';
import { Link } from 'react-router-dom';

export const titleCase = value => value?.toLowerCase().replaceAll('_', ' ').replace(/(^|\s)\S/g, character => character.toUpperCase()) ?? '—';
export const shortId = value => value ? `INC-${value.slice(0, 7).toUpperCase()}` : '';
export const clock = value => value ? new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(new Date(value)) : '—';
export const time = value => value ? new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value)) : '—';
export const dateTime = value => value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' }) : '—';
export const amount = value => value == null ? '—' : new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value);
export const eventSymbol = value => value?.replaceAll('_', ' ') ?? '—';

export function Brand() {
  return <Link className="brand" to="/"><span className="brand-icon"><Ghost size={21} strokeWidth={2.3} /></span><span>Ghost<span className="brand-trace">Trace</span></span></Link>;
}
export function Status({ value, raw = false }) {
  return <span className={`status status-${value?.toLowerCase() ?? 'unknown'}`}><i />{raw ? value : titleCase(value)}</span>;
}
export function Connection({ connected, demo }) {
  return <span className={`connection ${connected ? 'online' : ''}`}><i />{demo ? 'Browser simulation' : connected ? 'Live connection' : 'Reconnecting'}</span>;
}
export function Button({ to, children, variant = 'default', ...props }) {
  const className = `button button-${variant}`;
  return to ? <Link to={to} className={className} {...props}>{children}</Link> : <button className={className} {...props}>{children}</button>;
}
export function Page({ eyebrow, title, description, actions, children }) {
  return <div className="page">
    <div className="page-heading">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
    {children}
  </div>;
}
export function Panel({ title, subtitle, action, icon: Icon, children, className = '' }) {
  return <section className={`panel ${className}`}>
    {title && <header className="panel-heading"><div><h2>{Icon && <Icon size={16} />}{title}</h2>{subtitle && <p>{subtitle}</p>}</div>{action}</header>}
    {children}
  </section>;
}
export function ViewLink({ to, children }) {
  return <Link to={to} className="view-link">{children}<ArrowUpRight size={14} /></Link>;
}
export function Empty({ title = 'Nothing to show', children, icon: Icon = Inbox }) {
  return <div className="empty"><span><Icon size={22} /></span><strong>{title}</strong>{children && <p>{children}</p>}</div>;
}
export function Failure({ error }) {
  return error ? <div className="error-message" role="alert"><CircleAlert size={17} />{error}</div> : null;
}
export function Loading() {
  return <div className="loading" role="status"><span /> Loading…</div>;
}
export function Modal({ title, children, onClose }) {
  const ref = useRef();
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog className="modal" ref={ref} onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="modal-inner">
      <header><h2>{title}</h2><button className="icon-button" aria-label="Close" onClick={onClose}><X size={19} /></button></header>
      {children}
    </div>
  </dialog>;
}
export function EventTable({ events, compact = false, onSelect, caption = 'Application events' }) {
  if (!events.length) return <Empty title="No events found">Events will appear here when telemetry is received.</Empty>;
  return <div className="table-scroll"><table className="data-table">
    <caption className="sr-only">{caption}</caption>
    <thead><tr><th>Time</th><th>Service</th><th>Level</th><th>Message</th>{!compact && <><th>HTTP</th><th>Latency</th></>}</tr></thead>
    <tbody>{events.map(event => <tr key={event.id} id={`event-${event.id}`}>
      <td className="mono faint"><time dateTime={event.timestamp}>{clock(event.timestamp)}</time></td>
      <td className="service-text">{event.service.name}</td>
      <td><Status value={event.level} raw /></td>
      <td className="log-message">{onSelect ? <button title={event.message} onClick={() => onSelect(event)}>{event.message}</button> : event.message}</td>
      {!compact && <><td className="mono faint">{event.statusCode ?? '—'}</td><td className="mono faint">{event.responseTimeMs == null ? '—' : `${event.responseTimeMs} ms`}</td></>}
    </tr>)}</tbody>
  </table></div>;
}

export const serviceIcons = { FRONTEND: Radio, BACKEND: Server, AUTH: ShieldCheck, DATABASE: Database, EXTERNAL_API: Network };

export function Radar({ className = '' }) {
  return <div className={`radar ${className}`} aria-hidden="true">
    <span className="radar-cross x" /><span className="radar-cross y" />
    <span className="radar-ring r1" /><span className="radar-ring r2" /><span className="radar-ring r3" />
    <span className="radar-dot d1" /><span className="radar-dot d2" /><span className="radar-dot d3" /><span className="radar-dot d4" />
    <span className="radar-center"><Ghost size={54} strokeWidth={1.35} /></span>
  </div>;
}
