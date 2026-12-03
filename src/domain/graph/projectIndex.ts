import { isDraft } from 'immer';
import type { ArchNode, ArchitectureProject, BoundaryBinding, Connection, Id, Port, PortSide } from '../models/types';

/**
 * Lookup index over an immutable project, built once per project object and cached in a
 * WeakMap. Turns the hot "scan every port/connection" queries into O(1) lookups.
 *
 * Only frozen, non-draft projects are indexed: the store's projects come out of immer
 * `produce` (deeply frozen) or are frozen on load. Drafts and plain mutable objects (domain
 * operations in progress, tests, seed builders) return null so callers fall back to scanning
 * and can never see a stale index.
 */
export interface ProjectIndex {
  portsByNode: Map<Id, Port[]>;
  sideOf: Map<Id, PortSide>;
  rowIndex: Map<Id, number>;
  nodesByDiagram: Map<Id, ArchNode[]>;
  childCount: Map<Id, number>;
  connectionsByDiagram: Map<Id, Connection[]>;
  connectionsByPort: Map<Id, Connection[]>;
  bindingsByDiagram: Map<Id, BoundaryBinding[]>;
  bindingsByBoundaryPort: Map<Id, BoundaryBinding[]>;
  bindingsByInnerPort: Map<Id, BoundaryBinding[]>;
  delegating: Set<Id>;
}

const cache = new WeakMap<ArchitectureProject, ProjectIndex>();
const EMPTY: never[] = [];

export function compareName(a: { name: string; id: string }, b: { name: string; id: string }): number {
  const n = a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true });
  return n !== 0 ? n : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function push<K, V>(m: Map<K, V[]>, k: K, v: V) {
  const arr = m.get(k);
  if (arr) arr.push(v);
  else m.set(k, [v]);
}

/** Cached index for an immutable project, or null when the project may still change. */
export function projectIndex(p: ArchitectureProject): ProjectIndex | null {
  if (isDraft(p) || !Object.isFrozen(p)) return null;
  let ix = cache.get(p);
  if (!ix) {
    ix = buildIndex(p);
    cache.set(p, ix);
  }
  return ix;
}

export function buildIndex(p: ArchitectureProject): ProjectIndex {
  const portsByNode = new Map<Id, Port[]>();
  for (const port of Object.values(p.ports)) push(portsByNode, port.nodeId, port);
  for (const arr of portsByNode.values()) arr.sort((a, b) => a.order - b.order || compareName(a, b));

  const sideOf = new Map<Id, PortSide>();
  const rowIndex = new Map<Id, number>();
  for (const [nodeId, ports] of portsByNode) {
    const n = p.nodes[nodeId];
    const overrides = n ? p.diagrams[n.diagramId]?.portSides : undefined;
    const sides = { left: [] as Port[], right: [] as Port[] };
    for (const port of ports) {
      const side: PortSide = overrides?.[port.id] ?? (port.direction === 'in' ? 'left' : 'right');
      sideOf.set(port.id, side);
      sides[side].push(port);
    }
    // Row order within a side: order, then name, then id (matches geometry.portRowIndex).
    for (const list of [sides.left, sides.right]) {
      list.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
      list.forEach((port, i) => rowIndex.set(port.id, i));
    }
  }

  const nodesByDiagram = new Map<Id, ArchNode[]>();
  const childCount = new Map<Id, number>();
  for (const n of Object.values(p.nodes)) {
    push(nodesByDiagram, n.diagramId, n);
    const owner = p.diagrams[n.diagramId]?.ownerNodeId;
    if (owner) childCount.set(owner, (childCount.get(owner) ?? 0) + 1);
  }
  for (const arr of nodesByDiagram.values()) arr.sort(compareName);

  const connectionsByDiagram = new Map<Id, Connection[]>();
  const connectionsByPort = new Map<Id, Connection[]>();
  for (const c of Object.values(p.connections)) {
    push(connectionsByDiagram, c.diagramId, c);
    push(connectionsByPort, c.sourcePortId, c);
    if (c.targetPortId !== c.sourcePortId) push(connectionsByPort, c.targetPortId, c);
  }
  for (const arr of connectionsByPort.values()) arr.sort(byId);

  const bindingsByDiagram = new Map<Id, BoundaryBinding[]>();
  const bindingsByBoundaryPort = new Map<Id, BoundaryBinding[]>();
  const bindingsByInnerPort = new Map<Id, BoundaryBinding[]>();
  const delegating = new Set<Id>();
  for (const b of Object.values(p.boundaryBindings)) {
    push(bindingsByDiagram, b.diagramId, b);
    push(bindingsByBoundaryPort, b.boundaryPortId, b);
    push(bindingsByInnerPort, b.innerPortId, b);
    delegating.add(b.boundaryPortId);
  }
  for (const arr of bindingsByBoundaryPort.values()) arr.sort(byId);
  for (const arr of bindingsByInnerPort.values()) arr.sort(byId);

  return { portsByNode, sideOf, rowIndex, nodesByDiagram, childCount, connectionsByDiagram, connectionsByPort, bindingsByDiagram, bindingsByBoundaryPort, bindingsByInnerPort, delegating };
}

export const emptyList = <T,>(): T[] => EMPTY as T[];
