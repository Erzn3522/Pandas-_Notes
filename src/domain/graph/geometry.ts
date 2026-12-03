import type { ArchitectureProject, EdgeRoute, Id, NodeLayout, Port, PortSide } from '../models/types';
import { getNodeType } from '../registry/registry';
import { NODE_HEADER_HEIGHT, PORT_ROW_HEIGHT, requiredNodeHeight } from './layout';
import { projectIndex } from './projectIndex';

/**
 * Canvas geometry shared by the interactive canvas and the SVG exporter so that the
 * exported picture matches what the user arranged.
 *  - input ports default to the left edge, outputs to the right (overridable per port via diagram.portSides);
 *  - boundary blocks of a subsystem's public ports sit inside its internal diagram.
 */

export const BOUNDARY_SIZE = { width: 230, height: 58 } as const;

export function effectiveLayout(p: ArchitectureProject, diagramId: Id, nodeId: Id): NodeLayout | null {
  const l = p.diagrams[diagramId]?.layout[nodeId];
  if (!l) return null;
  return { ...l, height: Math.max(l.height, requiredNodeHeight(p, nodeId)) };
}

export function defaultPortSide(port: Port): PortSide {
  return port.direction === 'in' ? 'left' : 'right';
}

/** Side of a port on its node, honoring the per-diagram override. */
export function portSide(p: ArchitectureProject, port: Port): PortSide {
  const cached = projectIndex(p)?.sideOf.get(port.id);
  if (cached) return cached;
  const n = p.nodes[port.nodeId];
  return (n && p.diagrams[n.diagramId]?.portSides?.[port.id]) || defaultPortSide(port);
}

/** Index of a port within its side (stable by order then name). */
export function portRowIndex(p: ArchitectureProject, port: Port): number {
  const cached = projectIndex(p)?.rowIndex.get(port.id);
  if (cached !== undefined) return cached;
  const side = portSide(p, port);
  const peers = Object.values(p.ports)
    .filter((x) => x.nodeId === port.nodeId && portSide(p, x) === side)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  return peers.findIndex((x) => x.id === port.id);
}

export function portOffsetY(index: number): number {
  return NODE_HEADER_HEIGHT + index * PORT_ROW_HEIGHT + PORT_ROW_HEIGHT / 2;
}

/** Absolute anchor point of a node port in diagram coordinates. */
export function portAnchor(p: ArchitectureProject, diagramId: Id, portId: Id): { x: number; y: number; side: 'left' | 'right' } | null {
  const port = p.ports[portId];
  if (!port) return null;
  const l = effectiveLayout(p, diagramId, port.nodeId);
  if (!l) return null;
  const side = portSide(p, port);
  const def = getNodeType(p.nodes[port.nodeId]?.type ?? '');
  if (!def.showsPorts) return { x: side === 'left' ? l.x : l.x + l.width, y: l.y + l.height / 2, side };
  return { x: side === 'left' ? l.x : l.x + l.width, y: l.y + portOffsetY(portRowIndex(p, port)), side };
}

/** Anchor of a boundary block (public port of the diagram owner). Inputs feed inward (right edge), outputs receive (left edge). */
export function boundaryAnchor(p: ArchitectureProject, diagramId: Id, portId: Id): { x: number; y: number; side: 'left' | 'right' } | null {
  const pos = p.diagrams[diagramId]?.boundaryLayout[portId];
  const port = p.ports[portId];
  if (!pos || !port) return null;
  return port.direction === 'in'
    ? { x: pos.x + BOUNDARY_SIZE.width, y: pos.y + BOUNDARY_SIZE.height / 2, side: 'right' }
    : { x: pos.x, y: pos.y + BOUNDARY_SIZE.height / 2, side: 'left' };
}

/** Cubic bezier path between two horizontal anchors (matches React Flow's bezier feel). */
export function bezierPath(a: { x: number; y: number; side: 'left' | 'right' }, b: { x: number; y: number; side: 'left' | 'right' }): { d: string; mid: { x: number; y: number } } {
  const dist = Math.max(40, Math.abs(b.x - a.x) * 0.5);
  const c1x = a.side === 'right' ? a.x + dist : a.x - dist;
  const c2x = b.side === 'left' ? b.x - dist : b.x + dist;
  const d = `M ${r(a.x)} ${r(a.y)} C ${r(c1x)} ${r(a.y)}, ${r(c2x)} ${r(b.y)}, ${r(b.x)} ${r(b.y)}`;
  // Point at t = 0.5 on the cubic.
  const mid = { x: 0.125 * a.x + 0.375 * c1x + 0.375 * c2x + 0.125 * b.x, y: 0.5 * a.y + 0.5 * b.y };
  return { d, mid };
}

const r = (n: number) => Math.round(n * 10) / 10;

type Anchor = { x: number; y: number; side: 'left' | 'right' };

/** Path for a connection honoring a user route (style + waypoints). Returns SVG path and label point. */
export function routePath(a: Anchor, b: Anchor, route: EdgeRoute | undefined): { d: string; mid: { x: number; y: number } } {
  const style = route?.style ?? 'bezier';
  const pts = route?.points ?? [];
  if (style === 'bezier' && pts.length === 0) return bezierPath(a, b);
  const stub = 16;
  const start = { x: a.x + (a.side === 'right' ? stub : -stub), y: a.y };
  const end = { x: b.x + (b.side === 'left' ? -stub : stub), y: b.y };
  let poly: Array<{ x: number; y: number }> = [a, start, ...pts, end, b];
  if (style === 'orthogonal') {
    // Insert elbows so every segment is horizontal or vertical (horizontal first).
    const out = [poly[0]];
    for (let i = 1; i < poly.length; i++) {
      const prev = out[out.length - 1];
      const cur = poly[i];
      if (prev.x !== cur.x && prev.y !== cur.y) out.push({ x: cur.x, y: prev.y });
      out.push(cur);
    }
    poly = out;
  }
  const d = style === 'bezier' ? smoothPath(poly) : roundedPolyline(poly, style === 'orthogonal' ? 8 : 0);
  return { d, mid: polylineMid(poly) };
}

function roundedPolyline(pts: Array<{ x: number; y: number }>, radius: number): string {
  let d = `M ${r(pts[0].x)} ${r(pts[0].y)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p0 = pts[i - 1], p1 = pts[i], p2 = pts[i + 1];
    const l1 = Math.hypot(p1.x - p0.x, p1.y - p0.y), l2 = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const rad = Math.min(radius, l1 / 2, l2 / 2);
    if (!rad) { d += ` L ${r(p1.x)} ${r(p1.y)}`; continue; }
    const a = { x: p1.x - ((p1.x - p0.x) / l1) * rad, y: p1.y - ((p1.y - p0.y) / l1) * rad };
    const b = { x: p1.x + ((p2.x - p1.x) / l2) * rad, y: p1.y + ((p2.y - p1.y) / l2) * rad };
    d += ` L ${r(a.x)} ${r(a.y)} Q ${r(p1.x)} ${r(p1.y)} ${r(b.x)} ${r(b.y)}`;
  }
  const last = pts[pts.length - 1];
  return d + ` L ${r(last.x)} ${r(last.y)}`;
}

/** Catmull-Rom spline through the points, as cubic beziers. */
function smoothPath(pts: Array<{ x: number; y: number }>): string {
  let d = `M ${r(pts[0].x)} ${r(pts[0].y)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2;
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    d += ` C ${r(c1.x)} ${r(c1.y)}, ${r(c2.x)} ${r(c2.y)}, ${r(p2.x)} ${r(p2.y)}`;
  }
  return d;
}

function polylineMid(pts: Array<{ x: number; y: number }>): { x: number; y: number } {
  const lens = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y));
  let half = lens.reduce((s, l) => s + l, 0) / 2;
  for (let i = 0; i < lens.length; i++) {
    if (half <= lens[i] && lens[i] > 0) {
      const t = half / lens[i];
      return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * t, y: pts[i].y + (pts[i + 1].y - pts[i].y) * t };
    }
    half -= lens[i];
  }
  return pts[Math.floor(pts.length / 2)];
}

type P2 = { x: number; y: number };

function distToSegment(p: P2, a: P2, b: P2): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * Where to insert a new bend point clicked at `p` on a route whose control chain is
 * [source, ...points, target]. Returns the index into `points`. For orthogonal routes each
 * chain segment is drawn as an L (horizontal, then vertical), so distance is measured to that L.
 */
export function bendInsertionIndex(chain: P2[], p: P2, style: EdgeRoute['style']): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < chain.length - 1; i++) {
    const a = chain[i], b = chain[i + 1];
    const d = style === 'orthogonal' ? Math.min(distToSegment(p, a, { x: b.x, y: a.y }), distToSegment(p, { x: b.x, y: a.y }, b)) : distToSegment(p, a, b);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** A point on the drawn segment between two chain points (used to place "+" handles on the visible line). */
export function pointOnDrawnSegment(a: P2, b: P2, style: EdgeRoute['style'], t = 0.35): P2 {
  if (style !== 'orthogonal') return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  const h = Math.abs(b.x - a.x), v = Math.abs(b.y - a.y);
  const along = (h + v) * t;
  if (along <= h || v === 0) return { x: a.x + Math.sign(b.x - a.x) * Math.min(along, h), y: a.y };
  return { x: b.x, y: a.y + Math.sign(b.y - a.y) * (along - h) };
}
