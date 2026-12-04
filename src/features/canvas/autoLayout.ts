import { editor } from '@/state/store';

/**
 * Run ELK on the current diagram and apply positions, orthogonal routes and port placement
 * (per the "Port placement" preference) as one undoable edit. Respects the "bundle parallel
 * connections" view so the stored routes match what is drawn.
 */
export async function runAutoLayout(options: { direction?: 'RIGHT' | 'DOWN' } = {}): Promise<void> {
  const s = editor();
  const p = s.project;
  const diagramId = s.currentDiagramId;
  if (!p || !diagramId) return;
  try {
    // ELK is large; load it only when auto-layout is actually used.
    const { elkLayoutDiagram, applyElkResult } = await import('./elkLayout');
    const res = await elkLayoutDiagram(p, diagramId, { ...options, bundle: s.prefs.bundleEdges, portPlacement: s.prefs.portPlacement });
    editor().commit((d) => applyElkResult(d, diagramId, res));
    editor().requestFit();
  } catch (e) {
    editor().toast(`Auto layout failed: ${(e as Error).message}`, 'error');
  }
}

export const PORT_PLACEMENT_LABELS = {
  keep: 'Keep current port sides and order',
  standard: 'Inputs left, outputs right',
  free: 'Free (fewest crossings)',
} as const;
