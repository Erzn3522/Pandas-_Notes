import { useCallback, useMemo } from 'react';
import { EdgeLabelRenderer, Position, useReactFlow } from '@xyflow/react';
import type { EdgeRoute, Id } from '@/domain/models/types';
import { bendInsertionIndex, pointOnDrawnSegment, routePath } from '@/domain/graph/geometry';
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
const lastPress = { key: '', t: 0 };

/** Drag helper: updates the route while the pointer moves; the whole drag is one undo step. */
function useRouteDrag(diagramId: Id, edgeId: Id, route: EdgeRoute | null) {
  const rf = useReactFlow();
  const style = route?.style ?? 'bezier';
  return useCallback(
    (e: { clientX: number; clientY: number; stopPropagation(): void; preventDefault(): void }, makePoints: (p: Pt) => Pt[]) => {
      e.stopPropagation();
      e.preventDefault();
      const s = editor();
      s.beginGesture();
      const apply = (clientX: number, clientY: number) => {
        const p = rf.screenToFlowPosition({ x: clientX, y: clientY });
        s.transient((d) => setEdgeRoute(d, diagramId, edgeId, { style, points: makePoints({ x: snap(p.x), y: snap(p.y) }) }));
      };
      const sx = e.clientX, sy = e.clientY;
      let moved = false;
      const move = (ev: PointerEvent) => {
        if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return;
        moved = true;
        apply(ev.clientX, ev.clientY);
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
}

/**
 * Invisible wide hit-path over an edge: Alt + press-and-drag anywhere on the line inserts a
 * bend point exactly where it was grabbed and drags it (works for every route style).
 */
export function AltBendHitPath({ d, diagramId, edgeId, route, source, target, binding = false, selectIds }: { d: string; diagramId: Id; edgeId: Id; route: EdgeRoute | null; source: Pt; target: Pt; binding?: boolean; selectIds?: Id[] }) {
  const rf = useReactFlow();
  const startDrag = useRouteDrag(diagramId, edgeId, route);
  return (
    <path
      d={d}
      fill="none"
      stroke="transparent"
      strokeWidth={16}
      style={{ pointerEvents: 'stroke', cursor: 'copy' }}
      className="nodrag nopan"
      onPointerDown={(e) => {
        if (!e.altKey || e.button !== 0) return; // plain clicks fall through to normal selection
        const points = route?.points ?? [];
        const at = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
        const i = bendInsertionIndex([source, ...points, target], at, route?.style ?? 'bezier');
        editor().setSelection({ edgeIds: binding ? [] : (selectIds ?? [edgeId]), nodeIds: [], bindingIds: binding ? [edgeId] : [], boundaryPortId: null, interfaceId: null });
        startDrag(e, (p) => [...points.slice(0, i), p, ...points.slice(i)]);
      }}
    />
  );
}

/**
 * Handles for a selected edge: drag a point to move it, drag a "+" (placed on the visible line)
 * to insert a point, double-click a point to remove it.
 */
export function RouteHandles({ diagramId, edgeId, route, source, target }: { diagramId: Id; edgeId: Id; route: EdgeRoute | null; source: Pt; target: Pt }) {
  const startDrag = useRouteDrag(diagramId, edgeId, route);
  const style = route?.style ?? 'bezier';
  const points = route?.points ?? [];
  const chain = useMemo(() => [source, ...points, target], [source.x, source.y, target.x, target.y, points]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <EdgeLabelRenderer>
      {points.map((pt, i) => (
        <div
          key={`p${i}`}
          className="nodrag nopan absolute h-[11px] w-[11px] cursor-move rounded-full border-2 border-accent bg-panel shadow"
          style={{ transform: `translate(-50%, -50%) translate(${pt.x}px, ${pt.y}px)`, pointerEvents: 'all', zIndex: 1001 }}
          title="Drag to move · double-click to remove"
          onDoubleClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => {
            // Detect the double-click ourselves: the drag started by each press swallows native dblclick.
            const key = `${edgeId}:${i}`;
            const now = performance.now();
            if (lastPress.key === key && now - lastPress.t < 400) {
              lastPress.key = '';
              e.stopPropagation();
              e.preventDefault();
              editor().commit((d) => setEdgeRoute(d, diagramId, edgeId, { style, points: points.filter((_, j) => j !== i) }));
              return;
            }
            lastPress.key = key;
            lastPress.t = now;
            startDrag(e, (p) => points.map((q, j) => (j === i ? p : q)));
          }}
        />
      ))}
      {chain.slice(1).map((pt, i) => {
        // On the drawn line (an L for orthogonal), 35% along so it never hides under the centered label.
        const at = pointOnDrawnSegment(chain[i], pt, style);
        return (
          <div
            key={`m${i}`}
            className="nodrag nopan absolute flex h-[13px] w-[13px] cursor-copy items-center justify-center rounded-full border border-accent/60 bg-panel text-[10px] leading-none text-accent opacity-70 hover:opacity-100"
            style={{ transform: `translate(-50%, -50%) translate(${at.x}px, ${at.y}px)`, pointerEvents: 'all', zIndex: 1001 }}
            title="Drag to add a bend point (or Alt+drag anywhere on the line)"
            onPointerDown={(e) => startDrag(e, (p) => [...points.slice(0, i), p, ...points.slice(i)])}
          >
            +
          </div>
        );
      })}
    </EdgeLabelRenderer>
  );
}
