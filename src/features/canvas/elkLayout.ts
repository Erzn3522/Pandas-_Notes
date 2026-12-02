import ELK from 'elkjs/lib/elk.bundled.js';
import type { ElkExtendedEdge, ElkNode, ElkPort } from 'elkjs/lib/elk-api';
import type { ArchitectureProject, Id } from '@/domain/models/types';
import { getNodesInDiagram, getPortsOfNode } from '@/domain/hierarchy/hierarchy';
import { getNodeType } from '@/domain/registry/registry';
import { BOUNDARY_SIZE, effectiveLayout, portOffsetY, portRowIndex, portSide } from '@/domain/graph/geometry';

/**
 * Automatic graph layout with ELK (layered, port-aware). Runs asynchronously; the result
 * is applied to the diagram layout as a single undoable edit. Groups and notes keep their
 * manual positions.
 */
const elk = new ELK();

export interface ElkResult {
  nodes: Record<Id, { x: number; y: number }>;
  boundary: Record<Id, { x: number; y: number }>;
}

export async function elkLayoutDiagram(p: ArchitectureProject, diagramId: Id, direction: 'RIGHT' | 'DOWN' = 'RIGHT'): Promise<ElkResult> {
  const dia = p.diagrams[diagramId];
  const nodes = getNodesInDiagram(p, diagramId).filter((n) => !['group', 'note'].includes(getNodeType(n.type).shape));
  const children: ElkNode[] = [];
  const known = new Set<string>();
  for (const n of nodes) {
    const l = effectiveLayout(p, diagramId, n.id)!;
    const ports: ElkPort[] = getPortsOfNode(p, n.id).map((port) => {
      known.add(port.id);
      const left = portSide(p, port) === 'left';
      return {
        id: port.id,
        width: 6,
        height: 6,
        x: left ? -3 : l.width - 3,
        y: portOffsetY(portRowIndex(p, port)) - 3,
        layoutOptions: { 'elk.port.side': left ? 'WEST' : 'EAST' },
      };
    });
    children.push({ id: n.id, width: l.width, height: l.height, ports, layoutOptions: { 'elk.portConstraints': 'FIXED_POS' } });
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
      ports: [{ id: portId, width: 6, height: 6, x: isIn ? BOUNDARY_SIZE.width - 3 : -3, y: BOUNDARY_SIZE.height / 2 - 3, layoutOptions: { 'elk.port.side': isIn ? 'EAST' : 'WEST' } }],
      layoutOptions: {
        'elk.portConstraints': 'FIXED_POS',
        'elk.layered.layering.layerConstraint': isIn ? 'FIRST' : 'LAST',
      },
    });
  }
  const edges: ElkExtendedEdge[] = [];
  for (const c of Object.values(p.connections)) {
    if (c.diagramId !== diagramId || !known.has(c.sourcePortId) || !known.has(c.targetPortId)) continue;
    edges.push({ id: c.id, sources: [c.sourcePortId], targets: [c.targetPortId] });
  }
  for (const b of Object.values(p.boundaryBindings)) {
    if (b.diagramId !== diagramId || !known.has(b.innerPortId) || !known.has(`b:${b.boundaryPortId}`)) continue;
    const isIn = p.ports[b.boundaryPortId]?.direction === 'in';
    edges.push({ id: b.id, sources: [isIn ? `b:${b.boundaryPortId}` : b.innerPortId], targets: [isIn ? b.innerPortId : `b:${b.boundaryPortId}`] });
  }
  const graph: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': direction,
      'elk.layered.spacing.nodeNodeBetweenLayers': '110',
      'elk.spacing.nodeNode': '36',
      'elk.layered.spacing.edgeNodeBetweenLayers': '30',
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
      'elk.separateConnectedComponents': 'true',
      'elk.spacing.componentComponent': '80',
    },
    children,
    edges,
  };
  const res = await elk.layout(graph);
  const out: ElkResult = { nodes: {}, boundary: {} };
  for (const c of res.children ?? []) {
    const pos = { x: Math.round(c.x ?? 0), y: Math.round(c.y ?? 0) };
    if (c.id.startsWith('boundary:')) out.boundary[c.id.slice('boundary:'.length)] = pos;
    else out.nodes[c.id] = pos;
  }
  return out;
}
