import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { getInterfaceKind, listInterfaceKinds } from '@/domain/registry/registry';
import { createInterface } from '@/domain/operations/operations';
import { accentVar } from '@/components/Icon';
import { cx, Select } from '@/components/ui';
import { editor, useEditor } from '@/state/store';
import { defaultInterfaceKind } from '@/state/commands';

/** Registry of every canonical interface in the project, grouped by kind. */
export function InterfaceRegistry() {
  const project = useEditor((s) => s.project)!;
  const selected = useEditor((s) => s.selection.interfaceId);
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');

  const stats = useMemo(() => {
    const delegating = new Set(Object.values(project.boundaryBindings).map((b) => b.boundaryPortId));
    const m = new Map<string, { prod: number; cons: number }>();
    for (const p of Object.values(project.ports)) {
      if (!p.interfaceId || delegating.has(p.id)) continue;
      const s = m.get(p.interfaceId) ?? { prod: 0, cons: 0 };
      if (p.direction !== 'in') s.prod++;
      if (p.direction !== 'out') s.cons++;
      m.set(p.interfaceId, s);
    }
    return m;
  }, [project.ports, project.boundaryBindings]);

  const list = Object.values(project.interfaces)
    .filter((i) => (!kind || i.kind === kind) && (!q || `${i.name} ${i.dataType}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => a.name.localeCompare(b.name));
  const kinds = [...new Set(list.map((i) => i.kind))].sort((a, b) => getInterfaceKind(a).label.localeCompare(getInterfaceKind(b).label));

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-col gap-1 px-2 pb-1.5 pt-2">
        <div className="flex gap-1">
          <input
            className="h-7 min-w-0 flex-1 rounded-md border border-border bg-panel-2 px-2 text-[12px] placeholder:text-faint focus:border-accent focus:bg-panel focus:outline-none"
            placeholder="Search name or type…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
          <button
            type="button"
            title="New interface"
            className="flex h-7 w-7 items-center justify-center rounded-md border border-border text-muted hover:bg-hover hover:text-text"
            onClick={() => {
              const name = window.prompt('Interface name (e.g. /odometry/local)');
              if (!name) return;
              const id = editor().commit((d) => createInterface(d, { name, kind: defaultInterfaceKind(d) }));
              if (id) editor().navigateToInterface(id);
            }}
          >
            <Plus size={13} />
          </button>
        </div>
        <Select
          ariaLabel="Filter by kind"
          value={kind}
          onChange={setKind}
          options={[{ value: '', label: `All kinds (${Object.keys(project.interfaces).length})` }, ...listInterfaceKinds().map((k) => ({ value: k.id, label: k.label }))]}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
        {kinds.map((k) => {
          const def = getInterfaceKind(k);
          return (
            <div key={k} className="mb-2">
              <div className="flex items-center gap-1.5 px-1.5 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">
                <span className="h-2 w-2 rounded-full" style={{ background: accentVar(def.edge.accent) }} />
                {def.label}
              </div>
              {list
                .filter((i) => i.kind === k)
                .map((i) => {
                  const s = stats.get(i.id) ?? { prod: 0, cons: 0 };
                  const missing = (s.prod === 0 || s.cons === 0) && !i.tags.some((t) => ['tbd', 'external'].includes(t.toLowerCase()));
                  return (
                    <button
                      key={i.id}
                      type="button"
                      onClick={() => editor().navigateToInterface(i.id)}
                      className={cx('flex w-full flex-col rounded px-1.5 py-1 text-left', selected === i.id ? 'bg-accent-soft' : 'hover:bg-hover')}
                      title={`${def.producerLabel}s: ${s.prod} · ${def.consumerLabel}s: ${s.cons}`}
                    >
                      <span className={cx('truncate font-mono text-[11.5px]', selected === i.id && 'text-accent')}>{i.name}</span>
                      <span className="flex items-center gap-1 text-[10.5px] text-faint">
                        <span className="truncate">{i.dataType || '—'}</span>
                        <span className={cx('ml-auto shrink-0', missing && 'text-warn')}>
                          {s.prod}→{s.cons}
                        </span>
                      </span>
                    </button>
                  );
                })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
