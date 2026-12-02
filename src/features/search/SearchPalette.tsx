import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { ArchitectureProject, Id } from '@/domain/models/types';
import { getNodeType, getInterfaceKind } from '@/domain/registry/registry';
import { formatDiagramPath } from '@/domain/hierarchy/hierarchy';
import { accentVar, TypeIcon } from '@/components/Icon';
import { cx } from '@/components/ui';
import { editor, useEditor } from '@/state/store';

/**
 * Global project search (Ctrl/⌘+K). Matches component names, technical names, packages,
 * technologies, algorithms, descriptions, tags, interface names, message types and frames.
 * Selecting a result navigates to the right architecture level and focuses the item.
 */

interface Result {
  key: string;
  kind: 'node' | 'interface' | 'frame' | 'parameter';
  title: string;
  subtitle: string;
  match: string;
  score: number;
  go: () => void;
  icon: React.ReactNode;
}

function buildIndex(p: ArchitectureProject) {
  const items: Array<{ key: string; kind: Result['kind']; title: string; subtitle: string; fields: Array<[string, string]>; go: () => void; icon: React.ReactNode }> = [];
  for (const n of Object.values(p.nodes)) {
    const def = getNodeType(n.type);
    const fieldText = Object.entries(n.fields).map(([k, v]) => [k, Array.isArray(v) ? v.join(' ') : String(v ?? '')] as [string, string]);
    items.push({
      key: n.id,
      kind: 'node',
      title: n.name,
      subtitle: formatDiagramPath(p, n.diagramId),
      fields: [
        ['name', n.name],
        ['technical name', n.technicalName],
        ['technology', n.technologies.join(' ')],
        ['algorithm', n.algorithms.join(' ')],
        ['tag', n.tags.join(' ')],
        ['description', `${n.shortDescription} ${n.description}`],
        ...fieldText,
      ],
      go: () => editor().navigateToNode(n.id),
      icon: <TypeIcon name={n.style.icon ?? def.icon} size={14} style={{ color: accentVar(n.style.color ?? def.accent) }} />,
    });
  }
  for (const i of Object.values(p.interfaces)) {
    const k = getInterfaceKind(i.kind);
    items.push({
      key: i.id,
      kind: 'interface',
      title: i.name,
      subtitle: `${k.label}${i.dataType ? ` · ${i.dataType}` : ''}`,
      fields: [
        ['name', i.name],
        ['type', i.dataType],
        ['description', i.description],
        ['frame', String(i.fields.frame ?? '')],
        ['tag', i.tags.join(' ')],
      ],
      go: () => editor().navigateToInterface(i.id),
      icon: <span className="block h-2.5 w-2.5 rounded-full" style={{ background: accentVar(k.edge.accent) }} />,
    });
  }
  const frames = new Map<string, Id | null>();
  for (const tf of Object.values(p.tfRelations)) {
    frames.set(tf.childFrame, tf.publisherNodeId);
    if (!frames.has(tf.parentFrame)) frames.set(tf.parentFrame, null);
  }
  for (const [f] of frames)
    items.push({
      key: `frame:${f}`,
      kind: 'frame',
      title: f,
      subtitle: 'Coordinate frame (TF)',
      fields: [['frame', f]],
      go: () => editor().setDialog('tf'),
      icon: <span className="font-mono text-[10px] text-muted">TF</span>,
    });
  for (const prm of Object.values(p.parameters))
    items.push({
      key: prm.id,
      kind: 'parameter',
      title: prm.name,
      subtitle: `Parameter of ${p.nodes[prm.ownerNodeId]?.name ?? '?'}`,
      fields: [
        ['name', prm.name],
        ['description', prm.description],
      ],
      go: () => editor().navigateToNode(prm.ownerNodeId),
      icon: <span className="font-mono text-[10px] text-muted">P</span>,
    });
  return items;
}

export function SearchPalette() {
  const open = useEditor((s) => s.dialog === 'search');
  const project = useEditor((s) => s.project);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const index = useMemo(() => (open && project ? buildIndex(project) : []), [open, project]);
  useEffect(() => {
    if (open) {
      setQ('');
      setActive(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const results: Result[] = useMemo(() => {
    const query = q.trim().toLowerCase();
    if (!query) return [];
    const terms = query.split(/\s+/);
    const out: Result[] = [];
    for (const item of index) {
      let score = 0;
      let match = '';
      for (const t of terms) {
        let best = 0;
        for (const [label, text] of item.fields) {
          const lt = text.toLowerCase();
          const i = lt.indexOf(t);
          if (i < 0) continue;
          const s = (label === 'name' ? 10 : label === 'technical name' ? 8 : 4) + (i === 0 ? 3 : 0) + (lt === t ? 5 : 0);
          if (s > best) {
            best = s;
            if (label !== 'name') match = `${label}: ${text.length > 60 ? text.slice(Math.max(0, i - 20), i + 40) : text}`;
          }
        }
        if (!best) {
          score = 0;
          break;
        }
        score += best;
      }
      if (score) out.push({ ...item, score, match });
    }
    return out.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, 60);
  }, [q, index]);

  if (!open) return null;
  const choose = (r: Result) => {
    editor().setDialog(null);
    r.go();
  };
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/25 pt-[12vh]" onMouseDown={(e) => e.target === e.currentTarget && editor().setDialog(null)}>
      <div className="w-[620px] max-w-[92vw] overflow-hidden rounded-lg border border-border bg-panel shadow-2xl" role="dialog" aria-label="Search">
        <div className="flex items-center gap-2 border-b border-border px-3">
          <Search size={15} className="text-muted" />
          <input
            ref={inputRef}
            className="h-11 flex-1 bg-transparent text-[14px] outline-none placeholder:text-faint"
            placeholder="Search components, topics, services, message types, frames, technologies…"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') editor().setDialog(null);
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, results.length - 1));
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              }
              if (e.key === 'Enter' && results[active]) choose(results[active]);
            }}
          />
        </div>
        <ul className="max-h-[50vh] overflow-y-auto py-1" role="listbox">
          {q && results.length === 0 && <li className="px-4 py-6 text-center text-[12.5px] text-faint">No matches</li>}
          {results.map((r, i) => (
            <li key={r.key} role="option" aria-selected={i === active}>
              <button
                type="button"
                className={cx('flex w-full items-center gap-2.5 px-3 py-1.5 text-left', i === active ? 'bg-accent-soft' : 'hover:bg-hover')}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(r)}
              >
                <span className="flex w-4 shrink-0 justify-center">{r.icon}</span>
                <span className="min-w-0 flex-1">
                  <span className={cx('block truncate text-[12.5px] font-medium', r.kind === 'interface' && 'font-mono')}>{r.title}</span>
                  <span className="block truncate text-[11px] text-muted">
                    {r.subtitle}
                    {r.match && <span className="text-faint"> — {r.match}</span>}
                  </span>
                </span>
                <span className="shrink-0 text-[10.5px] uppercase tracking-wide text-faint">{r.kind}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
