import { useMemo, useState } from 'react';
import { Bookmark } from 'lucide-react';
import { getNodeType, listNodeTypes } from '@/domain/registry/registry';
import { instantiateTemplate } from '@/domain/operations/operations';
import { accentVar, TypeIcon } from '@/components/Icon';
import { editor, EMPTY_SELECTION, useEditor } from '@/state/store';
import { addNodeAt } from '@/state/commands';
import { DND_MIME, DND_TEMPLATE_MIME } from '../canvas/Canvas';

/** Placement for click-to-add: right of existing content in the current diagram. */
function nextFreePosition(): { x: number; y: number } {
  const s = editor();
  const dia = s.project?.diagrams[s.currentDiagramId ?? ''];
  const ls = dia ? Object.values(dia.layout) : [];
  if (!ls.length) return { x: 0, y: 0 };
  const maxX = Math.max(...ls.map((l) => l.x + l.width));
  const minY = Math.min(...ls.map((l) => l.y));
  return { x: maxX + 80, y: minY };
}

export function ComponentLibrary() {
  const project = useEditor((s) => s.project)!;
  const [q, setQ] = useState('');
  const types = useMemo(() => listNodeTypes(project.metadata.templatePacks), [project.metadata.templatePacks]);
  const filtered = types.filter((t) => !q || `${t.label} ${t.description} ${t.category}`.toLowerCase().includes(q.toLowerCase()));
  const cats = [...new Set(filtered.map((t) => t.category))];
  const templates = Object.values(project.templates).filter((t) => !q || t.name.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="flex h-full flex-col">
      <div className="px-2 pb-1.5 pt-2">
        <input
          className="h-7 w-full rounded-md border border-border bg-panel-2 px-2 text-[12px] placeholder:text-faint focus:border-accent focus:bg-panel focus:outline-none"
          placeholder="Search components…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <div className="mb-2 text-[11px] text-faint">Drag onto the canvas, or click to add.</div>
        {cats.map((cat) => (
          <div key={cat} className="mb-2.5">
            <div className="mb-1 px-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">{cat}</div>
            <div className="grid grid-cols-2 gap-1">
              {filtered
                .filter((t) => t.category === cat)
                .map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData(DND_MIME, t.id);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    onClick={() => {
                      const id = addNodeAt(t.id, nextFreePosition());
                      if (id) editor().requestFocus([id]);
                    }}
                    title={t.description}
                    className="flex h-[30px] cursor-grab items-center gap-1.5 rounded-md border border-border bg-panel px-1.5 text-left text-[11.5px] hover:border-border-strong hover:bg-hover active:cursor-grabbing"
                  >
                    <TypeIcon name={t.icon} size={13} className="shrink-0" style={{ color: accentVar(t.accent) }} />
                    <span className="truncate">{t.label}</span>
                  </button>
                ))}
            </div>
          </div>
        ))}
        <div className="mb-1 mt-3 flex items-center gap-1 px-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">
          <Bookmark size={11} /> Project templates
        </div>
        {templates.length === 0 && <div className="px-1 text-[11.5px] text-faint">Right-click a component → “Save as reusable template”.</div>}
        <div className="flex flex-col gap-1">
          {templates.map((t) => {
            const def = getNodeType(t.nodeType);
            return (
              <button
                key={t.id}
                type="button"
                draggable
                onDragStart={(e) => e.dataTransfer.setData(DND_TEMPLATE_MIME, t.id)}
                onClick={() => {
                  const s = editor();
                  const dia = s.currentDiagramId;
                  if (!dia) return;
                  const id = s.commit((d) => instantiateTemplate(d, t.id, dia, nextFreePosition()));
                  if (id) {
                    s.setSelection({ ...EMPTY_SELECTION, nodeIds: [id] });
                    s.requestFocus([id]);
                  }
                }}
                className="flex h-[30px] items-center gap-1.5 rounded-md border border-border bg-panel px-1.5 text-left text-[11.5px] hover:bg-hover"
                title={t.description || def.label}
              >
                <TypeIcon name={def.icon} size={13} style={{ color: accentVar(def.accent) }} />
                <span className="flex-1 truncate">{t.name}</span>
                <span className="text-[10px] text-faint">{t.ports.length} ports</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
