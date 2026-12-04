import type { ArchitectureProject, Id } from '../models/types';
import { bezierPolyline, boundaryAnchor, bundleAnchor, portAnchor, routePolyline } from './geometry';
import { bundleConnections } from './bundles';

type Pt = { x: number; y: number };

/** Polylines of every drawn line in a diagram (connections or bundles, plus boundary bindings). */
export function diagramPolylines(p: ArchitectureProject, diagramId: Id, opts: { bundle?: boolean } = {}): Array<{ id: string; poly: Pt[] }> {
  const dia = p.diagrams[diagramId];
  if (!dia) return [];
  const routes = dia.edgeRoutes ?? {};
  const out: Array<{ id: string; poly: Pt[] }> = [];
  const add = (id: string, a: ReturnType<typeof portAnchor>, b: ReturnType<typeof portAnchor>) => {
    if (!a || !b) return;
    const r = routes[id];
    out.push({ id, poly: r && (r.points.length || r.style !== 'bezier') ? routePolyline(a, b, r) : bezierPolyline(a, b) });
  };
  if (opts.bundle) {
    const { bundles, singles } = bundleConnections(p, diagramId);
    for (const b of bundles) add(b.id, bundleAnchor(p, diagramId, b.sourceNodeId, b.sourceSide), bundleAnchor(p, diagramId, b.targetNodeId, b.targetSide));
    for (const c of singles) add(c.id, portAnchor(p, diagramId, c.sourcePortId), portAnchor(p, diagramId, c.targetPortId));
  } else {
    for (const c of Object.values(p.connections)) if (c.diagramId === diagramId) add(c.id, portAnchor(p, diagramId, c.sourcePortId), portAnchor(p, diagramId, c.targetPortId));
  }
  for (const b of Object.values(p.boundaryBindings)) {
    if (b.diagramId !== diagramId) continue;
    const isIn = p.ports[b.boundaryPortId]?.direction === 'in';
    const ba = boundaryAnchor(p, diagramId, b.boundaryPortId);
    const ia = portAnchor(p, diagramId, b.innerPortId);
    add(b.id, isIn ? ba : ia, isIn ? ia : ba);
  }
  return out;
}

function properIntersect(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o = (p: Pt, q: Pt, r: Pt) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  const o1 = o(a, b, c), o2 = o(a, b, d), o3 = o(c, d, a), o4 = o(c, d, b);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

/** Number of proper crossings between different lines (shared endpoints and overlaps are not counted). */
export function countCrossings(lines: Array<{ id: string; poly: Pt[] }>): number {
  let n = 0;
  for (let i = 0; i < lines.length; i++)
    for (let j = i + 1; j < lines.length; j++) {
      const A = lines[i].poly, B = lines[j].poly;
      for (let s = 1; s < A.length; s++) for (let t = 1; t < B.length; t++) if (properIntersect(A[s - 1], A[s], B[t - 1], B[t])) n++;
    }
  return n;
}
