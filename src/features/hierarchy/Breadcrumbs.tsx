import { ArrowLeft, ArrowRight, ArrowUp, ChevronRight, Home } from 'lucide-react';
import { getDiagramPath } from '@/domain/hierarchy/hierarchy';
import { IconButton } from '@/components/ui';
import { editor, useEditor } from '@/state/store';

export function Breadcrumbs() {
  const project = useEditor((s) => s.project)!;
  const diagramId = useEditor((s) => s.currentDiagramId)!;
  const canBack = useEditor((s) => s.navBack.length > 0);
  const canFwd = useEditor((s) => s.navForward.length > 0);
  const path = getDiagramPath(project, diagramId);
  return (
    <nav aria-label="Architecture path" className="flex h-9 shrink-0 items-center gap-1 border-b border-border bg-panel px-2">
      <IconButton label="Back" shortcut="Alt+←" disabled={!canBack} onClick={() => editor().goBack()}>
        <ArrowLeft size={14} />
      </IconButton>
      <IconButton label="Forward" shortcut="Alt+→" disabled={!canFwd} onClick={() => editor().goForward()}>
        <ArrowRight size={14} />
      </IconButton>
      <IconButton label="Up one level" shortcut="Alt+↑" disabled={path.length < 2} onClick={() => editor().goUp()}>
        <ArrowUp size={14} />
      </IconButton>
      <div className="mx-1 h-4 w-px bg-border" />
      <ol className="flex min-w-0 items-center gap-0.5 overflow-x-auto text-[12.5px]">
        {path.map((e, i) => {
          const last = i === path.length - 1;
          return (
            <li key={e.diagramId} className="flex shrink-0 items-center gap-0.5">
              {i > 0 && <ChevronRight size={13} className="text-faint" />}
              <button
                type="button"
                aria-current={last ? 'page' : undefined}
                className={last ? 'flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold text-text' : 'flex items-center gap-1 rounded px-1.5 py-0.5 text-muted hover:bg-hover hover:text-text'}
                onClick={() => !last && editor().openDiagram(e.diagramId)}
              >
                {i === 0 && <Home size={12} />}
                {e.node ? e.node.name : project.metadata.name}
              </button>
            </li>
          );
        })}
      </ol>
      <div className="ml-auto shrink-0 pl-2 text-[11px] text-faint">Level {path.length}</div>
    </nav>
  );
}
