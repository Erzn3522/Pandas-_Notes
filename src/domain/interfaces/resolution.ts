import type { ArchitectureProject, BoundaryBinding, Connection, Id, LogicalInterface, Port } from '../models/types';
import { projectIndex } from '../graph/projectIndex';
import { compareByName } from '../hierarchy/hierarchy';

/**
 * Cross-hierarchy interface resolution.
 *
 * A subsystem's public (boundary) port may be bound to one or more ports of components
 * inside its internal diagram. A connection between two subsystems therefore
 * *represents* the connections between the leaf components that actually produce and
 * consume the interface. Resolution follows explicit BoundaryBinding references
 * (never names) downward to leaves and upward to enclosing subsystems.
 */

export function bindingsOfBoundaryPort(p: ArchitectureProject, boundaryPortId: Id): BoundaryBinding[] {
  const ix = projectIndex(p);
  if (ix) return ix.bindingsByBoundaryPort.get(boundaryPortId)?.slice() ?? [];
  return Object.values(p.boundaryBindings)
    .filter((b) => b.boundaryPortId === boundaryPortId)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

export function bindingsOfInnerPort(p: ArchitectureProject, innerPortId: Id): BoundaryBinding[] {
  const ix = projectIndex(p);
  if (ix) return ix.bindingsByInnerPort.get(innerPortId)?.slice() ?? [];
  return Object.values(p.boundaryBindings)
    .filter((b) => b.innerPortId === innerPortId)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** A boundary port is "delegating" when it has bindings into the internal diagram. */
export function isDelegatingPort(p: ArchitectureProject, portId: Id): boolean {
  const ix = projectIndex(p);
  if (ix) return ix.delegating.has(portId);
  return Object.values(p.boundaryBindings).some((b) => b.boundaryPortId === portId);
}

/**
 * Resolve a port to the leaf ports that actually implement it.
 * A port without bindings resolves to itself.
 */
export function resolveDown(p: ArchitectureProject, portId: Id): Port[] {
  const out = new Map<Id, Port>();
  const seen = new Set<Id>();
  const visit = (id: Id) => {
    if (seen.has(id)) return;
    seen.add(id);
    const port = p.ports[id];
    if (!port) return;
    const bindings = bindingsOfBoundaryPort(p, id);
    if (!bindings.length) {
      out.set(id, port);
      return;
    }
    for (const b of bindings) visit(b.innerPortId);
  };
  visit(portId);
  return [...out.values()].sort((a, b) => compareByName(nodeNameOf(p, a), nodeNameOf(p, b)) || compareByName(a, b));
}

/** Chain of enclosing boundary ports that expose this port upward (innermost first). */
export function resolveUp(p: ArchitectureProject, portId: Id): Port[] {
  const out: Port[] = [];
  const seen = new Set<Id>([portId]);
  let frontier: Id[] = [portId];
  while (frontier.length) {
    const next: Id[] = [];
    for (const id of frontier) {
      for (const b of bindingsOfInnerPort(p, id)) {
        if (seen.has(b.boundaryPortId)) continue;
        seen.add(b.boundaryPortId);
        const bp = p.ports[b.boundaryPortId];
        if (bp) {
          out.push(bp);
          next.push(bp.id);
        }
      }
    }
    frontier = next;
  }
  return out;
}

function nodeNameOf(p: ArchitectureProject, port: Port): { name: string; id: string } {
  const n = p.nodes[port.nodeId];
  return { name: n?.name ?? '', id: n?.id ?? '' };
}

export function isProducerPort(port: Port): boolean {
  return port.direction === 'out' || port.direction === 'inout';
}
export function isConsumerPort(port: Port): boolean {
  return port.direction === 'in' || port.direction === 'inout';
}

export interface ResolvedConnection {
  connection: Connection;
  producers: Port[];
  consumers: Port[];
}

export function resolveConnection(p: ArchitectureProject, connectionId: Id): ResolvedConnection | null {
  const c = p.connections[connectionId];
  if (!c) return null;
  return { connection: c, producers: resolveDown(p, c.sourcePortId), consumers: resolveDown(p, c.targetPortId) };
}

export interface InterfaceUsage {
  iface: LogicalInterface;
  /** Every port referencing the interface (any level). */
  ports: Port[];
  /** Leaf (non-delegating) ports that provide the interface. */
  producers: Port[];
  /** Leaf (non-delegating) ports that consume the interface. */
  consumers: Port[];
  /** Boundary ports exposing the interface at higher abstraction levels. */
  boundaryPorts: Port[];
  connections: Connection[];
  bindings: BoundaryBinding[];
  /** Diagrams in which the interface is visible (as a connection, binding, or port). */
  diagramIds: Id[];
}

export function getInterfaceUsage(p: ArchitectureProject, interfaceId: Id): InterfaceUsage | null {
  const iface = p.interfaces[interfaceId];
  if (!iface) return null;
  const ports = Object.values(p.ports)
    .filter((x) => x.interfaceId === interfaceId)
    .sort((a, b) => compareByName(nodeNameOf(p, a), nodeNameOf(p, b)) || compareByName(a, b));
  const delegating = new Set(Object.values(p.boundaryBindings).map((b) => b.boundaryPortId));
  const leaves = ports.filter((x) => !delegating.has(x.id));
  const portIds = new Set(ports.map((x) => x.id));
  const connections = Object.values(p.connections)
    .filter((c) => c.interfaceId === interfaceId || portIds.has(c.sourcePortId) || portIds.has(c.targetPortId))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const bindings = Object.values(p.boundaryBindings)
    .filter((b) => portIds.has(b.boundaryPortId) || portIds.has(b.innerPortId))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const diagrams = new Set<Id>();
  connections.forEach((c) => diagrams.add(c.diagramId));
  bindings.forEach((b) => diagrams.add(b.diagramId));
  ports.forEach((x) => {
    const n = p.nodes[x.nodeId];
    if (n) diagrams.add(n.diagramId);
  });
  return {
    iface,
    ports,
    producers: leaves.filter(isProducerPort),
    consumers: leaves.filter(isConsumerPort),
    boundaryPorts: ports.filter((x) => delegating.has(x.id)),
    connections,
    bindings,
    diagramIds: [...diagrams].sort(),
  };
}

export interface ExternalPeer {
  connection: Connection;
  /** The port on the other side of the connection, one level up. */
  peerPort: Port;
  /** Leaf ports that peer resolves to. */
  resolved: Port[];
}

/**
 * For a boundary port of a subsystem, list what it is connected to *outside* the subsystem
 * (connections in the diagram that contains the subsystem). Used by boundary blocks to show
 * "from Sensor Processing" / "to Navigation" and to navigate to the external component.
 */
export function externalPeersOfPort(p: ArchitectureProject, portId: Id): ExternalPeer[] {
  const out: ExternalPeer[] = [];
  const ix = projectIndex(p);
  for (const c of ix ? (ix.connectionsByPort.get(portId) ?? []) : Object.values(p.connections)) {
    let peerId: Id | null = null;
    if (c.sourcePortId === portId) peerId = c.targetPortId;
    else if (c.targetPortId === portId) peerId = c.sourcePortId;
    if (!peerId) continue;
    const peerPort = p.ports[peerId];
    if (!peerPort) continue;
    out.push({ connection: c, peerPort, resolved: resolveDown(p, peerId) });
  }
  return out.sort((a, b) => (a.connection.id < b.connection.id ? -1 : 1));
}

/** Ports of `nodeId` that have an internal diagram but no binding: the subsystem boundary is unresolved. */
export function unresolvedBoundaryPorts(p: ArchitectureProject, nodeId: Id): Port[] {
  const n = p.nodes[nodeId];
  if (!n?.childDiagramId) return [];
  const hasInner = Object.values(p.nodes).some((x) => x.diagramId === n.childDiagramId);
  if (!hasInner) return [];
  return Object.values(p.ports).filter((port) => port.nodeId === nodeId && !isDelegatingPort(p, port.id));
}

/** Display label of a connection (label override or interface name). */
export function connectionLabel(p: ArchitectureProject, c: Connection): string {
  if (c.label) return c.label;
  if (c.interfaceId && p.interfaces[c.interfaceId]) return p.interfaces[c.interfaceId].name;
  const sp = p.ports[c.sourcePortId];
  return sp?.name ?? '';
}
