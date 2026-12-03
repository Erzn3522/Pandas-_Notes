import type { ArchNode, ArchitectureProject, Diagram, Id, Port } from '../models/types';
import { compareName as compareByName, projectIndex } from '../graph/projectIndex';

/**
 * Hierarchy traversal. The hierarchy is a tree by construction:
 *   diagram --contains--> node (node.diagramId)
 *   node --implements as--> child diagram (node.childDiagramId / diagram.ownerNodeId)
 * Every function here is defensive against corrupted (cyclic) data and never loops forever.
 */

export { compareName as compareByName } from '../graph/projectIndex';

export function getDiagram(p: ArchitectureProject, diagramId: Id): Diagram | undefined {
  return p.diagrams[diagramId];
}

export function getDiagramOwner(p: ArchitectureProject, diagramId: Id): ArchNode | null {
  const d = p.diagrams[diagramId];
  return d?.ownerNodeId ? (p.nodes[d.ownerNodeId] ?? null) : null;
}

/** Diagram containing the owner of `diagramId`, or null for the root. */
export function getParentDiagramId(p: ArchitectureProject, diagramId: Id): Id | null {
  const owner = getDiagramOwner(p, diagramId);
  return owner ? owner.diagramId : null;
}

/** Nodes placed in a diagram, sorted deterministically by name then id. */
export function getNodesInDiagram(p: ArchitectureProject, diagramId: Id): ArchNode[] {
  const ix = projectIndex(p);
  if (ix) return ix.nodesByDiagram.get(diagramId)?.slice() ?? [];
  return Object.values(p.nodes)
    .filter((n) => n.diagramId === diagramId)
    .sort(compareByName);
}

export function getChildNodes(p: ArchitectureProject, nodeId: Id): ArchNode[] {
  const n = p.nodes[nodeId];
  return n?.childDiagramId ? getNodesInDiagram(p, n.childDiagramId) : [];
}

export function getPortsOfNode(p: ArchitectureProject, nodeId: Id): Port[] {
  const ix = projectIndex(p);
  if (ix) return ix.portsByNode.get(nodeId)?.slice() ?? [];
  return Object.values(p.ports)
    .filter((port) => port.nodeId === nodeId)
    .sort((a, b) => a.order - b.order || compareByName(a, b));
}

export interface PathEntry {
  diagramId: Id;
  /** Owner node of this diagram (null for the root). */
  node: ArchNode | null;
}

/** Root-first path to the given diagram. Returns [] for unknown diagrams. Cycle-safe. */
export function getDiagramPath(p: ArchitectureProject, diagramId: Id): PathEntry[] {
  const path: PathEntry[] = [];
  const seen = new Set<Id>();
  let current: Id | null = diagramId;
  while (current && p.diagrams[current] && !seen.has(current)) {
    seen.add(current);
    const owner = getDiagramOwner(p, current);
    path.unshift({ diagramId: current, node: owner });
    current = owner ? owner.diagramId : null;
  }
  return path;
}

/** Depth of a diagram: root = 0. */
export function getDiagramDepth(p: ArchitectureProject, diagramId: Id): number {
  return Math.max(0, getDiagramPath(p, diagramId).length - 1);
}

/** All diagrams below (and including) `diagramId`, depth-first, deterministic. */
export function getDescendantDiagramIds(p: ArchitectureProject, diagramId: Id): Id[] {
  const out: Id[] = [];
  const seen = new Set<Id>();
  const visit = (id: Id) => {
    if (seen.has(id) || !p.diagrams[id]) return;
    seen.add(id);
    out.push(id);
    for (const n of getNodesInDiagram(p, id)) if (n.childDiagramId) visit(n.childDiagramId);
  };
  visit(diagramId);
  return out;
}

/** All nodes in the subtree of a node (excluding the node itself). */
export function getDescendantNodeIds(p: ArchitectureProject, nodeId: Id): Id[] {
  const n = p.nodes[nodeId];
  if (!n?.childDiagramId) return [];
  return getDescendantDiagramIds(p, n.childDiagramId).flatMap((d) => getNodesInDiagram(p, d).map((x) => x.id));
}

/** True when `diagramId` lies inside the implementation subtree of `nodeId`. */
export function isDiagramInsideNode(p: ArchitectureProject, diagramId: Id, nodeId: Id): boolean {
  return getDiagramPath(p, diagramId).some((e) => e.node?.id === nodeId);
}

/** Moving a node into its own subtree would create a cyclic parent-child relationship. */
export function canMoveNodeToDiagram(p: ArchitectureProject, nodeId: Id, targetDiagramId: Id): boolean {
  if (!p.nodes[nodeId] || !p.diagrams[targetDiagramId]) return false;
  return !isDiagramInsideNode(p, targetDiagramId, nodeId);
}

/** Dotted architecture path for display, e.g. "Robot / Localization / Local EKF". */
export function formatDiagramPath(p: ArchitectureProject, diagramId: Id, rootLabel?: string): string {
  return getDiagramPath(p, diagramId)
    .map((e) => (e.node ? e.node.name : (rootLabel ?? p.metadata.name)))
    .join(' / ');
}

export interface TreeItem {
  node: ArchNode;
  depth: number;
  children: TreeItem[];
}

/** Hierarchy tree (nodes only). Cycle-safe. */
export function buildTree(p: ArchitectureProject, diagramId: Id = p.rootDiagramId): TreeItem[] {
  const seen = new Set<Id>();
  const build = (dId: Id, depth: number): TreeItem[] => {
    if (seen.has(dId)) return [];
    seen.add(dId);
    return getNodesInDiagram(p, dId).map((node) => ({
      node,
      depth,
      children: node.childDiagramId ? build(node.childDiagramId, depth + 1) : [],
    }));
  };
  return build(diagramId, 0);
}

/** Detect cycles in the diagram/node ownership graph. Returns diagram ids participating in a cycle. */
export function findHierarchyCycles(p: ArchitectureProject): Id[] {
  const bad = new Set<Id>();
  for (const id of Object.keys(p.diagrams)) {
    const seen = new Set<Id>();
    let current: Id | null = id;
    while (current) {
      if (seen.has(current)) {
        seen.forEach((s) => bad.add(s));
        break;
      }
      seen.add(current);
      const owner = getDiagramOwner(p, current);
      current = owner ? owner.diagramId : null;
    }
  }
  return [...bad].sort();
}
