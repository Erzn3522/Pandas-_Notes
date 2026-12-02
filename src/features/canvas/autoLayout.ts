import { setBoundaryPosition, setEdgeRoute, setNodeLayout } from '@/domain/operations/operations';
import { editor } from '@/state/store';

/** Run ELK on the current diagram and apply it as one undoable edit. */
export async function runAutoLayout(direction: 'RIGHT' | 'DOWN' = 'RIGHT'): Promise<void> {
  const s = editor();
  const p = s.project;
  const diagramId = s.currentDiagramId;
  if (!p || !diagramId) return;
  try {
    // ELK is large; load it only when auto-layout is actually used.
    const { elkLayoutDiagram } = await import('./elkLayout');
    const res = await elkLayoutDiagram(p, diagramId, direction);
    // The project may have changed while ELK was running; apply to the latest state.
    editor().commit((d) => {
      for (const [id, pos] of Object.entries(res.nodes)) setNodeLayout(d, diagramId, id, pos);
      for (const [portId, pos] of Object.entries(res.boundary)) if (d.diagrams[diagramId]?.boundaryLayout[portId]) setBoundaryPosition(d, diagramId, portId, pos);
      // Bend points refer to old positions; keep each route's style but drop its points.
      for (const [edgeId, route] of Object.entries(d.diagrams[diagramId]?.edgeRoutes ?? {})) setEdgeRoute(d, diagramId, edgeId, { style: route.style, points: [] });
    });
    editor().requestFit();
  } catch (e) {
    editor().toast(`Auto layout failed: ${(e as Error).message}`, 'error');
  }
}
