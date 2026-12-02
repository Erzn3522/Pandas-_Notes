import { ArrowRight, GitMerge, Trash2 } from 'lucide-react';
import type { Id, Port } from '@/domain/models/types';
import { getInterfaceKind, listInterfaceKinds } from '@/domain/registry/registry';
import { deleteInterface, mergeInterfaces, renameInterface, setInterfaceField, updateInterface } from '@/domain/operations/operations';
import { getInterfaceUsage } from '@/domain/interfaces/resolution';
import { formatDiagramPath } from '@/domain/hierarchy/hierarchy';
import { Badge, Button, Field, ListEditor, Section, Select, TextArea, TextInput } from '@/components/ui';
import { accentVar } from '@/components/Icon';
import { editor, useEditor } from '@/state/store';
import { FieldGroup, InspectorHeader, NavLink } from './shared';

/** Canonical interface: rename once → every diagram, port label and export follows. */
export function InterfaceInspector({ interfaceId }: { interfaceId: Id }) {
  const project = useEditor((s) => s.project)!;
  const usage = getInterfaceUsage(project, interfaceId);
  if (!usage) return null;
  const { iface } = usage;
  const kind = getInterfaceKind(iface.kind);
  const others = Object.values(project.interfaces)
    .filter((i) => i.id !== iface.id)
    .sort((a, b) => a.name.localeCompare(b.name));

  const portLink = (p: Port) => {
    const n = project.nodes[p.nodeId];
    return (
      <div key={p.id} className="flex items-center gap-1 text-[12px]">
        <NavLink onClick={() => editor().navigateToNode(p.nodeId)} title={formatDiagramPath(project, n?.diagramId ?? '')}>
          {n?.name ?? '?'}
        </NavLink>
        <span className="truncate font-mono text-[11px] text-faint">.{p.name}</span>
      </div>
    );
  };

  return (
    <div>
      <InspectorHeader
        icon={<span className="mt-1 block h-2.5 w-2.5 rounded-full" style={{ background: accentVar(kind.edge.accent) }} />}
        title={<span className="font-mono">{iface.name}</span>}
        subtitle={`${kind.label} · canonical interface`}
      />
      <Section title="Definition">
        <Field label="Name (renaming updates every level and export)">
          <TextInput value={iface.name} mono onCommit={(v) => editor().commit((d) => renameInterface(d, interfaceId, v))} ariaLabel="Interface name" />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Kind">
            <Select
              ariaLabel="Interface kind"
              value={iface.kind}
              onChange={(v) => editor().commit((d) => updateInterface(d, interfaceId, { kind: v }))}
              options={listInterfaceKinds(project.metadata.templatePacks).map((k) => ({ value: k.id, label: k.label }))}
            />
          </Field>
          <Field label={kind.dataTypeLabel}>
            <TextInput value={iface.dataType} mono onCommit={(v) => editor().commit((d) => updateInterface(d, interfaceId, { dataType: v.trim() }))} placeholder="pkg/msg/Type" ariaLabel={kind.dataTypeLabel} />
          </Field>
        </div>
        <Field label="Description">
          <TextArea value={iface.description} onCommit={(v) => editor().commit((d) => updateInterface(d, interfaceId, { description: v }))} rows={2} ariaLabel="Interface description" />
        </Field>
        <Field label="Tags (use “TBD” or “external” for intentionally open ends)">
          <ListEditor values={iface.tags} onChange={(v) => editor().commit((d) => updateInterface(d, interfaceId, { tags: v }))} />
        </Field>
      </Section>
      {kind.fields.length > 0 && (
        <Section title={`${kind.label} properties`}>
          <FieldGroup defs={kind.fields} values={iface.fields} onChange={(k, v) => editor().commit((d) => setInterfaceField(d, interfaceId, k, v))} />
        </Section>
      )}
      <Section title="Resolved endpoints">
        <div className="text-[11px] text-muted">Actual components after following boundary bindings through every level.</div>
        <Field label={`${kind.producerLabel}s (${usage.producers.length})`}>
          {usage.producers.length ? usage.producers.map(portLink) : <Badge tone="warn">none</Badge>}
        </Field>
        <Field label={`${kind.consumerLabel}s (${usage.consumers.length})`}>
          {usage.consumers.length ? usage.consumers.map(portLink) : <Badge tone="warn">none</Badge>}
        </Field>
        {usage.boundaryPorts.length > 0 && <Field label={`Exposed by subsystems (${usage.boundaryPorts.length})`}>{usage.boundaryPorts.map(portLink)}</Field>}
      </Section>
      <Section title="Appears in diagrams" count={usage.diagramIds.length}>
        {usage.diagramIds.map((d) => (
          <NavLink key={d} onClick={() => editor().openDiagram(d)}>
            <span className="inline-flex items-center gap-1">
              <ArrowRight size={11} />
              {formatDiagramPath(project, d)}
            </span>
          </NavLink>
        ))}
        <div className="text-[11px] text-faint">
          {usage.connections.length} connection(s), {usage.bindings.length} boundary binding(s)
        </div>
      </Section>
      <Section title="Maintenance" defaultOpen={false}>
        <Field label="Merge another interface into this one">
          <Select
            ariaLabel="Merge interface"
            value=""
            onChange={(v) => {
              if (!v) return;
              const other = project.interfaces[v];
              if (window.confirm(`Merge “${other.name}” into “${iface.name}”? All references move here and “${other.name}” is deleted.`))
                editor().commit((d) => mergeInterfaces(d, interfaceId, v));
            }}
            options={[{ value: '', label: 'Choose interface to merge…' }, ...others.map((o) => ({ value: o.id, label: o.name }))]}
          />
        </Field>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="danger"
            onClick={() => {
              if (window.confirm(`Delete interface “${iface.name}”? ${usage.ports.length} port(s) will become unassigned.`)) {
                editor().commit((d) => deleteInterface(d, interfaceId));
                editor().clearSelection();
              }
            }}
          >
            <Trash2 size={12} /> Delete interface
          </Button>
          <span className="flex items-center gap-1 text-[11px] text-faint">
            <GitMerge size={11} /> id <span className="font-mono">{iface.id}</span>
          </span>
        </div>
      </Section>
    </div>
  );
}
