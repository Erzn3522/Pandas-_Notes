import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Home, Layers } from 'lucide-react';
import type { Id } from '@/domain/models/types';
import { buildTree, getDiagramPath, type TreeItem } from '@/domain/hierarchy/hierarchy';
import { getNodeType } from '@/domain/registry/registry';
import { isNodeActiveInProfile } from '@/domain/profiles/profiles';
import { accentVar, TypeIcon } from '@/components/Icon';
import { cx } from '@/components/ui';
import { editor, useEditor } from '@/state/store';
import { nodesInReadingOrder } from '@/exporters/common';

/** Hierarchy navigator. Click selects a component at its level; double-click opens its internals. */
export function ArchitectureTree() {
  const project = useEditor((s) => s.project)!;
  const currentDiagramId = useEditor((s) => s.currentDiagramId);
  const selected = useEditor((s) => s.selection.nodeIds);
  const profile = useEditor((s) => s.activeProfileId);
  const [expanded, setExpanded] = useState<Set<Id>>(() => new Set());
  const [filter, setFilter] = useState('');

  // Keep the path to the current diagram expanded.
  useEffect(() => {
    if (!currentDiagramId) return;
    const path = getDiagramPath(project, currentDiagramId);
    setExpanded((prev) => {
      const next = new Set(prev);
      path.forEach((e) => e.node && next.add(e.node.id));
      return next;
    });
  }, [currentDiagramId, project]);

  const tree = useMemo(() => {
    const order = (items: TreeItem[], diagramId: Id): TreeItem[] => {
      const idx = new Map(nodesInReadingOrder(project, diagramId).map((n, i) => [n.id, i]));
      return [...items]
        .filter((t) => getNodeType(t.node.type).shape !== 'group')
        .sort((a, b) => (idx.get(a.node.id) ?? 0) - (idx.get(b.node.id) ?? 0))
        .map((t) => ({ ...t, children: t.node.childDiagramId ? order(t.children, t.node.childDiagramId) : [] }));
    };
    return order(buildTree(project), project.rootDiagramId);
  }, [project]);

  const q = filter.trim().toLowerCase();
  const matches = (t: TreeItem): boolean =>
    !q || t.node.name.toLowerCase().includes(q) || t.node.technicalName.toLowerCase().includes(q) || t.children.some(matches);

  const toggle = (id: Id) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const renderItem = (t: TreeItem) => {
    if (!matches(t)) return null;
    const n = t.node;
    const def = getNodeType(n.type);
    const hasKids = t.children.length > 0;
    const open = expanded.has(n.id) || (!!q && hasKids);
    const isSel = selected.includes(n.id);
    const isCurrent = n.childDiagramId === currentDiagramId;
    const inactive = profile && !isNodeActiveInProfile(project, n.id, profile);
    return (
      <li key={n.id} role="treeitem" aria-expanded={hasKids ? open : undefined} aria-selected={isSel}>
        <div
          className={cx(
            'group flex h-[26px] cursor-pointer items-center gap-1 rounded pr-1.5 text-[12.5px]',
            isSel ? 'bg-accent-soft text-accent' : isCurrent ? 'bg-panel-2 font-medium' : 'hover:bg-hover',
            inactive && 'opacity-40',
          )}
          style={{ paddingLeft: 4 + t.depth * 14 }}
          onClick={() => editor().navigateToNode(n.id)}
          onDoubleClick={() => n.childDiagramId && editor().navigateToNode(n.id, { open: true })}
          title={`${n.name}${n.childDiagramId ? ' — double-click to open internal architecture' : ''}`}
        >
          <button
            type="button"
            className={cx('flex h-4 w-4 shrink-0 items-center justify-center rounded text-faint hover:text-text', !hasKids && 'invisible')}
            onClick={(e) => {
              e.stopPropagation();
              toggle(n.id);
            }}
            aria-label={open ? 'Collapse' : 'Expand'}
          >
            {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>
          <TypeIcon name={n.style.icon ?? def.icon} size={13} className="shrink-0" style={{ color: accentVar(n.style.color ?? def.accent) }} />
          <span className="min-w-0 flex-1 truncate">{n.name}</span>
          {n.childDiagramId && (
            <button
              type="button"
              className="hidden shrink-0 text-faint hover:text-accent group-hover:block"
              title="Open internal architecture"
              onClick={(e) => {
                e.stopPropagation();
                editor().navigateToNode(n.id, { open: true });
              }}
            >
              <Layers size={12} />
            </button>
          )}
        </div>
        {hasKids && open && <ul role="group">{t.children.map(renderItem)}</ul>}
      </li>
    );
  };

  return (
    <div className="flex h-full flex-col">
      <div className="px-2 pb-1.5 pt-2">
        <input
          className="h-7 w-full rounded-md border border-border bg-panel-2 px-2 text-[12px] placeholder:text-faint focus:border-accent focus:bg-panel focus:outline-none"
          placeholder="Filter hierarchy…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
        <div
          className={cx('flex h-[26px] cursor-pointer items-center gap-1.5 rounded px-1.5 text-[12.5px] font-semibold', currentDiagramId === project.rootDiagramId ? 'bg-panel-2' : 'hover:bg-hover')}
          onClick={() => editor().openDiagram(project.rootDiagramId)}
        >
          <Home size={13} className="text-muted" />
          <span className="truncate">{project.metadata.name}</span>
        </div>
        <ul role="tree" aria-label="Architecture hierarchy">
          {tree.map(renderItem)}
        </ul>
      </div>
    </div>
  );
}
