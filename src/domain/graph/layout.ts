import type { ArchitectureProject, Id } from '../models/types';
import { getNodesInDiagram } from '../hierarchy/hierarchy';
import { getNodeType } from '../registry/registry';
import { projectIndex } from './projectIndex';

export const PORT_ROW_HEIGHT = 22;
export const NODE_HEADER_HEIGHT = 46;

/** Minimum node height so every port row is visible. Shared by canvas, SVG export and layout. */
export function requiredNodeHeight(p: ArchitectureProject, nodeId: Id): number {
  const n = p.nodes[nodeId];
  if (!n) return 0;
  const def = getNodeType(n.type);
  if (!def.showsPorts) return def.defaultSize.height;
  let ins = 0;
  let outs = 0;
  const ix = projectIndex(p);
  if (ix) {
    for (const port of ix.portsByNode.get(nodeId) ?? []) if (ix.sideOf.get(port.id) === 'left') ins++;
    outs = (ix.portsByNode.get(nodeId)?.length ?? 0) - ins;
    return Math.max(def.defaultSize.height, NODE_HEADER_HEIGHT + Math.max(ins, outs) * PORT_ROW_HEIGHT + 10);
  }
  for (const port of Object.values(p.ports)) {
    if (port.nodeId !== nodeId) continue;
    const side = p.diagrams[n.diagramId]?.portSides?.[port.id] ?? (port.direction === 'in' ? 'left' : 'right');
    if (side === 'left') ins++;
    else outs++;
  }
  return Math.max(def.defaultSize.height, NODE_HEADER_HEIGHT + Math.max(ins, outs) * PORT_ROW_HEIGHT + 10);
}

/**
 * Deterministic layered layout (longest-path layering over connections, barycentric
 * ordering within layers). Synchronous and dependency-free; used for seeded data and as
 * a fallback. Interactive auto-layout uses ELK (features/canvas/elkLayout.ts).
 */
export function layeredLayout(
  p: ArchitectureProject,
  diagramId: Id,
  opts: { direction?: 'LR' | 'TB'; gapX?: number; gapY?: number; origin?: { x: number; y: number } } = {},
): Record<Id, { x: number; y: number; width: number; height: number }> {
  const dir = opts.direction ?? 'LR';
  const gapX = opts.gapX ?? 110;
  const gapY = opts.gapY ?? 40;
  const origin = opts.origin ?? { x: 0, y: 0 };
  const dia = p.diagrams[diagramId];
  const nodes = getNodesInDiagram(p, diagramId).filter((n) => getNodeType(n.type).shape !== 'group');
  const ids = new Set(nodes.map((n) => n.id));
  const succ = new Map<Id, Set<Id>>();
  const pred = new Map<Id, Set<Id>>();
  nodes.forEach((n) => {
    succ.set(n.id, new Set());
    pred.set(n.id, new Set());
  });
  for (const c of Object.values(p.connections)) {
    if (c.diagramId !== diagramId || !ids.has(c.sourceNodeId) || !ids.has(c.targetNodeId) || c.sourceNodeId === c.targetNodeId) continue;
    succ.get(c.sourceNodeId)!.add(c.targetNodeId);
    pred.get(c.targetNodeId)!.add(c.sourceNodeId);
  }
  // Longest-path layering with cycle tolerance (iterative relaxation, bounded).
  const layer = new Map<Id, number>(nodes.map((n) => [n.id, 0]));
  for (let iter = 0; iter < nodes.length; iter++) {
    let changed = false;
    for (const n of nodes)
      for (const s of succ.get(n.id)!) {
        const want = layer.get(n.id)! + 1;
        if (want > layer.get(s)! && want < nodes.length) {
          layer.set(s, want);
          changed = true;
        }
      }
    if (!changed) break;
  }
  const layers: Id[][] = [];
  for (const n of nodes) (layers[layer.get(n.id)!] ??= []).push(n.id);
  // Barycentric ordering (two sweeps) for fewer crossings; ties broken by name order (stable).
  const pos = new Map<Id, number>();
  layers.forEach((l) => l?.forEach((id, i) => pos.set(id, i)));
  for (let sweep = 0; sweep < 2; sweep++) {
    for (const l of layers) {
      if (!l) continue;
      const bary = (id: Id) => {
        const ps = [...pred.get(id)!].map((x) => pos.get(x) ?? 0);
        return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : (pos.get(id) ?? 0);
      };
      l.sort((a, b) => bary(a) - bary(b));
      l.forEach((id, i) => pos.set(id, i));
    }
  }
  const out: Record<Id, { x: number; y: number; width: number; height: number }> = {};
  let cursorMain = dir === 'LR' ? origin.x : origin.y;
  for (const l of layers) {
    if (!l) continue;
    const sizes = l.map((id) => {
      const cur = dia?.layout[id];
      const def = getNodeType(p.nodes[id].type).defaultSize;
      return { width: cur?.width ?? def.width, height: Math.max(cur?.height ?? def.height, requiredNodeHeight(p, id)) };
    });
    const mainSize = Math.max(...sizes.map((s) => (dir === 'LR' ? s.width : s.height)));
    let cursorCross = dir === 'LR' ? origin.y : origin.x;
    l.forEach((id, i) => {
      const s = sizes[i];
      out[id] = dir === 'LR' ? { x: cursorMain, y: cursorCross, ...s } : { x: cursorCross, y: cursorMain, ...s };
      cursorCross += (dir === 'LR' ? s.height : s.width) + gapY;
    });
    cursorMain += mainSize + gapX;
  }
  return out;
}
