import { useMemo } from 'react';
import { Background, Controls, Handle, MarkerType, Position, ReactFlow } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Network, Server } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { useResource, useWorkspace } from './data.jsx';
import { dateTime, Empty, Failure, Loading, Page, Panel, serviceIcons, shortId, Status, titleCase, ViewLink } from './ui.jsx';

function ServiceNode({ data }) {
  const Icon = serviceIcons[data.type] ?? Server;
  return <div className={`graph-node ${data.impacted ? 'impacted' : ''} ${data.selected ? 'selected' : ''}`}>
    <Handle type="target" position={Position.Left} isConnectable={false} />
    <div className="graph-node-title"><span className="service-icon"><Icon size={16} /></span><strong>{data.name}</strong></div>
    <Status value={data.status} />
    {data.impacted && <small>Potential impact</small>}
    <Handle type="source" position={Position.Right} isConnectable={false} />
  </div>;
}
const nodeTypes = { service: ServiceNode };

export function ServiceGraph({ graph, selected, onSelect, className = '' }) {
  const { services, edges, affected } = graph;
  const layout = useMemo(() => {
    const remaining = new Set(services.map(service => service.id));
    const columns = [];
    while (remaining.size) {
      const roots = [...remaining].filter(id => !edges.some(edge => edge.targetServiceId === id && remaining.has(edge.sourceServiceId)));
      if (!roots.length) roots.push(remaining.values().next().value);
      columns.push(roots);
      for (const id of roots) remaining.delete(id);
    }
    return new Map(columns.flatMap((column, index) => column.map((id, row) => [
      id, { x: index * 243, y: (row - (column.length - 1) / 2) * 142 }
    ])));
  }, [services, edges]);
  if (!services.length) return <Empty title="No services mapped" icon={Network}>Register services and dependencies in Settings.</Empty>;
  const nodes = services.map(service => ({
    id: service.id, type: 'service', position: layout.get(service.id),
    data: { ...service, selected: selected === service.id, impacted: affected.includes(service.id) && service.status !== 'UNHEALTHY' },
    ariaLabel: `${service.name}, ${titleCase(service.status)}${affected.includes(service.id) ? ', affected' : ''}`
  }));
  const connections = edges.map(edge => {
    const highlight = affected.includes(edge.sourceServiceId) && affected.includes(edge.targetServiceId);
    const color = highlight ? '#a683ed' : '#514866';
    return {
      id: edge.id, source: edge.sourceServiceId, target: edge.targetServiceId, animated: highlight,
      type: 'smoothstep', style: { stroke: color, strokeWidth: 2 }, markerEnd: { type: MarkerType.ArrowClosed, color }
    };
  });
  return <div className={`flow-container ${className}`}>
    <ReactFlow key={services.map(service => service.id).join(',')} nodes={nodes} edges={connections} nodeTypes={nodeTypes}
      nodesDraggable={false} nodesConnectable={false} onNodeClick={onSelect ? (_, node) => onSelect(node.id) : undefined}
      onSelectionChange={onSelect ? ({ nodes: selectedNodes }) => { if (selectedNodes[0]) onSelect(selectedNodes[0].id); } : undefined}
      fitView minZoom={0.15} maxZoom={2} fitViewOptions={{ padding: 0.27, maxZoom: 1.04 }} proOptions={{ hideAttribution: true }} colorMode="dark"
      aria-label="Directed service dependency graph">
      <Background gap={21} size={1.1} color="#363045" /><Controls showInteractive={false} />
    </ReactFlow>
  </div>;
}

export function Services() {
  const { projectId } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const selected = params.get('selected');
  const { data: graph, error } = useResource(`/projects/${projectId}/graph`);
  const { data: service, error: detailError } = useResource(selected ? '/services/' + selected : null);
  return <Page title="Service map" description="Explore service dependencies and trace the potential impact of failures." actions={<ViewLink to="/settings">Manage services</ViewLink>}>
    <Failure error={error} />
    {graph ? <>
      <div className={`service-layout ${selected ? 'with-detail' : ''}`}>
        <Panel title="Application topology" subtitle={`${graph.services.length} services · ${graph.edges.length} directed dependencies`}
          action={<div className="graph-legend"><Status value="HEALTHY" /><Status value="DEGRADED" /><Status value="UNHEALTHY" /><Status value="UNKNOWN" /></div>}>
          <ServiceGraph graph={graph} selected={selected} onSelect={id => setParams({ selected: id }, { replace: true })} />
          <div className="panel-footer">Arrows point from a service to its dependency. Violet outlines mark potential impact.</div>
        </Panel>
        {selected && <Panel title="Service details" action={<button className="text-button" onClick={() => setParams({})}>Close</button>}>
          <Failure error={detailError} />
          {service ? <div className="section-pad service-detail">
            <h3>{service.name}</h3><Status value={service.status} />
            <dl className="facts">
              <dt>Type</dt><dd>{titleCase(service.type)}</dd><dt>Last seen</dt><dd>{dateTime(service.lastSeenAt)}</dd>
              <dt>Latency</dt><dd>{service.responseTimeMs == null ? '—' : `${service.responseTimeMs} ms`}</dd>
              <dt>Depends on</dt><dd>{service.dependencies.map(edge => graph.services.find(node => node.id === edge.targetServiceId)?.name).join(', ') || '—'}</dd>
            </dl>
            <h4>Recent errors</h4>
            {service.recentErrors.length ? <ul className="plain-list">{service.recentErrors.map(event => <li key={event.id}><Link to={`/events?event=${event.id}`}>{event.message}</Link></li>)}</ul> : <p className="faint">No recent errors.</p>}
            <h4>Associated incidents</h4>
            {service.incidents.length ? <ul className="plain-list">{service.incidents.map(record => <li key={record.id}><Link to={`/incidents/${record.id}`}>{shortId(record.id)} · {record.title}</Link></li>)}</ul> : <p className="faint">No associated incidents.</p>}
          </div> : !detailError && <Loading />}
        </Panel>}
      </div>
      <Panel title="Registered services">
        {graph.services.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Service</th><th>Type</th><th>Health</th><th>Last response</th><th>Last seen</th></tr></thead>
          <tbody>{graph.services.map(record => <tr key={record.id}><td><button className="text-button" onClick={() => setParams({ selected: record.id }, { replace: true })}>{record.name}</button></td><td>{titleCase(record.type)}</td><td><Status value={record.status} /></td><td className="mono">{record.responseTimeMs == null ? '—' : `${record.responseTimeMs} ms`}</td><td>{dateTime(record.lastSeenAt)}</td></tr>)}</tbody></table></div>
        : <Empty title="No registered services" />}
      </Panel>
    </> : !error && <Loading />}
  </Page>;
}
