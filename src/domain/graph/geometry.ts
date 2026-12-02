import type { ArchitectureProject, Id, NodeLayout, Port } from '../models/types';
import { getNodeType } from '../registry/registry';
import { NODE_HEADER_HEIGHT, PORT_ROW_HEIGHT, requiredNodeHeight } from './layout';

/**
 * Canvas geometry shared by the interactive canvas and the SVG exporter so that the
 * exported picture matches what the user arranged.
 *  - input ports are listed on the left edge, outputs (and bidirectional) on the right;
 *  - boundary blocks of a subsystem's public ports sit inside its internal diagram.
 */

export const BOUNDARY_SIZE = { width: 230, height: 58 } as const;

export function effectiveLayout(p: ArchitectureProject, diagramId: Id, nodeId: Id): NodeLayout | null {
  const l = p.diagrams[diagramId]?.layout[nodeId];
  if (!l) return null;
  return { ...l, height: Math.max(l.height, requiredNodeHeight(p, nodeId)) };
}

export function portSide(port: Port): 'left' | 'right' {
  return port.direction === 'in' ? 'left' : 'right';
}

/** Index of a port within its side (stable by order then name). */
export function portRowIndex(p: ArchitectureProject, port: Port): number {
  const side = portSide(port);
  const peers = Object.values(p.ports)
    .filter((x) => x.nodeId === port.nodeId && portSide(x) === side)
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
  const side = portSide(port);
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
