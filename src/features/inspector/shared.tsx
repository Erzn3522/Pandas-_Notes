import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import type { FieldValue, Id } from '@/domain/models/types';
import type { FieldDef } from '@/domain/registry/registry';
import { getInterfaceKind, listInterfaceKinds } from '@/domain/registry/registry';
import { createInterface } from '@/domain/operations/operations';
import { Checkbox, cx, Field, ListEditor, Select, TextArea, TextInput } from '@/components/ui';
import { editor, useEditor } from '@/state/store';
import { defaultInterfaceKind } from '@/state/commands';

/** Renders an input for a registry-declared field. */
export function FieldEditor({ def, value, onChange }: { def: FieldDef; value: FieldValue | undefined; onChange: (v: FieldValue) => void }) {
  const str = value === undefined || value === null ? '' : String(value);
  let control: React.ReactNode;
  switch (def.kind) {
    case 'textarea':
      control = <TextArea value={str} onCommit={onChange} rows={2} placeholder={def.placeholder} ariaLabel={def.label} />;
      break;
    case 'number':
      control = (
        <TextInput
          value={str}
          ariaLabel={def.label}
          placeholder={def.placeholder}
          onCommit={(v) => {
            const n = Number(v);
            onChange(v.trim() === '' ? null : Number.isFinite(n) ? n : v);
          }}
        />
      );
      break;
    case 'boolean':
      control = <Checkbox checked={value === true} onChange={onChange} label={def.label} />;
      break;
    case 'select':
      control = <Select ariaLabel={def.label} value={str} onChange={(v) => onChange(v || null)} options={[{ value: '', label: '—' }, ...(def.options ?? []).map((o) => ({ value: o, label: o }))]} />;
      break;
    case 'list':
      control = <ListEditor values={Array.isArray(value) ? value : str ? [str] : []} onChange={onChange} placeholder={def.placeholder} mono />;
      break;
    default:
      control = <TextInput value={str} onCommit={(v) => onChange(v || null)} placeholder={def.placeholder} ariaLabel={def.label} />;
  }
  if (def.kind === 'boolean') return <div title={def.help}>{control}</div>;
  return (
    <Field label={def.label} hint={def.help}>
      {control}
    </Field>
  );
}

/** Grouped registry fields. */
export function FieldGroup({ defs, values, onChange }: { defs: FieldDef[]; values: Record<string, FieldValue>; onChange: (key: string, v: FieldValue) => void }) {
  const groups = useMemo(() => {
    const m = new Map<string, FieldDef[]>();
    for (const d of defs) m.set(d.group ?? '', [...(m.get(d.group ?? '') ?? []), d]);
    return [...m.entries()];
  }, [defs]);
  return (
    <>
      {groups.map(([group, fs]) => (
        <div key={group || '_'} className="flex flex-col gap-2">
          {group && <div className="mt-1 text-[10.5px] font-semibold uppercase tracking-wide text-faint">{group}</div>}
          {fs.map((f) => (
            <FieldEditor key={f.key} def={f} value={values[f.key]} onChange={(v) => onChange(f.key, v)} />
          ))}
        </div>
      ))}
    </>
  );
}

/**
 * Pick a canonical interface for a port, or create a new one. Creation reuses an existing
 * interface with the same name instead of making a contradictory duplicate.
 */
export function InterfacePicker({ value, onChange, compact }: { value: Id | null; onChange: (id: Id | null) => void; compact?: boolean }) {
  const project = useEditor((s) => s.project)!;
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState(defaultInterfaceKind(project));
  const options = useMemo(
    () =>
      Object.values(project.interfaces)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((i) => ({ value: i.id, label: `${i.name}  ·  ${getInterfaceKind(i.kind).label}` })),
    [project.interfaces],
  );
  if (creating)
    return (
      <div className="flex flex-col gap-1 rounded-md border border-border bg-panel-2 p-1.5">
        <input
          autoFocus
          className="h-7 w-full rounded border border-border bg-panel px-2 font-mono text-[12px] focus:border-accent focus:outline-none"
          placeholder="/topic/name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') setCreating(false);
          }}
        />
        <div className="flex gap-1">
          <Select
            ariaLabel="Interface kind"
            value={kind}
            onChange={setKind}
            options={listInterfaceKinds(project.metadata.templatePacks).map((k) => ({ value: k.id, label: k.label }))}
          />
          <button
            type="button"
            className="h-7 rounded-md bg-accent px-2 text-[12px] font-medium text-accent-text disabled:opacity-40"
            disabled={!name.trim()}
            onClick={() => {
              const existing = Object.values(project.interfaces).find((i) => i.name === name.trim());
              const id = existing ? existing.id : editor().commit((d) => createInterface(d, { name: name.trim(), kind }));
              if (existing) editor().toast(`Reusing the existing interface “${existing.name}”.`);
              if (id) onChange(id);
              setCreating(false);
              setName('');
            }}
          >
            Create
          </button>
        </div>
      </div>
    );
  return (
    <div className="flex min-w-0 flex-1 gap-1">
      <Select
        ariaLabel="Interface"
        className={cx('min-w-0 flex-1 font-mono text-[11.5px]', compact && 'h-6')}
        value={(value ?? '') as string}
        onChange={(v) => onChange(v || null)}
        options={[{ value: '', label: '— no interface —' }, ...options]}
      />
      <button type="button" title="New interface" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border text-muted hover:bg-hover hover:text-text" onClick={() => setCreating(true)}>
        <Plus size={13} />
      </button>
    </div>
  );
}

export function NavLink({ onClick, children, title }: { onClick: () => void; children: React.ReactNode; title?: string }) {
  return (
    <button type="button" title={title} className="max-w-full truncate text-left text-accent hover:underline" onClick={onClick}>
      {children}
    </button>
  );
}

export function InspectorHeader({ icon, title, subtitle, actions }: { icon?: React.ReactNode; title: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 border-b border-border px-3 py-2.5">
      {icon && <div className="mt-0.5">{icon}</div>}
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-semibold">{title}</div>
        {subtitle && <div className="truncate text-[11px] text-muted">{subtitle}</div>}
      </div>
      {actions}
    </div>
  );
}
