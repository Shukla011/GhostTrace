import { useState } from 'react';
import { Copy, KeyRound, Link2, Plus, Trash2 } from 'lucide-react';
import { api, publicDemo, useResource, useWorkspace } from './data.jsx';
import { Button, dateTime, Empty, Failure, Loading, Modal, Page, Panel, Status, titleCase } from './ui.jsx';

const thresholds = [
  ['errorCount', 'Errors before incident', 3, 2, 50],
  ['slowCount', 'Slow responses before incident', 3, 2, 50],
  ['slowMs', 'Slow response threshold (ms)', 800, 50, 60000],
  ['windowSeconds', 'Detection window (seconds)', 60, 5, 600]
];
const types = ['FRONTEND', 'BACKEND', 'DATABASE', 'AUTH', 'EXTERNAL_API', 'OTHER'];
const health = ['UNKNOWN', 'HEALTHY', 'DEGRADED', 'UNHEALTHY'];
const fields = event => Object.fromEntries(new FormData(event.currentTarget));
function Form({ children, submit, label, ...props }) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  return <form className="section-pad field-stack" {...props} onSubmit={async event => {
    event.preventDefault();
    const data = fields(event);
    const form = event.currentTarget;
    setError(''); setPending(true);
    try { await submit(data); if (props['data-reset']) form.reset(); }
    catch (failure) { setError(failure.message); }
    finally { setPending(false); }
  }}>
    {children}<Failure error={error} /><Button variant="primary" type="submit" disabled={pending}>{pending ? 'Saving…' : label}</Button>
  </form>;
}

function HostedSettings() {
  const { projectId, simulation, refresh, setNotice } = useWorkspace();
  const [error, setError] = useState('');
  return <Page title="Demo settings" description="This test workspace uses synthetic events stored in your browser tab.">
    <Panel title="Reset demo workspace" subtitle="Restore the original services and clear your simulated incidents.">
      <div className="section-pad field-stack">
        <Failure error={error} />
        <Button disabled={simulation} onClick={async () => {
          try {
            await api('/projects/' + projectId + '/demo/reset', 'POST', {});
            refresh();
            setNotice('Demo workspace reset.');
            setError('');
          } catch (failure) { setError(failure.message); }
        }}>Reset demo workspace</Button>
      </div>
    </Panel>
  </Page>;
}

export function Settings() {
  return publicDemo ? <HostedSettings /> : <WorkspaceSettings />;
}

function WorkspaceSettings() {
  const { projectId, project, user, setUser, projects, choose, refresh, refreshProjects, simulation, setNotice } = useWorkspace();
  const path = `/projects/${projectId}`;
  const { data: graph, error: graphError } = useResource(path + '/graph');
  const { data: keys, error: keyError } = useResource(path + '/keys');
  const [key, setKey] = useState('');
  const [editService, setEditService] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [actionError, setActionError] = useState('');
  const [mutating, setMutating] = useState(false);
  const notify = message => { refresh(); setNotice(message); };
  const serviceName = id => graph?.services.find(service => service.id === id)?.name ?? 'Unknown';
  const options = graph?.services.map(service => <option key={service.id} value={service.id}>{service.name}</option>);
  return <Page title="Settings" description="Manage your workspaces, service integrations, and detection rules.">
    <div className="settings-grid">
      <Panel title="Workspace" subtitle="Application identity">
        <Form key={project.id} label="Save workspace" submit={async values => {
          await api(path, 'PATCH', values); await refreshProjects(); notify('Workspace updated.');
        }}><label>Name<input name="name" required maxLength={80} defaultValue={project.name} /></label>
          <label>Description<textarea rows={2} maxLength={500} name="description" defaultValue={project.description} /></label>
        </Form>
      </Panel>
      <Panel title="Incident detection" subtitle="Thresholds for automatic incident creation">
        <Form key={JSON.stringify(project.detectionConfig)} label="Save thresholds" submit={async values => {
          await api(path, 'PATCH', { detectionConfig: Object.fromEntries(Object.entries(values).map(([name, value]) => [name, Number(value)])) });
          await refreshProjects(); notify('Thresholds updated.');
        }}><div className="form-grid">{thresholds.map(([name, label, value, min, max]) =>
          <label key={name}>{label}<input type="number" name={name} defaultValue={project.detectionConfig[name] ?? value} min={min} max={max} required /></label>)}</div>
        </Form>
      </Panel>
      <Panel title="Register service" subtitle="Add an application component" icon={Plus}>
        <Form label="Register service" data-reset="true" submit={async values => {
          await api(path + '/services', 'POST', values); notify('Service registered.');
        }}><label>Service name<input name="name" required maxLength={80} placeholder="Payments API" /></label>
          <label>Service type<select name="type" defaultValue="BACKEND">{types.map(type => <option key={type} value={type}>{titleCase(type)}</option>)}</select></label>
        </Form>
      </Panel>
      <Panel title="Register dependency" subtitle="Set which service relies on another" icon={Link2}>
        <Form label="Add dependency" data-reset="true" submit={async values => {
          await api(path + '/dependencies', 'POST', values); notify('Dependency registered.');
        }}><label>Dependent service<select name="sourceServiceId" defaultValue="" required><option value="" disabled>Select source</option>{options}</select></label>
          <label>Depends on<select name="targetServiceId" defaultValue="" required><option value="" disabled>Select target</option>{options}</select></label>
        </Form>
      </Panel>
      <Panel title="Registered services">
        <Failure error={graphError} />
        {graph ? graph.services.length ? <div className="settings-list">{graph.services.map(service =>
          <div key={service.id}><span><strong>{service.name}</strong><small>{titleCase(service.type)}</small></span><Status value={service.status} /><Button onClick={() => setEditService(service)}>Edit</Button></div>)}</div> : <Empty title="No services" /> : !graphError && <Loading />}
      </Panel>
      <Panel title="Registered dependencies">
        {graph ? graph.edges.length ? <div className="settings-list">{graph.edges.map(edge =>
          <div key={edge.id}><span><strong>{serviceName(edge.sourceServiceId)}</strong><small>Depends on {serviceName(edge.targetServiceId)}</small></span>
            <button className="icon-button" aria-label={`Remove dependency from ${serviceName(edge.sourceServiceId)} to ${serviceName(edge.targetServiceId)}`} onClick={() =>
              setConfirmation({ label: 'Remove dependency', description: `Remove the dependency on ${serviceName(edge.targetServiceId)}?`, path: path + '/dependencies/' + edge.id, method: 'DELETE' })}><Trash2 size={15} /></button></div>)}</div> : <Empty title="No dependencies" /> : !graphError && <Loading />}
      </Panel>
      <Panel title="Ingestion keys" subtitle="Authorize apps to send events" icon={KeyRound}>
        <Form label="Generate key" data-reset="true" submit={async value => {
          const created = await api(path + '/keys', 'POST', value);
          setKey(created.key); refresh();
        }}><label>Key label<input name="label" placeholder="Local development" required maxLength={80} /></label></Form>
        <div className="panel-footer"><code>POST /api/v1/events/ingest</code><br />Send the key in the <code>X-API-Key</code> header.</div>
        <Failure error={keyError} />
        {keys && <div className="settings-list">{keys.map(record =>
          <div key={record.id}><span><strong>{record.name}</strong><small className="mono">{record.keyPrefix}… · {dateTime(record.createdAt)}</small></span>
            {record.revokedAt ? <span className="chip">Revoked</span> : <Button onClick={() => setConfirmation({ label: 'Revoke key', description: `Revoke ${record.name} and stop it from ingesting events?`, path: '/keys/' + record.id, method: 'DELETE' })}>Revoke</Button>}</div>)}</div>}
      </Panel>
      {user.demo ? <Panel title="Demo data" subtitle="Restore the five original services and seed traffic.">
        <div className="section-pad"><Button disabled={simulation} onClick={() => setConfirmation({
          label: 'Reset demo', description: 'Resetting deletes this demo’s events, incidents, and service setup before restoring seed data.', path: path + '/demo/reset', method: 'POST'
        })}>Reset demo workspace</Button></div>
      </Panel> : <>
        <Panel title="Account" subtitle={user.email}>
          <Form label="Save profile" submit={async ({ name, currentPassword, newPassword }) => {
            setUser(await api('/auth/me', 'PATCH', { name, currentPassword: currentPassword || undefined, newPassword: newPassword || undefined }));
            notify('Profile updated.');
          }}><label>Display name<input name="name" required maxLength={80} defaultValue={user.name} /></label>
            <label>Current password<input type="password" name="currentPassword" autoComplete="current-password" /></label>
            <label>New password<input type="password" name="newPassword" minLength={8} maxLength={72} autoComplete="new-password" /></label>
          </Form>
        </Panel>
        <Panel title="Monitored workspaces" subtitle={`${projects.length} owned workspaces`}>
          <Form label="Create workspace" data-reset="true" submit={async values => {
            const record = await api('/projects', 'POST', values); await refreshProjects(); choose(record.id); notify('Workspace created.');
          }}><label>Workspace name<input name="name" required maxLength={80} /></label></Form>
        </Panel>
      </>}
    </div>
    {key && <Modal title="Copy your ingestion key" onClose={() => setKey('')}>
      <p className="modal-description">Save this key now. GhostTrace only shows the full value once.</p>
      <pre className="one-time-key">{key}</pre>
      <div className="modal-actions"><Button onClick={() => setKey('')}>Done</Button><Button variant="primary" onClick={async () => {
        try { await navigator.clipboard.writeText(key); setNotice('Key copied.'); }
        catch { setNotice('Select and copy the key from the dialog.'); }
      }}><Copy size={15} /> Copy key</Button></div>
    </Modal>}
    {editService && <Modal title="Edit service" onClose={() => setEditService(null)}>
      <Form label="Save service" submit={async values => {
        await api('/services/' + editService.id, 'PATCH', values); setEditService(null); notify('Service updated.');
      }}><label>Name<input name="name" defaultValue={editService.name} required maxLength={80} /></label>
        <label>Type<select name="type" defaultValue={editService.type}>{types.map(type => <option key={type} value={type}>{titleCase(type)}</option>)}</select></label>
        <label>Health<select name="status" defaultValue={editService.status}>{health.map(value => <option key={value} value={value}>{titleCase(value)}</option>)}</select></label>
      </Form>
    </Modal>}
    {confirmation && <Modal title={confirmation.label} onClose={() => { if (!mutating) { setConfirmation(null); setActionError(''); } }}>
      <p className="modal-description">{confirmation.description}</p><Failure error={actionError} />
      <div className="modal-actions"><Button disabled={mutating} onClick={() => { setConfirmation(null); setActionError(''); }}>Cancel</Button>
        <Button variant="danger" disabled={mutating} onClick={async () => {
          setActionError(''); setMutating(true);
          try {
            await api(confirmation.path, confirmation.method, confirmation.method === 'POST' ? {} : undefined);
            setConfirmation(null); notify('Workspace updated.');
          } catch (failure) { setActionError(failure.message); }
          finally { setMutating(false); }
        }}>{mutating ? 'Working…' : confirmation.label}</Button></div>
    </Modal>}
  </Page>;
}
