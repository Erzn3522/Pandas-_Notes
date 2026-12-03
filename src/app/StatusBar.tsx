import { CheckCircle2, CircleDashed, Loader2, TriangleAlert } from 'lucide-react';
import { getDiagramDepth } from '@/domain/hierarchy/hierarchy';
import { useEditor } from '@/state/store';
import { projectIndex } from '@/domain/graph/projectIndex';

export function StatusBar() {
  const project = useEditor((s) => s.project)!;
  const diagramId = useEditor((s) => s.currentDiagramId)!;
  const sel = useEditor((s) => s.selection);
  const saveStatus = useEditor((s) => s.saveStatus);
  const lastSavedAt = useEditor((s) => s.lastSavedAt);
  const profile = useEditor((s) => s.activeProfileId);
  const ix = projectIndex(project);
  const nodesHere = ix ? (ix.nodesByDiagram.get(diagramId)?.length ?? 0) : Object.values(project.nodes).filter((n) => n.diagramId === diagramId).length;
  const connsHere = ix ? (ix.connectionsByDiagram.get(diagramId)?.length ?? 0) : Object.values(project.connections).filter((c) => c.diagramId === diagramId).length;
  const selCount = sel.nodeIds.length + sel.edgeIds.length + sel.bindingIds.length + (sel.boundaryPortId ? 1 : 0);
  return (
    <footer className="flex h-6 shrink-0 items-center gap-4 border-t border-border bg-panel px-3 text-[11px] text-muted">
      <span>Level {getDiagramDepth(project, diagramId) + 1}</span>
      <span>
        {nodesHere} components · {connsHere} connections at this level
      </span>
      <span>
        {Object.keys(project.nodes).length} components · {Object.keys(project.interfaces).length} interfaces · {Object.keys(project.diagrams).length} diagrams total
      </span>
      {selCount > 0 && <span className="text-text">{selCount} selected</span>}
      {profile && <span className="text-accent">Profile: {project.profiles[profile]?.name}</span>}
      <span className="flex-1" />
      <SaveIndicator status={saveStatus} at={lastSavedAt} />
    </footer>
  );
}

function SaveIndicator({ status, at }: { status: string; at: string | null }) {
  if (status === 'saving')
    return (
      <span className="flex items-center gap-1">
        <Loader2 size={11} className="animate-spin" /> Saving…
      </span>
    );
  if (status === 'unsaved')
    return (
      <span className="flex items-center gap-1">
        <CircleDashed size={11} /> Unsaved changes
      </span>
    );
  if (status === 'error')
    return (
      <span className="flex items-center gap-1 text-danger">
        <TriangleAlert size={11} /> Save failed
      </span>
    );
  return (
    <span className="flex items-center gap-1" title={at ? `Last saved ${at}` : undefined}>
      <CheckCircle2 size={11} className="text-ok" /> Saved locally
    </span>
  );
}
