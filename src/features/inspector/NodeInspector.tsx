import { useState } from 'react';
import { ArrowLeftRight, Eye, Layers, Pencil, Plus, SquareArrowOutUpRight, Trash2 } from 'lucide-react';
import type { ArchNode, Id, Port, PortDirection } from '@/domain/models/types';
import { BUILTIN_PHASES, BUILTIN_STATUSES, VALIDATION_STATUSES } from '@/domain/models/types';
import { getNodeType, listNodeTypes } from '@/domain/registry/registry';
import {
  addParameter,
  addPort,
  deleteChildDiagram,
  deleteParameter,
  deletePort,
  layoutBoundaryPorts,
  saveNodeAsTemplate,
  setNodeField,
  setPortInterface,
  setPortSide,
  reorderPorts,
  updateNode,
  updateParameter,
  updatePort,
} from '@/domain/operations/operations';
import { getPortsOfNode, formatDiagramPath } from '@/domain/hierarchy/hierarchy';
import { bindingsOfBoundaryPort, externalPeersOfPort } from '@/domain/interfaces/resolution';
import { accentVar, TypeIcon } from '@/components/Icon';
import { Badge, Button, Checkbox, cx, Field, IconButton, ListEditor, Markdown, Section, Select, TextArea, TextInput } from '@/components/ui';
import { editor, useEditor } from '@/state/store';
import { autoOrientPorts, openOrCreateInternalDiagram } from '@/state/commands';
import { portSide } from '@/domain/graph/geometry';
import { FieldGroup, InspectorHeader, InterfacePicker, NavLink } from './shared';

const COLORS = ['', 'indigo', 'blue', 'sky', 'cyan', 'teal', 'emerald', 'amber', 'orange', 'red', 'pink', 'violet', 'slate'];

export function NodeInspector({ nodeId }: { nodeId: Id }) {
  const project = useEditor((s) => s.project)!;
  const node = project.nodes[nodeId];
  const [previewDesc, setPreviewDesc] = useState(true);
  const [dragPort, setDragPort] = useState<Id | null>(null);
  const [dropTarget, setDropTarget] = useState<Id | null>(null);
  if (!node) return null;
  const def = getNodeType(node.type);
  const has = (s: (typeof def.sections)[number]) => def.sections.includes(s);
  const up = (patch: Partial<ArchNode>) => editor().commit((d) => updateNode(d, nodeId, patch));
  const statuses = [...BUILTIN_STATUSES, ...project.metadata.customStatuses];
  const phases = [...BUILTIN_PHASES, ...project.metadata.customPhases];
  const types = listNodeTypes(project.metadata.templatePacks);
  const ports = getPortsOfNode(project, nodeId);
  const params = Object.values(project.parameters)
    .filter((x) => x.ownerNodeId === nodeId)
    .sort((a, b) => a.name.localeCompare(b.name));
  const profiles = Object.values(project.profiles);
  const childCount = node.childDiagramId ? Object.values(project.nodes).filter((n) => n.diagramId === node.childDiagramId).length : 0;

  /** Move a port to position `to` within its side group (one undo step). */
  const moveTo = (group: Port[], portId: Id, to: number) => {
    const ids = group.map((p) => p.id).filter((id) => id !== portId);
    ids.splice(Math.max(0, Math.min(to, ids.length)), 0, portId);
    editor().commit((d) => reorderPorts(d, nodeId, ids));
  };
  const renderPort = (port: Port, index: number, group: Port[]) => {
            const iface = port.interfaceId ? project.interfaces[port.interfaceId] : undefined;
            const bound = bindingsOfBoundaryPort(project, port.id).length;
            const peers = externalPeersOfPort(project, port.id);
            return (
              <div
                key={port.id}
                className={cx('flex flex-col gap-1 rounded-md border p-1.5', dragPort === port.id ? 'border-accent opacity-50' : dropTarget === port.id ? 'border-accent' : 'border-border')}
                onDragOver={(e) => {
                  if (!dragPort || !group.some((g) => g.id === dragPort)) return;
                  e.preventDefault();
                  setDropTarget(port.id);
                }}
                onDragLeave={() => setDropTarget((t) => (t === port.id ? null : t))}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragPort && dragPort !== port.id) moveTo(group, dragPort, index);
                  setDragPort(null);
                  setDropTarget(null);
                }}
              >
                <div className="flex items-center gap-1">
                  <span
                    draggable
                    title="Drag to reorder"
                    className="cursor-grab select-none px-0.5 text-[12px] leading-none text-faint hover:text-text active:cursor-grabbing"
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', port.id);
                      setDragPort(port.id);
                    }}
                    onDragEnd={() => {
                      setDragPort(null);
                      setDropTarget(null);
                    }}
                  >
                    ⋮⋮
                  </span>
                  <div className="flex flex-col">
                    <button type="button" aria-label="Move up" title="Move up" disabled={index === 0} className="h-3 text-[9px] leading-none text-faint hover:text-text disabled:opacity-25" onClick={() => moveTo(group, port.id, index - 1)}>
                      ▲
                    </button>
                    <button type="button" aria-label="Move down" title="Move down" disabled={index === group.length - 1} className="h-3 text-[9px] leading-none text-faint hover:text-text disabled:opacity-25" onClick={() => moveTo(group, port.id, index + 1)}>
                      ▼
                    </button>
                  </div>
                  <Select<PortDirection>
                    ariaLabel="Direction"
                    className="w-[64px] shrink-0"
                    value={port.direction}
                    onChange={(v) =>
                      editor().commit((d) => {
                        updatePort(d, port.id, { direction: v });
                        if (node.childDiagramId) {
                          delete d.diagrams[node.childDiagramId].boundaryLayout[port.id];
                          layoutBoundaryPorts(d, node.childDiagramId);
                        }
                      })
                    }
                    options={[
                      { value: 'in', label: 'in' },
                      { value: 'out', label: 'out' },
                      { value: 'inout', label: 'in/out' },
                    ]}
                  />
                  <TextInput value={port.name} mono onCommit={(v) => v.trim() && editor().commit((d) => updatePort(d, port.id, { name: v.trim() }))} ariaLabel="Port name" />
                  <IconButton
                    label={`Port on the ${portSide(project, port)} edge — click to move it to the ${portSide(project, port) === 'left' ? 'right' : 'left'}`}
                    onClick={() => editor().commit((d) => setPortSide(d, port.id, portSide(project, port) === 'left' ? 'right' : 'left'))}
                  >
                    <span className="font-mono text-[10px]">{portSide(project, port) === 'left' ? '◧' : '◨'}</span>
                  </IconButton>
                  <IconButton
                    label="Delete port"
                    onClick={() => {
                      const n = peers.length + bound;
                      if (!n || window.confirm(`Port “${port.name}” has ${n} connection(s)/binding(s), which will be removed.`)) editor().commit((d) => deletePort(d, port.id));
                    }}
                  >
                    <Trash2 size={13} />
                  </IconButton>
                </div>
                <div className="flex items-center gap-1">
                  <InterfacePicker value={port.interfaceId} onChange={(id) => editor().commit((d) => setPortInterface(d, port.id, id))} compact />
                  {iface && (
                    <IconButton label="Inspect interface" onClick={() => editor().navigateToInterface(iface.id)}>
                      <ArrowLeftRight size={13} />
                    </IconButton>
                  )}
                </div>
                {(peers.length > 0 || bound > 0 || (node.childDiagramId && childCount > 0)) && (
                  <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted">
                    {peers.map((pe) => (
                      <NavLink key={pe.connection.id} onClick={() => editor().navigateToNode(pe.peerPort.nodeId)}>
                        {port.direction === 'in' ? '← ' : '→ '}
                        {project.nodes[pe.peerPort.nodeId]?.name}
                      </NavLink>
                    ))}
                    {node.childDiagramId && childCount > 0 && (bound ? <Badge tone="ok">bound ×{bound}</Badge> : <Badge tone="warn">unbound</Badge>)}
                  </div>
                )}
              </div>
            );
            };
  return (
    <div>
      <InspectorHeader
        icon={<TypeIcon name={node.style.icon ?? def.icon} size={16} style={{ color: accentVar(node.style.color ?? def.accent) }} />}
        title={node.name}
        subtitle={formatDiagramPath(project, node.diagramId)}
      />
      <Section title="General">
        <Field label="Display name">
          <TextInput value={node.name} onCommit={(v) => v.trim() && up({ name: v.trim() })} ariaLabel="Display name" />
        </Field>
        {def.shape !== 'note' && def.shape !== 'group' && (
          <Field label={def.pack === 'ros2' ? 'Technical name (ROS node name)' : 'Technical name'}>
            <TextInput value={node.technicalName} mono onCommit={(v) => up({ technicalName: v.trim() })} placeholder="e.g. local_sensor_fusion" ariaLabel="Technical name" />
          </Field>
        )}
        <Field label="Component type">
          <Select
            ariaLabel="Component type"
            value={node.type}
            onChange={(v) => up({ type: v })}
            options={[...types.map((t) => ({ value: t.id, label: `${t.category} · ${t.label}` })), ...(types.some((t) => t.id === node.type) ? [] : [{ value: node.type, label: node.type }])]}
          />
        </Field>
        {def.canContainDiagram && (
          <div className="flex items-center gap-2 rounded-md border border-border bg-panel-2 px-2 py-1.5">
            <Layers size={14} className="text-muted" />
            <div className="flex-1 text-[12px]">{node.childDiagramId ? `Internal architecture · ${childCount} component${childCount === 1 ? '' : 's'}` : 'No internal architecture yet'}</div>
            <Button size="sm" onClick={() => openOrCreateInternalDiagram(nodeId)}>
              {node.childDiagramId ? (
                <>
                  <SquareArrowOutUpRight size={12} /> Open
                </>
              ) : (
                <>
                  <Plus size={12} /> Create
                </>
              )}
            </Button>
            {node.childDiagramId && (
              <IconButton
                label="Delete internal architecture"
                onClick={() => {
                  if (window.confirm(`Delete the internal architecture of “${node.name}” (${childCount} components)? The component itself is kept. Undo is available.`))
                    editor().commit((d) => deleteChildDiagram(d, nodeId));
                }}
              >
                <Trash2 size={13} />
              </IconButton>
            )}
          </div>
        )}
      </Section>

      {has('description') && (
        <Section title="Description">
          <Field label="Short description">
            <TextInput value={node.shortDescription} onCommit={(v) => up({ shortDescription: v })} placeholder="One-line purpose" ariaLabel="Short description" />
          </Field>
          <Field label="Detailed description (Markdown)">
            {previewDesc && node.description ? (
              <div className="group relative cursor-text rounded-md border border-border px-2 py-1.5 text-[12.5px]" onDoubleClick={() => setPreviewDesc(false)}>
                <Markdown text={node.description} />
                <IconButton label="Edit" className="absolute right-1 top-1 h-6 w-6 opacity-0 group-hover:opacity-100" onClick={() => setPreviewDesc(false)}>
                  <Pencil size={12} />
                </IconButton>
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                <TextArea value={node.description} onCommit={(v) => up({ description: v })} rows={5} placeholder="Markdown supported" ariaLabel="Detailed description" />
                {node.description && (
                  <button type="button" className="flex items-center gap-1 self-end text-[11px] text-muted hover:text-text" onClick={() => setPreviewDesc(true)}>
                    <Eye size={11} /> Preview
                  </button>
                )}
              </div>
            )}
          </Field>
          {has('engineering') && (
            <Field label="Responsibilities">
              <ListEditor values={node.responsibilities} onChange={(v) => up({ responsibilities: v })} placeholder="Add responsibility…" />
            </Field>
          )}
        </Section>
      )}

      {has('ports') && def.showsPorts && (
        <Section title="Interfaces / Ports" count={ports.length}>
          {ports.length === 0 && <div className="text-[12px] text-faint">No ports. Add inputs and outputs, then connect them on the canvas.</div>}
          {(['left', 'right'] as const).map((side) => {
            const group = ports.filter((p) => portSide(project, p) === side);
            if (!group.length) return null;
            return (
              <div key={side} className="flex flex-col gap-1">
                <div className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">{side === 'left' ? 'Left side' : 'Right side'} ({group.length})</div>
                {group.map((port, i) => renderPort(port, i, group))}
              </div>
            );
          })}
          <div className="flex gap-1">
            <Button size="sm" onClick={() => editor().commit((d) => addPort(d, nodeId, { name: `input_${ports.filter((p) => p.direction === 'in').length + 1}`, direction: 'in' }))}>
              <Plus size={12} /> Input
            </Button>
            <Button size="sm" onClick={() => editor().commit((d) => addPort(d, nodeId, { name: `output_${ports.filter((p) => p.direction !== 'in').length + 1}`, direction: 'out' }))}>
              <Plus size={12} /> Output
            </Button>
            {ports.length > 0 && (
              <Button size="sm" variant="ghost" title="Place each port on the side facing what it connects to" onClick={() => autoOrientPorts([nodeId])}>
                Auto-orient
              </Button>
            )}
          </div>
        </Section>
      )}

      {def.fields.length > 0 && (
        <Section title={`${def.label} properties`}>
          <FieldGroup defs={def.fields} values={node.fields} onChange={(k, v) => editor().commit((d) => setNodeField(d, nodeId, k, v))} />
        </Section>
      )}

      {has('engineering') && (
        <Section title="Engineering">
          <Field label="Implementation language">
            <TextInput value={node.language} onCommit={(v) => up({ language: v })} placeholder="C++, Python, Rust…" ariaLabel="Implementation language" />
          </Field>
          <Field label="Technologies">
            <ListEditor values={node.technologies} onChange={(v) => up({ technologies: v })} placeholder="e.g. robot_localization" />
          </Field>
          <Field label="Algorithms">
            <ListEditor values={node.algorithms} onChange={(v) => up({ algorithms: v })} placeholder="e.g. Extended Kalman Filter" />
          </Field>
          <Field label="Dependencies">
            <ListEditor values={node.dependencies} onChange={(v) => up({ dependencies: v })} placeholder="Library, package or service" />
          </Field>
        </Section>
      )}

      {has('parameters') && (
        <Section
          title="Configuration parameters"
          count={params.length}
          defaultOpen={params.length > 0}
          actions={
            <IconButton label="Add parameter" className="h-6 w-6" onClick={() => editor().commit((d) => addParameter(d, nodeId, { name: `param_${params.length + 1}` }))}>
              <Plus size={13} />
            </IconButton>
          }
        >
          {params.map((prm) => (
            <div key={prm.id} className="flex flex-col gap-1 rounded-md border border-border p-1.5">
              <div className="flex gap-1">
                <TextInput value={prm.name} mono onCommit={(v) => editor().commit((d) => updateParameter(d, prm.id, { name: v }))} ariaLabel="Parameter name" />
                <TextInput value={prm.dataType} className="w-24" onCommit={(v) => editor().commit((d) => updateParameter(d, prm.id, { dataType: v }))} placeholder="type" ariaLabel="Parameter type" />
                <IconButton label="Delete parameter" onClick={() => editor().commit((d) => deleteParameter(d, prm.id))}>
                  <Trash2 size={13} />
                </IconButton>
              </div>
              <div className="grid grid-cols-3 gap-1">
                <TextInput value={prm.defaultValue} onCommit={(v) => editor().commit((d) => updateParameter(d, prm.id, { defaultValue: v }))} placeholder="default" ariaLabel="Default value" />
                <TextInput value={prm.designValue} onCommit={(v) => editor().commit((d) => updateParameter(d, prm.id, { designValue: v }))} placeholder="design value" ariaLabel="Design value" />
                <TextInput value={prm.units} onCommit={(v) => editor().commit((d) => updateParameter(d, prm.id, { units: v }))} placeholder="units" ariaLabel="Units" />
              </div>
              <div className="flex gap-1">
                <TextInput value={prm.range} onCommit={(v) => editor().commit((d) => updateParameter(d, prm.id, { range: v }))} placeholder="allowed range" ariaLabel="Allowed range" />
              </div>
              <TextInput value={prm.description} onCommit={(v) => editor().commit((d) => updateParameter(d, prm.id, { description: v }))} placeholder="description" ariaLabel="Parameter description" />
              <div className="flex gap-3">
                <Checkbox checked={prm.tbd} onChange={(v) => editor().commit((d) => updateParameter(d, prm.id, { tbd: v }))} label="TBD" />
                <Checkbox checked={prm.mutable} onChange={(v) => editor().commit((d) => updateParameter(d, prm.id, { mutable: v }))} label="Runtime mutable" />
              </div>
              {profiles.length > 0 && (
                <div className="grid grid-cols-2 gap-1">
                  {profiles.map((pr) => (
                    <div key={pr.id} className="flex items-center gap-1">
                      <span className="w-16 truncate text-[10.5px] text-muted" title={`${pr.name} override`}>
                        {pr.name}
                      </span>
                      <TextInput
                        value={prm.profileValues[pr.id] ?? ''}
                        placeholder="—"
                        ariaLabel={`${pr.name} value`}
                        onCommit={(v) =>
                          editor().commit((d) => {
                            const pv = { ...d.parameters[prm.id].profileValues };
                            if (v.trim()) pv[pr.id] = v.trim();
                            else delete pv[pr.id];
                            updateParameter(d, prm.id, { profileValues: pv });
                          })
                        }
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </Section>
      )}

      {has('profiles') && profiles.length > 0 && (
        <Section title="Implementation profiles">
          <div className="text-[11.5px] text-muted">{node.profileIds.length ? 'Exists only in the selected profiles.' : 'Shared by all profiles (generic architecture).'}</div>
          {profiles.map((pr) => (
            <Checkbox
              key={pr.id}
              checked={node.profileIds.includes(pr.id)}
              label={`${pr.name} (${pr.kind})`}
              onChange={(v) => up({ profileIds: v ? [...node.profileIds, pr.id] : node.profileIds.filter((x) => x !== pr.id) })}
            />
          ))}
        </Section>
      )}

      {has('quality') && (
        <Section title="Status & quality">
          <div className="grid grid-cols-2 gap-2">
            <Field label="Implementation status">
              <Select ariaLabel="Implementation status" value={node.status} onChange={(v) => up({ status: v })} options={['', ...statuses].map((s) => ({ value: s, label: s || '—' }))} />
            </Field>
            <Field label="Phase">
              <Select ariaLabel="Phase" value={node.phase} onChange={(v) => up({ phase: v })} options={['', ...phases].map((s) => ({ value: s, label: s || '—' }))} />
            </Field>
          </div>
          <Field label="Validation status">
            <Select ariaLabel="Validation status" value={node.validationStatus} onChange={(v) => up({ validationStatus: v })} options={['', ...VALIDATION_STATUSES].map((s) => ({ value: s, label: s || '—' }))} />
          </Field>
          <Field label="Known limitations">
            <TextArea value={node.limitations} onCommit={(v) => up({ limitations: v })} rows={2} ariaLabel="Known limitations" />
          </Field>
          <Field label="Failure behavior">
            <TextArea value={node.failureBehavior} onCommit={(v) => up({ failureBehavior: v })} rows={2} ariaLabel="Failure behavior" />
          </Field>
        </Section>
      )}

      {has('metadata') && (
        <Section title="Metadata" defaultOpen={false}>
          <Field label="Tags">
            <ListEditor values={node.tags} onChange={(v) => up({ tags: v })} placeholder="e.g. safety, TBD, external" />
          </Field>
          <Field label="References">
            <ListEditor values={node.references} onChange={(v) => up({ references: v })} placeholder="URL, document, standard…" />
          </Field>
          <Field label="Custom metadata">
            <CustomMetadata value={node.custom} onChange={(v) => up({ custom: v })} />
          </Field>
          <Field label="Accent color">
            <div className="flex flex-wrap gap-1">
              {COLORS.map((c) => (
                <button
                  key={c || 'default'}
                  type="button"
                  title={c || 'Type default'}
                  className="h-5 w-5 rounded-full border-2"
                  style={{ background: c ? accentVar(c) : 'var(--panel-2)', borderColor: (node.style.color ?? '') === c ? 'var(--text)' : 'transparent' }}
                  onClick={() => up({ style: { ...node.style, color: c || undefined } })}
                />
              ))}
            </div>
          </Field>
          <div className="flex items-center justify-between text-[11px] text-faint">
            <span className="font-mono">{node.id}</span>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                const name = window.prompt('Template name', node.name);
                if (name && editor().commit((d) => saveNodeAsTemplate(d, nodeId, name))) editor().toast(`Template “${name}” saved.`, 'success');
              }}
            >
              Save as template
            </Button>
          </div>
        </Section>
      )}
    </div>
  );
}

function CustomMetadata({ value, onChange }: { value: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  const [k, setK] = useState('');
  const entries = Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
  return (
    <div className="flex flex-col gap-1">
      {entries.map(([key, v]) => (
        <div key={key} className="flex items-center gap-1">
          <span className="w-24 shrink-0 truncate font-mono text-[11px] text-muted" title={key}>
            {key}
          </span>
          <TextInput value={v} onCommit={(nv) => onChange({ ...value, [key]: nv })} ariaLabel={key} />
          <IconButton
            label="Remove"
            onClick={() => {
              const next = { ...value };
              delete next[key];
              onChange(next);
            }}
          >
            <Trash2 size={12} />
          </IconButton>
        </div>
      ))}
      <input
        className="h-7 rounded-md border border-dashed border-border bg-panel px-2 font-mono text-[12px] focus:border-accent focus:outline-none"
        placeholder="new key + Enter"
        value={k}
        onChange={(e) => setK(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter' && k.trim() && !(k.trim() in value)) {
            onChange({ ...value, [k.trim()]: '' });
            setK('');
          }
        }}
      />
    </div>
  );
}
