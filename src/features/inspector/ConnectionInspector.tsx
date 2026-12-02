import { ArrowRight, Trash2 } from 'lucide-react';
import type { Id } from '@/domain/models/types';
import { getInterfaceKind } from '@/domain/registry/registry';
import { deleteBindings, deleteConnections, setEdgeRoute, setPortInterface, updateConnection } from '@/domain/operations/operations';
import type { RouteStyle } from '@/domain/models/types';
import { resolveConnection, externalPeersOfPort, bindingsOfBoundaryPort } from '@/domain/interfaces/resolution';
import { formatDiagramPath } from '@/domain/hierarchy/hierarchy';
import { QOS_DURABILITY, QOS_RELIABILITY } from '@/templates/ros2';
import { Badge, Button, Field, Section, Select, TextInput } from '@/components/ui';
import { editor, useEditor } from '@/state/store';
import { InspectorHeader, InterfacePicker, NavLink } from './shared';
import { useValidation } from '@/state/useDerived';

export function ConnectionInspector({ connectionId }: { connectionId: Id }) {
  const project = useEditor((s) => s.project)!;
  const issues = useValidation().filter((i) => i.target.kind === 'connection' && i.target.id === connectionId);
  const res = resolveConnection(project, connectionId);
  if (!res) return null;
  const c = res.connection;
  const src = project.ports[c.sourcePortId];
  const tgt = project.ports[c.targetPortId];
  const iface = c.interfaceId ? project.interfaces[c.interfaceId] : undefined;
  const kind = getInterfaceKind(iface?.kind ?? 'data');
  const name = (nodeId: Id) => project.nodes[nodeId]?.name ?? '?';
  return (
    <div>
      <InspectorHeader title={iface ? <span className="font-mono">{iface.name}</span> : 'Connection'} subtitle={`${kind.label} connection`} />
      {issues.length > 0 && (
        <div className="flex flex-col gap-1 border-b border-border bg-danger-soft/40 px-3 py-2">
          {issues.map((i) => (
            <div key={i.key} className={i.severity === 'error' ? 'text-[12px] text-danger' : 'text-[12px] text-warn'}>
              {i.message}
            </div>
          ))}
        </div>
      )}
      <Section title="Endpoints">
        <div className="flex items-center gap-1.5 text-[12px]">
          <NavLink onClick={() => editor().navigateToNode(c.sourceNodeId)}>{name(c.sourceNodeId)}</NavLink>
          <span className="font-mono text-[11px] text-faint">.{src?.name}</span>
          <ArrowRight size={12} className="text-muted" />
          <NavLink onClick={() => editor().navigateToNode(c.targetNodeId)}>{name(c.targetNodeId)}</NavLink>
          <span className="font-mono text-[11px] text-faint">.{tgt?.name}</span>
        </div>
        <Field label="Logical interface">
          <div className="flex gap-1">
            <InterfacePicker
              value={c.interfaceId}
              onChange={(id) =>
                editor().commit((d) => {
                  updateConnection(d, connectionId, { interfaceId: id });
                  if (id) {
                    setPortInterface(d, c.sourcePortId, id);
                    setPortInterface(d, c.targetPortId, id);
                  }
                })
              }
            />
          </div>
        </Field>
        {iface && (
          <Button size="sm" onClick={() => editor().navigateToInterface(iface.id)}>
            Inspect interface definition
          </Button>
        )}
        <Field label="Label override (optional)">
          <TextInput value={c.label} onCommit={(v) => editor().commit((d) => updateConnection(d, connectionId, { label: v }))} placeholder={iface?.name ?? ''} ariaLabel="Label override" />
        </Field>
      </Section>
      <Section title="Route">
        <RouteControls diagramId={c.diagramId} edgeId={connectionId} />
      </Section>
      {iface?.kind === 'topic' && (
        <Section title="Subscriber QoS request">
          <div className="text-[11px] text-muted">Requested by the subscriber; checked against the publisher offer on the topic definition.</div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Reliability">
              <Select
                ariaLabel="Requested reliability"
                value={c.metadata.requestedReliability ?? ''}
                onChange={(v) => editor().commit((d) => updateConnection(d, connectionId, { metadata: { ...d.connections[connectionId].metadata, requestedReliability: v } }))}
                options={['', ...QOS_RELIABILITY].map((x) => ({ value: x, label: x || '(default)' }))}
              />
            </Field>
            <Field label="Durability">
              <Select
                ariaLabel="Requested durability"
                value={c.metadata.requestedDurability ?? ''}
                onChange={(v) => editor().commit((d) => updateConnection(d, connectionId, { metadata: { ...d.connections[connectionId].metadata, requestedDurability: v } }))}
                options={['', ...QOS_DURABILITY].map((x) => ({ value: x, label: x || '(default)' }))}
              />
            </Field>
          </div>
        </Section>
      )}
      <Section title="Implemented by (resolved across levels)">
        <Field label={`${kind.producerLabel}s`}>
          {res.producers.map((p) => (
            <NavLink key={p.id} onClick={() => editor().navigateToNode(p.nodeId)} title={formatDiagramPath(project, project.nodes[p.nodeId]?.diagramId ?? '')}>
              {name(p.nodeId)}
              <span className="font-mono text-[11px] text-faint">.{p.name}</span>
            </NavLink>
          ))}
        </Field>
        <Field label={`${kind.consumerLabel}s`}>
          {res.consumers.map((p) => (
            <NavLink key={p.id} onClick={() => editor().navigateToNode(p.nodeId)} title={formatDiagramPath(project, project.nodes[p.nodeId]?.diagramId ?? '')}>
              {name(p.nodeId)}
              <span className="font-mono text-[11px] text-faint">.{p.name}</span>
            </NavLink>
          ))}
        </Field>
      </Section>
      <div className="p-3">
        <Button
          size="sm"
          variant="danger"
          onClick={() => {
            editor().commit((d) => deleteConnections(d, [connectionId]));
            editor().clearSelection();
          }}
        >
          <Trash2 size={12} /> Delete connection
        </Button>
      </div>
    </div>
  );
}

export function BindingInspector({ bindingId }: { bindingId: Id }) {
  const project = useEditor((s) => s.project)!;
  const b = project.boundaryBindings[bindingId];
  if (!b) return null;
  const bp = project.ports[b.boundaryPortId];
  const ip = project.ports[b.innerPortId];
  const iface = bp?.interfaceId ? project.interfaces[bp.interfaceId] : undefined;
  return (
    <div>
      <InspectorHeader title="Boundary binding" subtitle="Public subsystem port ↔ internal component port" />
      <Section title="Binding">
        <Field label="Public port">
          <div className="font-mono text-[12px]">
            {project.nodes[bp?.nodeId ?? '']?.name}.{bp?.name}
          </div>
        </Field>
        <Field label="Internal port">
          <NavLink onClick={() => editor().navigateToNode(ip.nodeId)}>
            {project.nodes[ip?.nodeId ?? '']?.name}
            <span className="font-mono text-[11px] text-faint">.{ip?.name}</span>
          </NavLink>
        </Field>
        <Field label="Interface">{iface ? <NavLink onClick={() => editor().navigateToInterface(iface.id)}>{iface.name}</NavLink> : <Badge tone="warn">none</Badge>}</Field>
        <RouteControls diagramId={b.diagramId} edgeId={bindingId} />
        <Button
          size="sm"
          variant="danger"
          onClick={() => {
            editor().commit((d) => deleteBindings(d, [bindingId]));
            editor().clearSelection();
          }}
        >
          <Trash2 size={12} /> Remove binding
        </Button>
      </Section>
    </div>
  );
}

export function BoundaryPortInspector({ portId }: { portId: Id }) {
  const project = useEditor((s) => s.project)!;
  const port = project.ports[portId];
  if (!port) return null;
  const owner = project.nodes[port.nodeId];
  const iface = port.interfaceId ? project.interfaces[port.interfaceId] : undefined;
  const peers = externalPeersOfPort(project, portId);
  const bindings = bindingsOfBoundaryPort(project, portId);
  return (
    <div>
      <InspectorHeader title={<span className="font-mono">{iface?.name ?? port.name}</span>} subtitle={`${port.direction === 'in' ? 'Public input' : 'Public output'} of ${owner?.name}`} />
      <Section title="Public port">
        <Field label="Port name">
          <div className="font-mono text-[12px]">{port.name}</div>
        </Field>
        <Field label="Interface">
          <InterfacePicker value={port.interfaceId} onChange={(id) => editor().commit((d) => setPortInterface(d, portId, id))} />
        </Field>
        <Field label={port.direction === 'in' ? 'Comes from (outside)' : 'Goes to (outside)'}>
          {peers.length ? (
            peers.map((pe) => (
              <NavLink key={pe.connection.id} onClick={() => editor().navigateToNode(pe.peerPort.nodeId)}>
                {project.nodes[pe.peerPort.nodeId]?.name}
                <span className="font-mono text-[11px] text-faint">.{pe.peerPort.name}</span>
                {pe.resolved.length > 0 && pe.resolved[0].id !== pe.peerPort.id && (
                  <span className="text-[11px] text-faint"> → {[...new Set(pe.resolved.map((r) => project.nodes[r.nodeId]?.name))].join(', ')}</span>
                )}
              </NavLink>
            ))
          ) : (
            <span className="text-[12px] text-faint">Not connected at the parent level.</span>
          )}
        </Field>
        <Field label={`Bound to internal ports (${bindings.length})`}>
          {bindings.length ? (
            bindings.map((b) => {
              const ip = project.ports[b.innerPortId];
              return (
                <NavLink key={b.id} onClick={() => editor().navigateToNode(ip.nodeId)}>
                  {project.nodes[ip.nodeId]?.name}
                  <span className="font-mono text-[11px] text-faint">.{ip.name}</span>
                </NavLink>
              );
            })
          ) : (
            <Badge tone="warn">Unbound — drag from this block to an internal port</Badge>
          )}
        </Field>
        <Button size="sm" onClick={() => editor().goUp()}>
          Show subsystem at parent level
        </Button>
      </Section>
    </div>
  );
}

/** Route style + reset for a connection or binding. Bend points are edited on the canvas. */
export function RouteControls({ diagramId, edgeId }: { diagramId: Id; edgeId: Id }) {
  const route = useEditor((s) => s.project?.diagrams[diagramId]?.edgeRoutes?.[edgeId]);
  return (
    <>
      <Field label="Style">
        <Select<RouteStyle>
          ariaLabel="Route style"
          value={route?.style ?? 'bezier'}
          onChange={(v) => editor().commit((d) => setEdgeRoute(d, diagramId, edgeId, { style: v, points: route?.points ?? [] }))}
          options={[
            { value: 'bezier', label: 'Curved' },
            { value: 'orthogonal', label: 'Orthogonal' },
            { value: 'straight', label: 'Straight' },
          ]}
        />
      </Field>
      <div className="text-[11px] text-muted">
        On the canvas: drag a “+” on the selected connection to add a bend point, drag points to move them, double-click a point to remove it.
        {route?.points.length ? ` (${route.points.length} bend point${route.points.length > 1 ? 's' : ''})` : ''}
      </div>
      {route && (
        <Button size="sm" onClick={() => editor().commit((d) => setEdgeRoute(d, diagramId, edgeId, null))}>
          Reset route
        </Button>
      )}
    </>
  );
}
