import { useCallback } from 'react';
import { EdgeLabelRenderer, Position, useReactFlow } from '@xyflow/react';
import type { EdgeRoute, Id } from '@/domain/models/types';
import { routePath } from '@/domain/graph/geometry';
import { setEdgeRoute } from '@/domain/operations/operations';
import { editor } from '@/state/store';

type Pt = { x: number; y: number };

export function anchorsFrom(sx: number, sy: number, sp: Position, tx: number, ty: number, tp: Position) {
  return {
    a: { x: sx, y: sy, side: sp === Position.Left ? ('left' as const) : ('right' as const) },
    b: { x: tx, y: ty, side: tp === Position.Left ? ('left' as const) : ('right' as const) },
  };
}

/** Path for an edge with an optional user route (shared by canvas edges). */
export function edgePath(sx: number, sy: number, sp: Position, tx: number, ty: number, tp: Position, route: EdgeRoute | null) {
  const { a, b } = anchorsFrom(sx, sy, sp, tx, ty, tp);
  return routePath(a, b, route ?? undefined);
}

const snap = (v: number) => Math.round(v / 10) * 10;

/**
 * Waypoint handles for a selected edge: drag a point to move it, drag a "+" segment handle to
 * insert a point, double-click a point to remove it. Each drag is one undo step.
 */
export function RouteHandles({ diagramId, edgeId, route, source, target }: { diagramId: Id; edgeId: Id; route: EdgeRoute | null; source: Pt; target: Pt }) {
  const rf = useReactFlow();
  const style = route?.style ?? 'bezier';
  const points = route?.points ?? [];

  const startDrag = useCallback(
    (e: React.PointerEvent, makePoints: (p: Pt) => Pt[]) => {
      e.stopPropagation();
      e.preventDefault();
      const s = editor();
      s.beginGesture();
      const move = (ev: PointerEvent) => {
        const p = rf.screenToFlowPosition({ x: ev.clientX, y: ev.clientY });
        s.transient((d) => setEdgeRoute(d, diagramId, edgeId, { style, points: makePoints({ x: snap(p.x), y: snap(p.y) }) }));
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        editor().endGesture();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    },
    [rf, diagramId, edgeId, style],
  );

  const chain = [source, ...points, target];
  return (
    <EdgeLabelRenderer>
      {points.map((pt, i) => (
        <div
          key={`p${i}`}
          className="nodrag nopan absolute h-[11px] w-[11px] cursor-move rounded-full border-2 border-accent bg-panel shadow"
          style={{ transform: `translate(-50%, -50%) translate(${pt.x}px, ${pt.y}px)`, pointerEvents: 'all', zIndex: 1001 }}
          title="Drag to move · double-click to remove"
          onPointerDown={(e) => startDrag(e, (p) => points.map((q, j) => (j === i ? p : q)))}
          onDoubleClick={(e) => {
            e.stopPropagation();
            editor().commit((d) => setEdgeRoute(d, diagramId, edgeId, { style, points: points.filter((_, j) => j !== i) }));
          }}
        />
      ))}
      {chain.slice(1).map((pt, i) => {
        const prev = chain[i];
        // 35% along the segment so the handle never hides under the centered interface label.
        const mid = { x: prev.x + (pt.x - prev.x) * 0.35, y: prev.y + (pt.y - prev.y) * 0.35 };
        return (
          <div
            key={`m${i}`}
            className="nodrag nopan absolute flex h-[13px] w-[13px] cursor-copy items-center justify-center rounded-full border border-accent/60 bg-panel text-[10px] leading-none text-accent opacity-70 hover:opacity-100"
            style={{ transform: `translate(-50%, -50%) translate(${mid.x}px, ${mid.y}px)`, pointerEvents: 'all', zIndex: 1001 }}
            title="Drag to add a bend point"
            onPointerDown={(e) => startDrag(e, (p) => [...points.slice(0, i), p, ...points.slice(i)])}
          >
            +
          </div>
        );
      })}
    </EdgeLabelRenderer>
  );
}
