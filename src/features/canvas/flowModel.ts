import type { Edge, Node } from '@xyflow/react';
import { projectIndex } from '@/domain/graph/projectIndex';
import { bundleConnections, bundleLabel } from '@/domain/graph/bundles';
import type { ArchNode, ArchitectureProject, EdgeRoute, Id, PortDirection, PortSide } from '@/domain/models/types';
import { getNodesInDiagram, getPortsOfNode } from '@/domain/hierarchy/hierarchy';
import { getInterfaceKind, getNodeType, type NodeTypeDef } from '@/domain/registry/registry';
import { BOUNDARY_SIZE, effectiveLayout, portSide } from '@/domain/graph/geometry';
import { bindingsOfBoundaryPort, connectionLabel, externalPeersOfPort, isDelegatingPort } from '@/domain/interfaces/resolution';
import { activeNodeIds } from '@/domain/profiles/profiles';
import type { ValidationIssue } from '@/domain/validation/validation';
import type { Selection } from '@/state/store';

/**
 * Projection of the canonical model onto React Flow nodes/edges for ONE diagram.
 * React Flow state is derived and disposable; edits go back through domain operations.
 */

export interface PortView {
  id: Id;
  name: string;
  direction: PortDirection;
  side: PortSide;
  ifaceName: string | null;
  ifaceKind: string | null;
  dataType: string;
  accent: string;
  /** Boundary port of a decomposed node that is not bound to any inner component. */
  unresolved: boolean;
  delegated: boolean;
}

export interface ArchNodeData extends Record<string, unknown> {
  node: ArchNode;
  def: NodeTypeDef;
  ports: PortView[];
  childCount: number;
  hasChildDiagram: boolean;
  issue: 'error' | 'warning' | null;
  profileNames: string[];
  dimmed: boolean;
  /** Exactly this node is selected (shows the node toolbar). */
  singleSelected: boolean;
}

export interface BoundaryNodeData extends Record<string, unknown> {
  portId: Id;
  ownerNodeId: Id;
  name: string;
  direction: PortDirection;
  ifaceName: string | null;
  ifaceKind: string | null;
  dataType: string;
  peers: Array<{ nodeId: Id; name: string }>;
  boundCount: number;
}

export interface InterfaceEdgeData extends Record<string, unknown> {
  connectionId: Id;
  label: string;
  kind: string;
  issue: 'error' | 'warning' | null;
  dimmed: boolean;
  labelMode: 'auto' | 'always' | 'never';
  diagramId: Id;
  route: EdgeRoute | null;
  /** For bundled lines: the member connection ids (selecting the line selects them). */
  members?: Id[];
  tooltip?: string;
}

export interface BindingEdgeData extends Record<string, unknown> {
  bindingId: Id;
  dimmed: boolean;
  diagramId: Id;
  route: EdgeRoute | null;
  issue: 'error' | 'warning' | null;
}

export type ArchFlowNode = Node<ArchNodeData, 'arch'>;
export type BoundaryFlowNode = Node<BoundaryNodeData, 'boundary'>;
export type FlowNode = ArchFlowNode | BoundaryFlowNode;

export const boundaryNodeId = (portId: Id) => `boundary:${portId}`;
export const bindingEdgeId = (bindingId: Id) => `bind:${bindingId}`;
export const BOUNDARY_HANDLE = 'b';

export interface IssueIndex {
  byNode: Map<Id, 'error' | 'warning'>;
  byConnection: Map<Id, 'error' | 'warning'>;
  byBinding: Map<Id, 'error' | 'warning'>;
  byPort: Map<Id, 'error' | 'warning'>;
}

export function indexIssues(p: ArchitectureProject, issues: ValidationIssue[]): IssueIndex {
  const idx: IssueIndex = { byNode: new Map(), byConnection: new Map(), byBinding: new Map(), byPort: new Map() };
  const put = (m: Map<Id, 'error' | 'warning'>, id: Id, sev: ValidationIssue['severity']) => {
    if (sev === 'info') return;
    if (m.get(id) !== 'error') m.set(id, sev);
  };
  for (const i of issues) {
    const { kind, id } = i.target;
    if (kind === 'node') put(idx.byNode, id, i.severity);
    else if (kind === 'connection') put(idx.byConnection, id, i.severity);
    else if (kind === 'binding') put(idx.byBinding, id, i.severity);
    else if (kind === 'port') {
      put(idx.byPort, id, i.severity);
      const port = p.ports[id];
      if (port) put(idx.byNode, port.nodeId, i.severity);
    }
  }
  return idx;
}

export function buildFlow(
  p: ArchitectureProject,
  diagramId: Id,
  selection: Selection,
  activeProfileId: Id | null,
  issues: IssueIndex,
  opts: { edgeLabels: 'auto' | 'always' | 'never'; bundle?: boolean },
): { nodes: FlowNode[]; edges: Edge[] } {
  const dia = p.diagrams[diagramId];
  if (!dia) return { nodes: [], edges: [] };
  const active = activeProfileId ? activeNodeIds(p, activeProfileId) : null;
  const focus = computeFocus(p, diagramId, selection);
  /** Outside the current focus (selection + direct neighbours) → shown semi-transparent. */
  const unfocusedNode = (flowId: string) => !!focus && !focus.nodes.has(flowId);
  const unfocusedEdge = (flowId: string) => !!focus && !focus.edges.has(flowId);
  const selNodes = new Set(selection.nodeIds);
  const selEdges = new Set(selection.edgeIds);
  const selBindings = new Set(selection.bindingIds);
  const nodes: FlowNode[] = [];
  const ix = projectIndex(p);
  const childCounts = ix?.childCount ?? new Map<Id, number>();
  if (!ix)
    for (const n of Object.values(p.nodes)) {
      const owner = p.diagrams[n.diagramId]?.ownerNodeId;
      if (owner) childCounts.set(owner, (childCounts.get(owner) ?? 0) + 1);
    }

  for (const n of getNodesInDiagram(p, diagramId)) {
    const l = effectiveLayout(p, diagramId, n.id);
    if (!l) continue;
    const def = getNodeType(n.type);
    const childCount = childCounts.get(n.id) ?? 0;
    const ports: PortView[] = getPortsOfNode(p, n.id).map((port) => {
      const iface = port.interfaceId ? p.interfaces[port.interfaceId] : undefined;
      const delegated = isDelegatingPort(p, port.id);
      return {
        id: port.id,
        name: port.name,
        direction: port.direction,
        side: portSide(p, port),
        ifaceName: iface?.name ?? null,
        ifaceKind: iface?.kind ?? null,
        dataType: iface?.dataType ?? '',
        accent: iface ? getInterfaceKind(iface.kind).edge.accent : 'slate',
        delegated,
        unresolved: childCount > 0 && !delegated,
      };
    });
    const dimmed = (active ? !active.has(n.id) : false) || unfocusedNode(n.id);
    nodes.push({
      id: n.id,
      type: 'arch',
      position: { x: l.x, y: l.y },
      width: l.width,
      height: l.height,
      selected: selNodes.has(n.id),
      zIndex: def.shape === 'group' ? -1 : 0,
      className: dimmed ? 'dimmed' : undefined,
      dragHandle: undefined,
      data: {
        node: n,
        def,
        ports,
        childCount,
        hasChildDiagram: !!n.childDiagramId,
        issue: issues.byNode.get(n.id) ?? null,
        profileNames: n.profileIds.map((id) => p.profiles[id]?.name ?? '?'),
        dimmed,
        singleSelected: selection.nodeIds.length === 1 && selNodes.has(n.id),
      },
    });
  }

  // Boundary blocks for the public ports of the diagram owner.
  if (dia.ownerNodeId) {
    for (const port of getPortsOfNode(p, dia.ownerNodeId)) {
      const pos = dia.boundaryLayout[port.id];
      if (!pos) continue;
      const iface = port.interfaceId ? p.interfaces[port.interfaceId] : undefined;
      const peers = new Map<Id, string>();
      for (const peer of externalPeersOfPort(p, port.id)) {
        const pn = p.nodes[peer.peerPort.nodeId];
        if (pn) peers.set(pn.id, pn.name);
      }
      nodes.push({
        id: boundaryNodeId(port.id),
        type: 'boundary',
        position: pos,
        width: BOUNDARY_SIZE.width,
        height: BOUNDARY_SIZE.height,
        selected: selection.boundaryPortId === port.id,
        className: unfocusedNode(boundaryNodeId(port.id)) ? 'dimmed' : undefined,
        data: {
          portId: port.id,
          ownerNodeId: dia.ownerNodeId,
          name: port.name,
          direction: port.direction,
          ifaceName: iface?.name ?? null,
          ifaceKind: iface?.kind ?? null,
          dataType: iface?.dataType ?? '',
          peers: [...peers.entries()].map(([nodeId, name]) => ({ nodeId, name })),
          boundCount: bindingsOfBoundaryPort(p, port.id).length,
        },
      });
    }
  }

  const edges: Edge[] = [];
  const bundled = new Set<Id>();
  if (opts.bundle) {
    for (const b of bundleConnections(p, diagramId).bundles) {
      b.connectionIds.forEach((id) => bundled.add(id));
      const kinds = Object.keys(b.kinds);
      const memberIssues = b.connectionIds.map((id) => issues.byConnection.get(id)).filter(Boolean);
      edges.push({
        id: b.id,
        type: 'iface',
        source: b.sourceNodeId,
        sourceHandle: `bundle-${b.sourceSide === 'left' ? 'l' : 'r'}`,
        target: b.targetNodeId,
        targetHandle: `bundle-${b.targetSide === 'left' ? 'l' : 'r'}`,
        selected: b.connectionIds.every((id) => selEdges.has(id)),
        reconnectable: false,
        data: {
          connectionId: b.id,
          label: bundleLabel(b, (k) => getInterfaceKind(k).label),
          kind: kinds.length === 1 ? kinds[0] : 'data',
          issue: memberIssues.includes('error') ? 'error' : memberIssues.length ? 'warning' : null,
          dimmed: (active ? !active.has(b.sourceNodeId) || !active.has(b.targetNodeId) : false) || (!!focus && !b.connectionIds.some((id) => focus.edges.has(id))),
          labelMode: opts.edgeLabels,
          diagramId,
          route: dia.edgeRoutes?.[b.id] ?? null,
          members: b.connectionIds,
          tooltip: b.connectionIds.map((id) => connectionLabel(p, p.connections[id])).join('\n'),
        } satisfies InterfaceEdgeData,
      });
    }
  }
  for (const c of ix ? (ix.connectionsByDiagram.get(diagramId) ?? []) : Object.values(p.connections)) {
    if (c.diagramId !== diagramId || !p.nodes[c.sourceNodeId] || !p.nodes[c.targetNodeId] || bundled.has(c.id)) continue;
    const kind = c.interfaceId ? (p.interfaces[c.interfaceId]?.kind ?? 'data') : 'data';
    edges.push({
      id: c.id,
      type: 'iface',
      source: c.sourceNodeId,
      sourceHandle: c.sourcePortId,
      target: c.targetNodeId,
      targetHandle: c.targetPortId,
      selected: selEdges.has(c.id),
      reconnectable: true,
      data: {
        connectionId: c.id,
        label: connectionLabel(p, c),
        kind,
        issue: issues.byConnection.get(c.id) ?? null,
        dimmed: (active ? !active.has(c.sourceNodeId) || !active.has(c.targetNodeId) : false) || unfocusedEdge(c.id),
        labelMode: opts.edgeLabels,
        diagramId,
        route: dia.edgeRoutes?.[c.id] ?? null,
      } satisfies InterfaceEdgeData,
    });
  }
  for (const b of ix ? (ix.bindingsByDiagram.get(diagramId) ?? []) : Object.values(p.boundaryBindings)) {
    if (b.diagramId !== diagramId) continue;
    const bp = p.ports[b.boundaryPortId];
    const ip = p.ports[b.innerPortId];
    if (!bp || !ip || !p.nodes[ip.nodeId] || !dia.boundaryLayout[bp.id]) continue;
    const isIn = bp.direction === 'in';
    edges.push({
      id: bindingEdgeId(b.id),
      type: 'binding',
      source: isIn ? boundaryNodeId(bp.id) : ip.nodeId,
      sourceHandle: isIn ? BOUNDARY_HANDLE : ip.id,
      target: isIn ? ip.nodeId : boundaryNodeId(bp.id),
      targetHandle: isIn ? ip.id : BOUNDARY_HANDLE,
      selected: selBindings.has(b.id),
      data: { bindingId: b.id, diagramId, route: dia.edgeRoutes?.[b.id] ?? null, issue: issues.byBinding.get(b.id) ?? null, dimmed: unfocusedEdge(bindingEdgeId(b.id)) } satisfies BindingEdgeData,
    });
  }
  return { nodes, edges };
}

/**
 * Focus set for "highlight connections" mode: the selected components / connections plus
 * everything directly connected to them in this diagram (flow ids). Null = nothing selected.
 */
export function computeFocus(p: ArchitectureProject, diagramId: Id, selection: Selection): { nodes: Set<string>; edges: Set<string> } | null {
  const nodes = new Set<string>();
  const edges = new Set<string>();
  const seedNodes = new Set<string>(selection.nodeIds);
  if (selection.boundaryPortId) seedNodes.add(boundaryNodeId(selection.boundaryPortId));
  const seedEdges = new Set<string>([...selection.edgeIds, ...selection.bindingIds.map(bindingEdgeId)]);
  if (!seedNodes.size && !seedEdges.size) return null;
  const links: Array<{ id: string; a: string; b: string }> = [];
  const ix = projectIndex(p);
  for (const c of ix ? (ix.connectionsByDiagram.get(diagramId) ?? []) : Object.values(p.connections)) if (c.diagramId === diagramId) links.push({ id: c.id, a: c.sourceNodeId, b: c.targetNodeId });
  for (const b of ix ? (ix.bindingsByDiagram.get(diagramId) ?? []) : Object.values(p.boundaryBindings)) {
    if (b.diagramId !== diagramId) continue;
    const ip = p.ports[b.innerPortId];
    if (ip) links.push({ id: bindingEdgeId(b.id), a: boundaryNodeId(b.boundaryPortId), b: ip.nodeId });
  }
  seedNodes.forEach((n) => nodes.add(n));
  for (const l of links) {
    if (seedEdges.has(l.id) || seedNodes.has(l.a) || seedNodes.has(l.b)) {
      edges.add(l.id);
      nodes.add(l.a);
      nodes.add(l.b);
    }
  }
  return { nodes, edges };
}
