import ELK from 'elkjs/lib/elk.bundled.js';
import type { ElkExtendedEdge, ElkNode, ElkPort } from 'elkjs/lib/elk-api';
import { produce } from 'immer';
import type { ArchitectureProject, Id, PortSide } from '@/domain/models/types';
import { getNodesInDiagram, getPortsOfNode } from '@/domain/hierarchy/hierarchy';
import { getNodeType } from '@/domain/registry/registry';
import { BOUNDARY_SIZE, defaultPortSide, effectiveLayout, portOffsetY, portRowIndex, portSide } from '@/domain/graph/geometry';
import { bundleConnections } from '@/domain/graph/bundles';
import { reorderPorts, setBoundaryPosition, setEdgeRoute, setNodeLayout, setPortSide } from '@/domain/operations/operations';

/**
 * Automatic layout with ELK (layered, port-aware, orthogonal edge routing).
 *
 * Returns node positions AND the orthogonal routes ELK computed, so the canvas, SVG and
 * draw.io draw exactly the same non-overlapping paths. Optionally a first pass lets ELK pick
 * port order (and, in 'free' mode, sides) for crossing minimization; the final pass then routes against the real
 * port geometry. Groups and notes keep their manual positions.
 */
const elk = new ELK();

export type PortPlacement = 'keep' | 'standard' | 'free';

export interface ElkOptions {
  direction?: 'RIGHT' | 'DOWN';
  /**
   * How ports are placed:
   * - 'keep': current sides and order are kept (only components move and lines are routed);
   * - 'standard': inputs on the left, outputs on the right; order within a side is optimized;
   * - 'free': ELK chooses sides and order to minimize crossings.
   */
  portPlacement?: PortPlacement;
  /** Lay out bundles (one line per component pair) instead of individual connections. */
  bundle?: boolean;
}

export interface ElkResult {
  nodes: Record<Id, { x: number; y: number }>;
  boundary: Record<Id, { x: number; y: number }>;
  /** Edge id (connection, binding or bundle) → orthogonal bend points. */
  routes: Record<string, Array<{ x: number; y: number }>>;
  /** Present when ports were re-placed ('standard' / 'free'): new port sides and per-node port order. */
  portSides?: Record<Id, PortSide>;
  portOrders?: Record<Id, Id[]>;
}

const BASE_OPTIONS: Record<string, string> = {
  'elk.algorithm': 'layered',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.layered.spacing.nodeNodeBetweenLayers': '120',
  'elk.spacing.nodeNode': '44',
  'elk.spacing.edgeEdge': '12',
  'elk.spacing.edgeNode': '20',
  'elk.layered.spacing.edgeEdgeBetweenLayers': '12',
  'elk.layered.spacing.edgeNodeBetweenLayers': '24',
  'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
  'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
  'elk.layered.thoroughness': '20',
  // Break cycles (feedback connections) following the node order we supply — sources first —
  // so repeated runs keep a stable left-to-right flow instead of flipping direction.
  'elk.layered.cycleBreaking.strategy': 'GREEDY_MODEL_ORDER',
  'elk.layered.considerModelOrder.strategy': 'NONE',
  'elk.separateConnectedComponents': 'true',
  'elk.spacing.componentComponent': '80',
};

/**
 * Model order for cycle breaking: components that mostly produce (more outgoing than incoming
 * connections) come first; ties keep the current left-to-right reading order, then name.
 * Independent of the current layout direction, so the result does not flip between runs.
 */
function flowOrder<T extends { id: Id; name: string }>(p: ArchitectureProject, diagramId: Id, nodes: T[]): T[] {
  const score = new Map<Id, number>(nodes.map((n) => [n.id, 0]));
  for (const c of Object.values(p.connections)) {
    if (c.diagramId !== diagramId || c.sourceNodeId === c.targetNodeId) continue;
    if (score.has(c.sourceNodeId)) score.set(c.sourceNodeId, score.get(c.sourceNodeId)! + 1);
    if (score.has(c.targetNodeId)) score.set(c.targetNodeId, score.get(c.targetNodeId)! - 1);
  }
  return [...nodes].sort((a, b) => score.get(b.id)! - score.get(a.id)! || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

const bundlePortId = (nodeId: Id, side: PortSide) => `bundle-${side === 'left' ? 'l' : 'r'}:${nodeId}`;

/** 'fixed': exact port positions; 'free': ELK picks side and order; 'side': default side fixed, ELK picks order. */
type PortMode = 'fixed' | 'free' | 'side';

function buildGraph(p: ArchitectureProject, diagramId: Id, o: ElkOptions, mode: PortMode, interactive = false): ElkNode {
  const freePorts = mode !== 'fixed';
  const dia = p.diagrams[diagramId];
  const nodes = flowOrder(p, diagramId, getNodesInDiagram(p, diagramId).filter((n) => !['group', 'note'].includes(getNodeType(n.type).shape)));
  const children: ElkNode[] = [];
  const known = new Set<string>();
  for (const n of nodes) {
    const l = effectiveLayout(p, diagramId, n.id)!;
    const ports: ElkPort[] = getPortsOfNode(p, n.id).map((port) => {
      known.add(port.id);
      const left = portSide(p, port) === 'left';
      if (mode === 'free') return { id: port.id, width: 6, height: 6 };
      if (mode === 'side') return { id: port.id, width: 6, height: 6, layoutOptions: { 'elk.port.side': defaultPortSide(port) === 'left' ? 'WEST' : 'EAST' } };
      return { id: port.id, width: 6, height: 6, x: left ? -3 : l.width - 3, y: portOffsetY(portRowIndex(p, port)) - 3, layoutOptions: { 'elk.port.side': left ? 'WEST' : 'EAST' } };
    });
    if (o.bundle && !freePorts)
      for (const side of ['left', 'right'] as const) {
        const id = bundlePortId(n.id, side);
        known.add(id);
        ports.push({ id, width: 6, height: 6, x: side === 'left' ? -3 : l.width - 3, y: l.height / 2 - 3, layoutOptions: { 'elk.port.side': side === 'left' ? 'WEST' : 'EAST' } });
      }
    children.push({
      id: n.id,
      width: l.width,
      height: l.height,
      ...(interactive ? { x: l.x, y: l.y } : {}),
      ports,
      layoutOptions: { 'elk.portConstraints': mode === 'free' ? 'FREE' : mode === 'side' ? 'FIXED_SIDE' : 'FIXED_POS' },
    });
  }
  const owner = dia.ownerNodeId;
  const boundaryPorts = owner ? getPortsOfNode(p, owner).filter((x) => dia.boundaryLayout[x.id]) : [];
  for (const bp of boundaryPorts) {
    const isIn = bp.direction === 'in';
    const portId = `b:${bp.id}`;
    known.add(portId);
    children.push({
      id: `boundary:${bp.id}`,
      width: BOUNDARY_SIZE.width,
      height: BOUNDARY_SIZE.height,
      ...(interactive ? { x: dia.boundaryLayout[bp.id].x, y: dia.boundaryLayout[bp.id].y } : {}),
      ports: [{ id: portId, width: 6, height: 6, x: isIn ? BOUNDARY_SIZE.width - 3 : -3, y: BOUNDARY_SIZE.height / 2 - 3, layoutOptions: { 'elk.port.side': isIn ? 'EAST' : 'WEST' } }],
      layoutOptions: { 'elk.portConstraints': 'FIXED_POS', 'elk.layered.layering.layerConstraint': isIn ? 'FIRST' : 'LAST' },
    });
  }
  const edges: ElkExtendedEdge[] = [];
  if (o.bundle && !freePorts) {
    const { bundles, singles } = bundleConnections(p, diagramId);
    for (const b of bundles) edges.push({ id: b.id, sources: [bundlePortId(b.sourceNodeId, b.sourceSide)], targets: [bundlePortId(b.targetNodeId, b.targetSide)] });
    for (const c of singles) if (known.has(c.sourcePortId) && known.has(c.targetPortId)) edges.push({ id: c.id, sources: [c.sourcePortId], targets: [c.targetPortId] });
  } else {
    for (const c of Object.values(p.connections)) {
      if (c.diagramId !== diagramId || !known.has(c.sourcePortId) || !known.has(c.targetPortId)) continue;
      edges.push({ id: c.id, sources: [c.sourcePortId], targets: [c.targetPortId] });
    }
  }
  for (const b of Object.values(p.boundaryBindings)) {
    if (b.diagramId !== diagramId || !known.has(b.innerPortId) || !known.has(`b:${b.boundaryPortId}`)) continue;
    const isIn = p.ports[b.boundaryPortId]?.direction === 'in';
    edges.push({ id: b.id, sources: [isIn ? `b:${b.boundaryPortId}` : b.innerPortId], targets: [isIn ? b.innerPortId : `b:${b.boundaryPortId}`] });
  }
  const layoutOptions: Record<string, string> = { ...BASE_OPTIONS, 'elk.direction': o.direction ?? 'RIGHT' };
  if (interactive) {
    // Keep the given layer assignment and flow direction; order within layers is re-optimized for the bundles.
    layoutOptions['elk.layered.layering.strategy'] = 'INTERACTIVE';
    layoutOptions['elk.layered.cycleBreaking.strategy'] = 'INTERACTIVE';
    layoutOptions['elk.separateConnectedComponents'] = 'false';
  }
  return { id: 'root', layoutOptions, children, edges };
}

/** First pass: let ELK place ports freely and read back the side and order it chose. */
async function optimizePorts(p: ArchitectureProject, diagramId: Id, o: ElkOptions, mode: 'free' | 'side'): Promise<{ sides: Record<Id, PortSide>; orders: Record<Id, Id[]> }> {
  const res = await elk.layout(buildGraph(p, diagramId, o, mode));
  const sides: Record<Id, PortSide> = {};
  const orders: Record<Id, Id[]> = {};
  for (const c of res.children ?? []) {
    if (c.id.startsWith('boundary:') || !p.nodes[c.id]) continue;
    const ports = (c.ports ?? []).filter((x) => p.ports[x.id]);
    if (!ports.length) continue;
    const w = c.width ?? 0;
    const placed = ports.map((x) => ({ id: x.id, side: ((x.x ?? 0) + 3 < w / 2 ? 'left' : 'right') as PortSide, y: x.y ?? 0, x: x.x ?? 0 }));
    // Top/bottom placements are mapped to the nearer vertical side.
    for (const pl of placed) sides[pl.id] = mode === 'side' ? defaultPortSide(p.ports[pl.id]) : pl.side;
    orders[c.id] = placed.sort((a, b) => a.y - b.y || a.x - b.x).map((x) => x.id);
  }
  return { sides, orders };
}

export async function elkLayoutDiagram(p: ArchitectureProject, diagramId: Id, options: ElkOptions = {}): Promise<ElkResult> {
  let working = p;
  let portSides: Record<Id, PortSide> | undefined;
  let portOrders: Record<Id, Id[]> | undefined;
  const placement = options.portPlacement ?? 'keep';
  if (placement !== 'keep') {
    const opt = await optimizePorts(p, diagramId, options, placement === 'free' ? 'free' : 'side');
    portSides = opt.sides;
    portOrders = opt.orders;
    working = produce(p, (d) => {
      for (const [portId, side] of Object.entries(opt.sides)) if (d.ports[portId]) setPortSide(d as ArchitectureProject, portId, side);
      for (const [nodeId, ids] of Object.entries(opt.orders)) reorderPorts(d as ArchitectureProject, nodeId, ids);
    });
  }
  let res = await elk.layout(buildGraph(working, diagramId, { ...options, bundle: false }, 'fixed'));
  if (options.bundle) {
    // Bundles change the edge set, which can flip ELK's cycle breaking. Arrange the components
    // with the real connections first, then re-run interactively on bundles to keep that
    // arrangement and only compute the bundle routes.
    const arranged = produce(working, (d) => {
      for (const c of res.children ?? []) {
        const pos = { x: Math.round(c.x ?? 0), y: Math.round(c.y ?? 0) };
        if (c.id.startsWith('boundary:')) setBoundaryPosition(d as ArchitectureProject, diagramId, c.id.slice('boundary:'.length), pos);
        else if (d.nodes[c.id]) setNodeLayout(d as ArchitectureProject, diagramId, c.id, pos);
      }
    });
    res = await elk.layout(buildGraph(arranged, diagramId, options, 'fixed', true));
  }
  const out: ElkResult = { nodes: {}, boundary: {}, routes: {}, portSides, portOrders };
  for (const c of res.children ?? []) {
    const pos = { x: Math.round(c.x ?? 0), y: Math.round(c.y ?? 0) };
    if (c.id.startsWith('boundary:')) out.boundary[c.id.slice('boundary:'.length)] = pos;
    else out.nodes[c.id] = pos;
  }
  for (const e of (res.edges ?? []) as ElkExtendedEdge[]) {
    const sec = e.sections?.[0];
    if (!sec) continue;
    out.routes[e.id] = (sec.bendPoints ?? []).map((pt) => ({ x: Math.round(pt.x), y: Math.round(pt.y) }));
  }
  return out;
}

/**
 * Apply an ELK result to a draft project: positions, orthogonal routes and (optionally)
 * optimized port sides/order. Pure; callers wrap it in one commit (one undo step).
 * Routes of lines ELK did not route keep their style but lose stale bend points.
 */
export function applyElkResult(d: ArchitectureProject, diagramId: Id, res: ElkResult): void {
  if (res.portSides) for (const [portId, side] of Object.entries(res.portSides)) if (d.ports[portId]) setPortSide(d, portId, side);
  if (res.portOrders) for (const [nodeId, ids] of Object.entries(res.portOrders)) if (d.nodes[nodeId]) reorderPorts(d, nodeId, ids);
  for (const [id, pos] of Object.entries(res.nodes)) setNodeLayout(d, diagramId, id, pos);
  for (const [portId, pos] of Object.entries(res.boundary)) if (d.diagrams[diagramId]?.boundaryLayout[portId]) setBoundaryPosition(d, diagramId, portId, pos);
  for (const [edgeId, route] of Object.entries(d.diagrams[diagramId]?.edgeRoutes ?? {})) if (!(edgeId in res.routes)) setEdgeRoute(d, diagramId, edgeId, { style: route.style, points: [] });
  for (const [edgeId, points] of Object.entries(res.routes)) setEdgeRoute(d, diagramId, edgeId, { style: 'orthogonal', points });
}
