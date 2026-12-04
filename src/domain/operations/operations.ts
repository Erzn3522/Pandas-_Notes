import type {
  ArchNode,
  ArchitectureProject,
  BoundaryBinding,
  ComponentTemplate,
  Connection,
  Id,
  ImplementationProfile,
  LogicalInterface,
  NodeLayout,
  Parameter,
  Port,
  PortDirection,
  PortSide,
  EdgeRoute,
  TfRelation,
  Viewport,
} from '../models/types';
import { current, isDraft } from 'immer';
import { createId } from '../models/ids';
import { makeDiagram, makeInterface, makeNode, makeParameter, makePort, makeProfile, makeTfRelation, type IdFn } from '../models/factories';
import { canMoveNodeToDiagram, getDescendantDiagramIds, getNodesInDiagram } from '../hierarchy/hierarchy';
import { getNodeType } from '../registry/registry';

/**
 * Pure domain operations. Each function mutates a *draft* project (use with immer's
 * `produce`, or on a structuredClone) and enforces the model invariants:
 *  - referential integrity (deleting never leaves dangling references),
 *  - acyclic hierarchy,
 *  - one canonical interface per name (no contradictory duplicates).
 * Invalid requests throw DomainError; nothing is silently discarded.
 */

export class DomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DomainError';
  }
}

type P = ArchitectureProject;

let idFn: IdFn = createId;
/** Override id generation (deterministic tests / seeded data). Returns a restore function. */
export function withIdFactory<T>(fn: IdFn, run: () => T): T {
  const prev = idFn;
  idFn = fn;
  try {
    return run();
  } finally {
    idFn = prev;
  }
}

function touch(d: P) {
  d.metadata.updatedAt = new Date().toISOString();
}

function requireNode(d: P, id: Id): ArchNode {
  const n = d.nodes[id];
  if (!n) throw new DomainError(`Node ${id} does not exist.`);
  return n;
}
function requirePort(d: P, id: Id): Port {
  const p = d.ports[id];
  if (!p) throw new DomainError(`Port ${id} does not exist.`);
  return p;
}
function requireDiagram(d: P, id: Id) {
  const dia = d.diagrams[id];
  if (!dia) throw new DomainError(`Diagram ${id} does not exist.`);
  return dia;
}

// ───────────────────────────── Nodes ─────────────────────────────

export interface AddNodeInput {
  diagramId: Id;
  type: string;
  name?: string;
  position: { x: number; y: number };
  size?: { width: number; height: number };
  patch?: Partial<Omit<ArchNode, 'id' | 'diagramId' | 'childDiagramId'>>;
  /** Ports to create; defaults to the node type's default ports. */
  ports?: PortInit[];
}

export interface PortInit {
  name: string;
  direction: PortDirection;
  interfaceKind?: string;
  interfaceName?: string;
  dataType?: string;
}

export function addNode(d: P, input: AddNodeInput): Id {
  requireDiagram(d, input.diagramId);
  const def = getNodeType(input.type);
  const node = makeNode({ type: input.type, name: input.name ?? def.label, diagramId: input.diagramId, ...input.patch }, idFn);
  d.nodes[node.id] = node;
  const size = input.size ?? def.defaultSize;
  d.diagrams[input.diagramId].layout[node.id] = { x: input.position.x, y: input.position.y, width: size.width, height: size.height };
  const ports: PortInit[] = input.ports ?? def.defaultPorts ?? [];
  for (const p of ports) {
    let interfaceId: Id | null = null;
    if (p.interfaceName) interfaceId = getOrCreateInterface(d, { name: p.interfaceName, kind: p.interfaceKind ?? 'data', dataType: p.dataType ?? '' });
    addPort(d, node.id, { name: p.name, direction: p.direction, interfaceId });
  }
  touch(d);
  return node.id;
}

export function updateNode(d: P, nodeId: Id, patch: Partial<Omit<ArchNode, 'id' | 'diagramId' | 'childDiagramId'>>): void {
  const n = requireNode(d, nodeId);
  if (patch.profileIds) for (const pid of patch.profileIds) if (!d.profiles[pid]) throw new DomainError(`Unknown implementation profile ${pid}.`);
  Object.assign(n, patch);
  touch(d);
}

export function setNodeField(d: P, nodeId: Id, key: string, value: ArchNode['fields'][string]): void {
  const n = requireNode(d, nodeId);
  if (value === null || value === '' || (Array.isArray(value) && value.length === 0)) delete n.fields[key];
  else n.fields[key] = value;
  touch(d);
}

/** Create (or return) the internal diagram of a node. */
export function ensureChildDiagram(d: P, nodeId: Id): Id {
  const n = requireNode(d, nodeId);
  if (n.childDiagramId && d.diagrams[n.childDiagramId]) return n.childDiagramId;
  if (!getNodeType(n.type).canContainDiagram) throw new DomainError(`A ${getNodeType(n.type).label} cannot contain an internal diagram.`);
  const dia = makeDiagram(n.id, idFn);
  d.diagrams[dia.id] = dia;
  n.childDiagramId = dia.id;
  layoutBoundaryPorts(d, dia.id);
  touch(d);
  return dia.id;
}

/** Place boundary blocks for owner ports that do not have a position yet (inputs left, outputs right). */
export function layoutBoundaryPorts(d: P, diagramId: Id): void {
  const dia = requireDiagram(d, diagramId);
  if (!dia.ownerNodeId) return;
  const ports = Object.values(d.ports)
    .filter((p) => p.nodeId === dia.ownerNodeId)
    .sort((a, b) => a.order - b.order);
  const layouts = Object.values(dia.layout);
  const minX = layouts.length ? Math.min(...layouts.map((l) => l.x)) : 0;
  const maxX = layouts.length ? Math.max(...layouts.map((l) => l.x + l.width)) : 600;
  const minY = layouts.length ? Math.min(...layouts.map((l) => l.y)) : 0;
  let inI = 0;
  let outI = 0;
  for (const p of ports) {
    const isIn = p.direction === 'in';
    const i = isIn ? inI++ : outI++;
    if (dia.boundaryLayout[p.id]) continue;
    dia.boundaryLayout[p.id] = { x: isIn ? minX - 300 : maxX + 120, y: minY + i * 90 };
  }
}

/**
 * Delete nodes and everything that depends on them: their internal diagrams and all
 * descendant nodes, ports, connections, boundary bindings, parameters and layout
 * entries. TF relations keep the frame data but lose the publisher reference.
 */
export function deleteNodes(d: P, nodeIds: Id[]): { nodes: number; connections: number } {
  const doomedNodes = new Set<Id>();
  const doomedDiagrams = new Set<Id>();
  for (const id of nodeIds) {
    const n = d.nodes[id];
    if (!n) continue;
    doomedNodes.add(id);
    if (n.childDiagramId) {
      for (const dia of getDescendantDiagramIds(d, n.childDiagramId)) {
        doomedDiagrams.add(dia);
        for (const inner of getNodesInDiagram(d, dia)) doomedNodes.add(inner.id);
      }
    }
  }
  const doomedPorts = new Set(Object.values(d.ports).filter((p) => doomedNodes.has(p.nodeId)).map((p) => p.id));
  let connections = 0;
  for (const c of Object.values(d.connections)) {
    if (doomedPorts.has(c.sourcePortId) || doomedPorts.has(c.targetPortId) || doomedDiagrams.has(c.diagramId)) {
      delete d.connections[c.id];
      connections++;
    }
  }
  for (const b of Object.values(d.boundaryBindings))
    if (doomedPorts.has(b.boundaryPortId) || doomedPorts.has(b.innerPortId) || doomedDiagrams.has(b.diagramId)) delete d.boundaryBindings[b.id];
  for (const id of doomedPorts) {
    delete d.ports[id];
    for (const dia of Object.values(d.diagrams)) delete dia.boundaryLayout[id];
  }
  for (const prm of Object.values(d.parameters)) if (doomedNodes.has(prm.ownerNodeId)) delete d.parameters[prm.id];
  for (const tf of Object.values(d.tfRelations)) if (tf.publisherNodeId && doomedNodes.has(tf.publisherNodeId)) tf.publisherNodeId = null;
  for (const id of doomedNodes) {
    const n = d.nodes[id];
    if (n && d.diagrams[n.diagramId]) delete d.diagrams[n.diagramId].layout[id];
    delete d.nodes[id];
  }
  for (const id of doomedDiagrams) delete d.diagrams[id];
  pruneRoutes(d);
  touch(d);
  return { nodes: doomedNodes.size, connections };
}

/** Remove a node's internal diagram (and its content) but keep the node. */
export function deleteChildDiagram(d: P, nodeId: Id): void {
  const n = requireNode(d, nodeId);
  if (!n.childDiagramId) return;
  const inner = getNodesInDiagram(d, n.childDiagramId).map((x) => x.id);
  deleteNodes(d, inner);
  const diaId = n.childDiagramId;
  for (const b of Object.values(d.boundaryBindings)) if (b.diagramId === diaId) delete d.boundaryBindings[b.id];
  delete d.diagrams[diaId];
  n.childDiagramId = null;
  touch(d);
}

export function setNodeLayout(d: P, diagramId: Id, nodeId: Id, patch: Partial<NodeLayout>): void {
  const dia = requireDiagram(d, diagramId);
  const l = dia.layout[nodeId];
  if (!l) return;
  Object.assign(l, patch);
}

export function setBoundaryPosition(d: P, diagramId: Id, portId: Id, pos: { x: number; y: number }): void {
  requireDiagram(d, diagramId).boundaryLayout[portId] = pos;
}

/** Put a port on the left or right edge of its node (presentation only). */
export function setPortSide(d: P, portId: Id, side: PortSide | null): void {
  const port = requirePort(d, portId);
  const dia = d.diagrams[requireNode(d, port.nodeId).diagramId];
  if (!dia) return;
  dia.portSides ??= {};
  if (!side || side === (port.direction === 'in' ? 'left' : 'right')) delete dia.portSides[portId];
  else dia.portSides[portId] = side;
}

/** Set (or clear with null) the user route of a connection/binding in its diagram. */
export function setEdgeRoute(d: P, diagramId: Id, edgeId: Id, route: EdgeRoute | null): void {
  const dia = requireDiagram(d, diagramId);
  dia.edgeRoutes ??= {};
  if (!route || (route.style === 'bezier' && route.points.length === 0)) delete dia.edgeRoutes[edgeId];
  else dia.edgeRoutes[edgeId] = { style: route.style, points: route.points.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })) };
}

/** Remove routes of edges that no longer exist (called after deletions). */
function pruneRoutes(d: P): void {
  for (const dia of Object.values(d.diagrams)) {
    for (const id of Object.keys(dia.edgeRoutes ?? {})) {
      if (d.connections[id] || d.boundaryBindings[id]) continue;
      // Bundle routes (bundle:<src>:<tgt>) live as long as both components stay in this diagram.
      const bundle = id.startsWith('bundle:') ? id.slice(7).split(':') : null;
      if (bundle && bundle.every((n) => d.nodes[n]?.diagramId === dia.id)) continue;
      delete dia.edgeRoutes[id];
    }
    for (const id of Object.keys(dia.portSides ?? {})) if (!d.ports[id]) delete dia.portSides[id];
  }
}

export function setViewport(d: P, diagramId: Id, viewport: Viewport): void {
  const dia = d.diagrams[diagramId];
  if (dia) dia.viewport = viewport;
}

/** Move a node (with its subtree) to another diagram. Rejects moves that would create a cycle. */
export function moveNodeToDiagram(d: P, nodeId: Id, targetDiagramId: Id, position: { x: number; y: number }): void {
  const n = requireNode(d, nodeId);
  requireDiagram(d, targetDiagramId);
  if (n.diagramId === targetDiagramId) return;
  if (!canMoveNodeToDiagram(d, nodeId, targetDiagramId))
    throw new DomainError(`Cannot move "${n.name}" into its own internal architecture (cyclic hierarchy).`);
  const ports = new Set(Object.values(d.ports).filter((p) => p.nodeId === nodeId).map((p) => p.id));
  // Connections and bindings at the old level no longer make sense.
  for (const c of Object.values(d.connections)) if (ports.has(c.sourcePortId) || ports.has(c.targetPortId)) delete d.connections[c.id];
  for (const b of Object.values(d.boundaryBindings)) if (ports.has(b.innerPortId)) delete d.boundaryBindings[b.id];
  const old = d.diagrams[n.diagramId];
  const size = old?.layout[nodeId] ?? { ...getNodeType(n.type).defaultSize, x: 0, y: 0 };
  if (old) delete old.layout[nodeId];
  if (old) for (const pid of ports) delete old.portSides?.[pid];
  pruneRoutes(d);
  n.diagramId = targetDiagramId;
  d.diagrams[targetDiagramId].layout[nodeId] = { x: position.x, y: position.y, width: size.width, height: size.height };
  touch(d);
}

// ───────────────────────────── Ports ─────────────────────────────

export function addPort(d: P, nodeId: Id, input: { name: string; direction: PortDirection; interfaceId?: Id | null; description?: string }): Id {
  const n = requireNode(d, nodeId);
  if (input.interfaceId && !d.interfaces[input.interfaceId]) throw new DomainError('Unknown interface.');
  const existing = Object.values(d.ports).filter((p) => p.nodeId === nodeId);
  const order = existing.length ? Math.max(...existing.map((p) => p.order)) + 1 : 0;
  const port = makePort({ nodeId, name: input.name, direction: input.direction, interfaceId: input.interfaceId ?? null, description: input.description ?? '', order }, idFn);
  d.ports[port.id] = port;
  if (n.childDiagramId) layoutBoundaryPorts(d, n.childDiagramId);
  touch(d);
  return port.id;
}

export function updatePort(d: P, portId: Id, patch: Partial<Pick<Port, 'name' | 'direction' | 'description' | 'order'>>): void {
  Object.assign(requirePort(d, portId), patch);
  touch(d);
}

/**
 * Reorder a node's ports (presentation order on the node and in the inspector). Ports listed
 * in `orderedPortIds` come first in that order; other ports of the node keep their relative
 * order after them. Unknown ids or ports of other nodes are ignored.
 */
export function reorderPorts(d: P, nodeId: Id, orderedPortIds: Id[]): void {
  requireNode(d, nodeId);
  const mine = Object.values(d.ports)
    .filter((p) => p.nodeId === nodeId)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  const listed = orderedPortIds.filter((id, i) => d.ports[id]?.nodeId === nodeId && orderedPortIds.indexOf(id) === i);
  const rest = mine.filter((p) => !listed.includes(p.id)).map((p) => p.id);
  [...listed, ...rest].forEach((id, i) => {
    d.ports[id].order = i;
  });
  touch(d);
}

export function setPortInterface(d: P, portId: Id, interfaceId: Id | null): void {
  const port = requirePort(d, portId);
  if (interfaceId && !d.interfaces[interfaceId]) throw new DomainError('Unknown interface.');
  port.interfaceId = interfaceId;
  touch(d);
}

export function deletePort(d: P, portId: Id): void {
  for (const c of Object.values(d.connections)) if (c.sourcePortId === portId || c.targetPortId === portId) delete d.connections[c.id];
  for (const b of Object.values(d.boundaryBindings)) if (b.boundaryPortId === portId || b.innerPortId === portId) delete d.boundaryBindings[b.id];
  for (const dia of Object.values(d.diagrams)) delete dia.boundaryLayout[portId];
  delete d.ports[portId];
  pruneRoutes(d);
  touch(d);
}

// ─────────────────────────── Interfaces ───────────────────────────

export function normalizeInterfaceName(name: string): string {
  return name.trim();
}

export function findInterfaceByName(d: P, name: string): LogicalInterface | undefined {
  const n = normalizeInterfaceName(name);
  return Object.values(d.interfaces).find((i) => i.name === n);
}

export function createInterface(d: P, input: Partial<LogicalInterface> & Pick<LogicalInterface, 'name' | 'kind'>): Id {
  const name = normalizeInterfaceName(input.name);
  if (!name) throw new DomainError('Interface name must not be empty.');
  const dup = findInterfaceByName(d, name);
  if (dup) throw new DomainError(`An interface named "${name}" already exists (${dup.kind}). Reuse it instead of creating a duplicate.`);
  const iface = makeInterface({ ...input, name }, idFn);
  d.interfaces[iface.id] = iface;
  touch(d);
  return iface.id;
}

/** Return the canonical interface with this name, creating it if absent. */
export function getOrCreateInterface(d: P, input: Partial<LogicalInterface> & Pick<LogicalInterface, 'name' | 'kind'>): Id {
  const existing = findInterfaceByName(d, input.name);
  if (existing) return existing.id;
  return createInterface(d, input);
}

/** Rename a canonical interface. Every diagram, port label and export reads the new name. */
export function renameInterface(d: P, interfaceId: Id, newName: string): void {
  const iface = d.interfaces[interfaceId];
  if (!iface) throw new DomainError('Unknown interface.');
  const name = normalizeInterfaceName(newName);
  if (!name) throw new DomainError('Interface name must not be empty.');
  const dup = findInterfaceByName(d, name);
  if (dup && dup.id !== interfaceId) throw new DomainError(`An interface named "${name}" already exists. Merge the interfaces instead.`);
  iface.name = name;
  touch(d);
}

export function updateInterface(d: P, interfaceId: Id, patch: Partial<Omit<LogicalInterface, 'id' | 'name'>>): void {
  const iface = d.interfaces[interfaceId];
  if (!iface) throw new DomainError('Unknown interface.');
  Object.assign(iface, patch);
  touch(d);
}

export function setInterfaceField(d: P, interfaceId: Id, key: string, value: LogicalInterface['fields'][string]): void {
  const iface = d.interfaces[interfaceId];
  if (!iface) throw new DomainError('Unknown interface.');
  if (value === null || value === '' || (Array.isArray(value) && value.length === 0)) delete iface.fields[key];
  else iface.fields[key] = value;
  touch(d);
}

/** Delete an interface definition; ports and connections keep existing but become unassigned. */
export function deleteInterface(d: P, interfaceId: Id): void {
  for (const p of Object.values(d.ports)) if (p.interfaceId === interfaceId) p.interfaceId = null;
  for (const c of Object.values(d.connections)) if (c.interfaceId === interfaceId) c.interfaceId = null;
  delete d.interfaces[interfaceId];
  touch(d);
}

/** Merge `dropId` into `keepId`: all references move to the kept interface. */
export function mergeInterfaces(d: P, keepId: Id, dropId: Id): void {
  if (!d.interfaces[keepId] || !d.interfaces[dropId]) throw new DomainError('Unknown interface.');
  if (keepId === dropId) return;
  for (const p of Object.values(d.ports)) if (p.interfaceId === dropId) p.interfaceId = keepId;
  for (const c of Object.values(d.connections)) if (c.interfaceId === dropId) c.interfaceId = keepId;
  delete d.interfaces[dropId];
  touch(d);
}

// ─────────────────────────── Connections ───────────────────────────

export interface ConnectInput {
  diagramId: Id;
  sourcePortId: Id;
  targetPortId: Id;
  /** Kind for a newly created interface when neither port has one. */
  defaultKind?: string;
}

/**
 * Connect two ports placed in the same diagram. The connection adopts the canonical
 * interface of its ports (propagating it to an unassigned side). If the two ports carry
 * different interfaces the connection is still created and flagged by validation.
 */
export function connectPorts(d: P, input: ConnectInput): Id {
  let src = requirePort(d, input.sourcePortId);
  let tgt = requirePort(d, input.targetPortId);
  if (src.id === tgt.id) throw new DomainError('Cannot connect a port to itself.');
  if (src.nodeId === tgt.nodeId) throw new DomainError('Cannot connect two ports of the same component.');
  // Normalise direction: data flows from an output to an input.
  if ((src.direction === 'in' && tgt.direction !== 'in') || (tgt.direction === 'out' && src.direction !== 'out')) [src, tgt] = [tgt, src];
  const sNode = requireNode(d, src.nodeId);
  const tNode = requireNode(d, tgt.nodeId);
  if (sNode.diagramId !== input.diagramId || tNode.diagramId !== input.diagramId)
    throw new DomainError('Both components must be placed in the same diagram. Use boundary ports to connect across levels.');
  const dup = Object.values(d.connections).find((c) => c.sourcePortId === src.id && c.targetPortId === tgt.id);
  if (dup) return dup.id;

  let interfaceId = src.interfaceId ?? tgt.interfaceId;
  if (!interfaceId) interfaceId = getOrCreateInterface(d, { name: src.name || tgt.name || 'interface', kind: input.defaultKind ?? 'data' });
  if (!src.interfaceId) src.interfaceId = interfaceId;
  if (!tgt.interfaceId) tgt.interfaceId = interfaceId;

  const conn: Connection = {
    id: idFn('conn'),
    diagramId: input.diagramId,
    sourceNodeId: src.nodeId,
    sourcePortId: src.id,
    targetNodeId: tgt.nodeId,
    targetPortId: tgt.id,
    interfaceId,
    label: '',
    metadata: {},
  };
  d.connections[conn.id] = conn;
  touch(d);
  return conn.id;
}

export function updateConnection(d: P, id: Id, patch: Partial<Pick<Connection, 'label' | 'metadata' | 'interfaceId'>>): void {
  const c = d.connections[id];
  if (!c) throw new DomainError('Unknown connection.');
  if (patch.interfaceId && !d.interfaces[patch.interfaceId]) throw new DomainError('Unknown interface.');
  Object.assign(c, patch);
  touch(d);
}

export function deleteConnections(d: P, ids: Id[]): void {
  for (const id of ids) delete d.connections[id];
  pruneRoutes(d);
  touch(d);
}

/** Re-attach one end of a connection to another port (connection editing). */
export function reconnect(d: P, id: Id, end: 'source' | 'target', portId: Id): void {
  const c = d.connections[id];
  if (!c) throw new DomainError('Unknown connection.');
  const port = requirePort(d, portId);
  const node = requireNode(d, port.nodeId);
  if (node.diagramId !== c.diagramId) throw new DomainError('Port is not in this diagram.');
  if (end === 'source') {
    c.sourcePortId = port.id;
    c.sourceNodeId = node.id;
  } else {
    c.targetPortId = port.id;
    c.targetNodeId = node.id;
  }
  if (!port.interfaceId && c.interfaceId) port.interfaceId = c.interfaceId;
  touch(d);
}

// ───────────────────────── Boundary bindings ─────────────────────────

/**
 * Bind a subsystem's public port to an internal component port inside its internal
 * diagram. Interfaces are propagated so both ports share one canonical interface.
 */
export function bindBoundaryPort(d: P, input: { diagramId: Id; boundaryPortId: Id; innerPortId: Id; defaultKind?: string }): Id {
  const dia = requireDiagram(d, input.diagramId);
  const bp = requirePort(d, input.boundaryPortId);
  const ip = requirePort(d, input.innerPortId);
  if (!dia.ownerNodeId || bp.nodeId !== dia.ownerNodeId) throw new DomainError('Boundary port must belong to the subsystem that owns this diagram.');
  const inner = requireNode(d, ip.nodeId);
  if (inner.diagramId !== dia.id) throw new DomainError('Inner port must belong to a component inside this diagram.');
  if (bp.direction !== 'inout' && ip.direction !== 'inout' && bp.direction !== ip.direction)
    throw new DomainError(
      bp.direction === 'out'
        ? 'A public output must be bound to an internal output (the producer).'
        : 'A public input must be bound to an internal input (the consumer).',
    );
  const dup = Object.values(d.boundaryBindings).find((b) => b.boundaryPortId === bp.id && b.innerPortId === ip.id);
  if (dup) return dup.id;
  let interfaceId = bp.interfaceId ?? ip.interfaceId;
  if (!interfaceId) interfaceId = getOrCreateInterface(d, { name: bp.name || ip.name, kind: input.defaultKind ?? 'data' });
  if (!bp.interfaceId) bp.interfaceId = interfaceId;
  if (!ip.interfaceId) ip.interfaceId = interfaceId;
  const binding: BoundaryBinding = { id: idFn('bind'), diagramId: dia.id, boundaryPortId: bp.id, innerPortId: ip.id };
  d.boundaryBindings[binding.id] = binding;
  touch(d);
  return binding.id;
}

export function deleteBindings(d: P, ids: Id[]): void {
  for (const id of ids) delete d.boundaryBindings[id];
  pruneRoutes(d);
  touch(d);
}

// ─────────────────────── Copy / paste / duplicate ───────────────────────

/** A self-contained subgraph that can be pasted into any diagram (ids are remapped). */
export interface Fragment {
  kind: 'hae-fragment';
  version: 1;
  rootNodeIds: Id[];
  nodes: ArchNode[];
  ports: Port[];
  connections: Connection[];
  bindings: BoundaryBinding[];
  diagrams: ArchitectureProject['diagrams'][string][];
  parameters: Parameter[];
  /** Interfaces referenced by copied ports, so pasting into another project keeps them. */
  interfaces: LogicalInterface[];
  /** Layout of root nodes in their source diagram. */
  rootLayout: Record<Id, NodeLayout>;
}

export function extractFragment(input: P, nodeIds: Id[]): Fragment {
  // Works on drafts too: take a plain snapshot first (structuredClone cannot clone proxies).
  const p: P = isDraft(input) ? current(input) : input;
  const roots = nodeIds.filter((id) => p.nodes[id]);
  const rootSet = new Set(roots);
  const nodeSet = new Set<Id>(roots);
  const diagrams: Fragment['diagrams'] = [];
  for (const id of roots) {
    const n = p.nodes[id];
    if (n.childDiagramId)
      for (const dia of getDescendantDiagramIds(p, n.childDiagramId)) {
        diagrams.push(structuredClone(p.diagrams[dia]));
        getNodesInDiagram(p, dia).forEach((x) => nodeSet.add(x.id));
      }
  }
  const diagramSet = new Set(diagrams.map((x) => x.id));
  const ports = Object.values(p.ports).filter((x) => nodeSet.has(x.nodeId));
  const portSet = new Set(ports.map((x) => x.id));
  const connections = Object.values(p.connections).filter(
    (c) => portSet.has(c.sourcePortId) && portSet.has(c.targetPortId) && (diagramSet.has(c.diagramId) || (rootSet.has(c.sourceNodeId) && rootSet.has(c.targetNodeId))),
  );
  const bindings = Object.values(p.boundaryBindings).filter((b) => diagramSet.has(b.diagramId));
  const ifaceIds = new Set(ports.map((x) => x.interfaceId).filter(Boolean) as Id[]);
  const rootLayout: Record<Id, NodeLayout> = {};
  for (const id of roots) {
    const n = p.nodes[id];
    const l = p.diagrams[n.diagramId]?.layout[id];
    if (l) rootLayout[id] = { ...l };
  }
  return structuredClone({
    kind: 'hae-fragment' as const,
    version: 1 as const,
    rootNodeIds: roots,
    nodes: [...nodeSet].map((id) => p.nodes[id]),
    ports,
    connections,
    bindings,
    diagrams,
    parameters: Object.values(p.parameters).filter((x) => nodeSet.has(x.ownerNodeId)),
    interfaces: [...ifaceIds].map((id) => p.interfaces[id]).filter(Boolean),
    rootLayout,
  });
}

/** Insert a fragment into `diagramId`. Returns the new ids of the fragment's root nodes. */
export function insertFragment(d: P, fragment: Fragment, diagramId: Id, offset: { x: number; y: number }): Id[] {
  requireDiagram(d, diagramId);
  const frag: Fragment = isDraft(fragment) ? current(fragment) : fragment;
  const map = new Map<Id, Id>();
  const remap = (id: Id, prefix: string) => {
    if (!map.has(id)) map.set(id, idFn(prefix));
    return map.get(id)!;
  };
  // Interfaces: reuse by id if present, else by name, else create.
  const ifaceMap = new Map<Id, Id>();
  for (const i of frag.interfaces) {
    if (d.interfaces[i.id]) ifaceMap.set(i.id, i.id);
    else {
      const byName = findInterfaceByName(d, i.name);
      if (byName) ifaceMap.set(i.id, byName.id);
      else {
        d.interfaces[i.id] = structuredClone(i);
        ifaceMap.set(i.id, i.id);
      }
    }
  }
  const mapIface = (id: Id | null) => (id ? (ifaceMap.get(id) ?? (d.interfaces[id] ? id : null)) : null);
  const rootSet = new Set(frag.rootNodeIds);
  for (const dia of frag.diagrams) remap(dia.id, 'dia');
  for (const n of frag.nodes) remap(n.id, 'node');
  for (const port of frag.ports) remap(port.id, 'port');

  for (const n of frag.nodes) {
    const copy: ArchNode = structuredClone(n);
    copy.id = map.get(n.id)!;
    copy.diagramId = rootSet.has(n.id) ? diagramId : map.get(n.diagramId)!;
    copy.childDiagramId = n.childDiagramId ? (map.get(n.childDiagramId) ?? null) : null;
    copy.profileIds = copy.profileIds.filter((pid) => d.profiles[pid]);
    d.nodes[copy.id] = copy;
  }
  for (const dia of frag.diagrams) {
    const nd = structuredClone(dia);
    nd.id = map.get(dia.id)!;
    nd.ownerNodeId = dia.ownerNodeId ? map.get(dia.ownerNodeId)! : null;
    nd.layout = Object.fromEntries(Object.entries(dia.layout).map(([k, v]) => [map.get(k) ?? k, v]));
    nd.boundaryLayout = Object.fromEntries(Object.entries(dia.boundaryLayout).filter(([k]) => map.has(k)).map(([k, v]) => [map.get(k)!, v]));
    nd.portSides = Object.fromEntries(Object.entries(dia.portSides ?? {}).filter(([k]) => map.has(k)).map(([k, v]) => [map.get(k)!, v]));
    nd.edgeRoutes = {}; // connection ids change on paste; routes are re-drawn by default
    d.diagrams[nd.id] = nd;
  }
  const target = d.diagrams[diagramId];
  for (const id of frag.rootNodeIds) {
    const l = frag.rootLayout[id] ?? { x: 0, y: 0, ...getNodeType(frag.nodes.find((n) => n.id === id)!.type).defaultSize };
    target.layout[map.get(id)!] = { ...l, x: l.x + offset.x, y: l.y + offset.y };
  }
  for (const port of frag.ports) {
    d.ports[map.get(port.id)!] = { ...structuredClone(port), id: map.get(port.id)!, nodeId: map.get(port.nodeId)!, interfaceId: mapIface(port.interfaceId) };
  }
  for (const c of frag.connections) {
    const id = idFn('conn');
    d.connections[id] = {
      ...structuredClone(c),
      id,
      diagramId: map.get(c.diagramId) ?? diagramId,
      sourceNodeId: map.get(c.sourceNodeId)!,
      sourcePortId: map.get(c.sourcePortId)!,
      targetNodeId: map.get(c.targetNodeId)!,
      targetPortId: map.get(c.targetPortId)!,
      interfaceId: mapIface(c.interfaceId),
    };
  }
  for (const b of frag.bindings) {
    const id = idFn('bind');
    d.boundaryBindings[id] = { id, diagramId: map.get(b.diagramId)!, boundaryPortId: map.get(b.boundaryPortId)!, innerPortId: map.get(b.innerPortId)! };
  }
  for (const prm of frag.parameters) {
    const id = idFn('param');
    d.parameters[id] = { ...structuredClone(prm), id, ownerNodeId: map.get(prm.ownerNodeId)! };
  }
  touch(d);
  return frag.rootNodeIds.map((id) => map.get(id)!);
}

export function duplicateNodes(d: P, nodeIds: Id[], offset = { x: 40, y: 40 }): Id[] {
  if (!nodeIds.length) return [];
  const diagramId = requireNode(d, nodeIds[0]).diagramId;
  const sameDiagram = nodeIds.filter((id) => d.nodes[id]?.diagramId === diagramId);
  return insertFragment(d, extractFragment(d, sameDiagram), diagramId, offset);
}

// ─────────────────────── Parameters / TF / profiles ───────────────────────

export function addParameter(d: P, ownerNodeId: Id, patch: Partial<Parameter> = {}): Id {
  requireNode(d, ownerNodeId);
  const prm = makeParameter({ ownerNodeId, name: patch.name ?? 'new_parameter', ...patch }, idFn);
  d.parameters[prm.id] = prm;
  touch(d);
  return prm.id;
}
export function updateParameter(d: P, id: Id, patch: Partial<Omit<Parameter, 'id'>>): void {
  const prm = d.parameters[id];
  if (!prm) throw new DomainError('Unknown parameter.');
  Object.assign(prm, patch);
  touch(d);
}
export function deleteParameter(d: P, id: Id): void {
  delete d.parameters[id];
  touch(d);
}

export function addTfRelation(d: P, patch: Partial<TfRelation> & Pick<TfRelation, 'parentFrame' | 'childFrame'>): Id {
  const tf = makeTfRelation(patch, idFn);
  d.tfRelations[tf.id] = tf;
  touch(d);
  return tf.id;
}
export function updateTfRelation(d: P, id: Id, patch: Partial<Omit<TfRelation, 'id'>>): void {
  const tf = d.tfRelations[id];
  if (!tf) throw new DomainError('Unknown TF relation.');
  Object.assign(tf, patch);
  touch(d);
}
export function deleteTfRelation(d: P, id: Id): void {
  delete d.tfRelations[id];
  touch(d);
}

export function addProfile(d: P, patch: Partial<ImplementationProfile> & Pick<ImplementationProfile, 'name' | 'kind'>): Id {
  const prof = makeProfile(patch, idFn);
  d.profiles[prof.id] = prof;
  touch(d);
  return prof.id;
}
export function updateProfile(d: P, id: Id, patch: Partial<Omit<ImplementationProfile, 'id'>>): void {
  const prof = d.profiles[id];
  if (!prof) throw new DomainError('Unknown profile.');
  Object.assign(prof, patch);
  touch(d);
}
/** Delete a profile and every reference to it. */
export function deleteProfile(d: P, id: Id): void {
  for (const n of Object.values(d.nodes)) n.profileIds = n.profileIds.filter((x) => x !== id);
  for (const prm of Object.values(d.parameters)) delete prm.profileValues[id];
  delete d.profiles[id];
  touch(d);
}

// ───────────────────────────── Templates ─────────────────────────────

export function saveNodeAsTemplate(d: P, nodeId: Id, name: string): Id {
  const n = requireNode(d, nodeId);
  const ports = Object.values(d.ports)
    .filter((p) => p.nodeId === nodeId)
    .sort((a, b) => a.order - b.order)
    .map((p) => {
      const i = p.interfaceId ? d.interfaces[p.interfaceId] : undefined;
      return { name: p.name, direction: p.direction, interfaceKind: i?.kind ?? 'data', dataType: i?.dataType ?? '' };
    });
  const t: ComponentTemplate = {
    id: idFn('tpl'),
    name,
    nodeType: n.type,
    description: n.shortDescription,
    defaults: {
      shortDescription: n.shortDescription,
      description: n.description,
      technologies: [...n.technologies],
      algorithms: [...n.algorithms],
      language: n.language,
      tags: [...n.tags],
      fields: structuredClone(n.fields),
    },
    ports,
  };
  d.templates[t.id] = t;
  touch(d);
  return t.id;
}

export function instantiateTemplate(d: P, templateId: Id, diagramId: Id, position: { x: number; y: number }): Id {
  const t = d.templates[templateId];
  if (!t) throw new DomainError('Unknown template.');
  const nodeId = addNode(d, { diagramId, type: t.nodeType, name: t.name, position, patch: structuredClone(t.defaults) as Partial<ArchNode>, ports: [] });
  // Template ports intentionally start without interfaces: the new instance is wired explicitly.
  for (const p of t.ports) addPort(d, nodeId, { name: p.name, direction: p.direction });
  return nodeId;
}

export function deleteTemplate(d: P, id: Id): void {
  delete d.templates[id];
  touch(d);
}
