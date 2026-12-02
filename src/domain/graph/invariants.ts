import type { ArchitectureProject } from '../models/types';
import { findHierarchyCycles } from '../hierarchy/hierarchy';

/**
 * Structural invariants of the canonical model. `fatal` issues make the hierarchy
 * unusable (the project is rejected on import); non-fatal issues are reported by the
 * validation panel so the user can repair them — nothing is silently discarded.
 */
export interface InvariantIssue {
  fatal: boolean;
  code: string;
  message: string;
  entityId: string;
}

export function checkInvariants(p: ArchitectureProject): InvariantIssue[] {
  const issues: InvariantIssue[] = [];
  const add = (fatal: boolean, code: string, entityId: string, message: string) =>
    issues.push({ fatal, code, entityId, message });

  const root = p.diagrams[p.rootDiagramId];
  if (!root) add(true, 'root.missing', p.rootDiagramId, `Root diagram "${p.rootDiagramId}" does not exist.`);
  else if (root.ownerNodeId !== null) add(true, 'root.owned', root.id, 'The root diagram must not have an owner node.');

  for (const d of Object.values(p.diagrams)) {
    if (d.id === p.rootDiagramId) continue;
    if (!d.ownerNodeId) {
      add(false, 'diagram.orphan', d.id, `Diagram ${d.id} has no owner node and is unreachable.`);
      continue;
    }
    const owner = p.nodes[d.ownerNodeId];
    if (!owner) add(true, 'diagram.ownerMissing', d.id, `Diagram ${d.id} references missing owner node ${d.ownerNodeId}.`);
    else if (owner.childDiagramId !== d.id)
      add(true, 'diagram.ownerMismatch', d.id, `Diagram ${d.id} owner "${owner.name}" does not reference it as its internal diagram.`);
  }

  for (const n of Object.values(p.nodes)) {
    if (!p.diagrams[n.diagramId]) add(true, 'node.diagramMissing', n.id, `Node "${n.name}" is placed in missing diagram ${n.diagramId}.`);
    if (n.childDiagramId) {
      const cd = p.diagrams[n.childDiagramId];
      if (!cd) add(false, 'node.childDiagramMissing', n.id, `Node "${n.name}" references missing internal diagram ${n.childDiagramId}.`);
      else if (cd.ownerNodeId !== n.id) add(true, 'node.childDiagramMismatch', n.id, `Internal diagram of "${n.name}" belongs to another node.`);
    }
  }

  for (const id of findHierarchyCycles(p)) add(true, 'hierarchy.cycle', id, `Diagram ${id} is part of a cyclic parent-child relationship.`);

  for (const port of Object.values(p.ports)) {
    if (!p.nodes[port.nodeId]) add(false, 'port.nodeMissing', port.id, `Port "${port.name}" references missing node ${port.nodeId}.`);
    if (port.interfaceId && !p.interfaces[port.interfaceId])
      add(false, 'port.interfaceMissing', port.id, `Port "${port.name}" references missing interface ${port.interfaceId}.`);
  }

  for (const c of Object.values(p.connections)) {
    const sp = p.ports[c.sourcePortId];
    const tp = p.ports[c.targetPortId];
    if (!p.diagrams[c.diagramId]) add(false, 'connection.diagramMissing', c.id, `Connection ${c.id} is in a missing diagram.`);
    if (!sp) add(false, 'connection.sourcePortMissing', c.id, `Connection ${c.id} references missing source port.`);
    if (!tp) add(false, 'connection.targetPortMissing', c.id, `Connection ${c.id} references missing target port.`);
    if (sp && sp.nodeId !== c.sourceNodeId) add(false, 'connection.sourceNodeMismatch', c.id, `Connection ${c.id} source port belongs to another node.`);
    if (tp && tp.nodeId !== c.targetNodeId) add(false, 'connection.targetNodeMismatch', c.id, `Connection ${c.id} target port belongs to another node.`);
    if (c.interfaceId && !p.interfaces[c.interfaceId]) add(false, 'connection.interfaceMissing', c.id, `Connection ${c.id} references a missing interface.`);
  }

  for (const b of Object.values(p.boundaryBindings)) {
    const d = p.diagrams[b.diagramId];
    const bp = p.ports[b.boundaryPortId];
    const ip = p.ports[b.innerPortId];
    if (!d) add(false, 'binding.diagramMissing', b.id, `Boundary binding ${b.id} is in a missing diagram.`);
    if (!bp) add(false, 'binding.boundaryPortMissing', b.id, `Boundary binding ${b.id} references a missing boundary port.`);
    if (!ip) add(false, 'binding.innerPortMissing', b.id, `Boundary binding ${b.id} references a missing inner port.`);
    if (d && bp && bp.nodeId !== d.ownerNodeId)
      add(false, 'binding.notOwnerPort', b.id, `Boundary binding ${b.id} boundary port is not a port of the diagram owner.`);
    if (d && ip && p.nodes[ip.nodeId]?.diagramId !== d.id)
      add(false, 'binding.innerOutside', b.id, `Boundary binding ${b.id} inner port is not inside the diagram.`);
  }

  for (const prm of Object.values(p.parameters))
    if (!p.nodes[prm.ownerNodeId]) add(false, 'parameter.ownerMissing', prm.id, `Parameter "${prm.name}" references missing node.`);

  for (const n of Object.values(p.nodes))
    for (const pid of n.profileIds)
      if (!p.profiles[pid]) add(false, 'node.profileMissing', n.id, `Node "${n.name}" references missing implementation profile ${pid}.`);

  return issues;
}
