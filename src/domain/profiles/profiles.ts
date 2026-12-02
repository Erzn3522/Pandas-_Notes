import type { ArchNode, ArchitectureProject, Id, Parameter } from '../models/types';
import { compareByName, getDiagramPath } from '../hierarchy/hierarchy';

/**
 * Implementation profiles (generic / simulation / real hardware / replay / custom).
 *
 * A node with an empty `profileIds` list is shared by all profiles. A node with a non-empty
 * list exists only in those profiles. A node is *active* in a profile only if it and every
 * ancestor subsystem are active, so excluding a subsystem excludes its whole subtree.
 */

export function isNodeDirectlyInProfile(node: ArchNode, profileId: Id | null): boolean {
  if (!profileId) return true;
  return node.profileIds.length === 0 || node.profileIds.includes(profileId);
}

export function isNodeActiveInProfile(p: ArchitectureProject, nodeId: Id, profileId: Id | null): boolean {
  if (!profileId) return true;
  const node = p.nodes[nodeId];
  if (!node) return false;
  if (!isNodeDirectlyInProfile(node, profileId)) return false;
  return getDiagramPath(p, node.diagramId).every((e) => !e.node || isNodeDirectlyInProfile(e.node, profileId));
}

export function activeNodeIds(p: ArchitectureProject, profileId: Id | null): Set<Id> {
  return new Set(Object.keys(p.nodes).filter((id) => isNodeActiveInProfile(p, id, profileId)));
}

/** Effective parameter value for a profile (profile override → design value → default). */
export function parameterValue(prm: Parameter, profileId: Id | null): string {
  if (profileId && prm.profileValues[profileId]) return prm.profileValues[profileId];
  return prm.designValue || prm.defaultValue;
}

export interface ProfileComparison {
  a: Id;
  b: Id;
  shared: ArchNode[];
  onlyA: ArchNode[];
  onlyB: ArchNode[];
  /** Interfaces whose producer/consumer availability differs between the profiles. */
  interfaceDifferences: Array<{ interfaceId: Id; name: string; inA: { producers: number; consumers: number }; inB: { producers: number; consumers: number } }>;
  parameterDifferences: Array<{ parameter: Parameter; ownerName: string; valueA: string; valueB: string }>;
}

export function compareProfiles(p: ArchitectureProject, a: Id, b: Id): ProfileComparison {
  const inA = activeNodeIds(p, a);
  const inB = activeNodeIds(p, b);
  const nodes = Object.values(p.nodes).sort(compareByName);
  const shared = nodes.filter((n) => inA.has(n.id) && inB.has(n.id) && n.profileIds.length === 0);
  const onlyA = nodes.filter((n) => inA.has(n.id) && !inB.has(n.id));
  const onlyB = nodes.filter((n) => inB.has(n.id) && !inA.has(n.id));

  const delegating = new Set(Object.values(p.boundaryBindings).map((x) => x.boundaryPortId));
  const counts = (active: Set<Id>, ifId: Id) => {
    const leaves = Object.values(p.ports).filter((x) => x.interfaceId === ifId && !delegating.has(x.id) && active.has(x.nodeId));
    return {
      producers: leaves.filter((x) => x.direction !== 'in').length,
      consumers: leaves.filter((x) => x.direction !== 'out').length,
    };
  };
  const interfaceDifferences = Object.values(p.interfaces)
    .sort(compareByName)
    .map((i) => ({ interfaceId: i.id, name: i.name, inA: counts(inA, i.id), inB: counts(inB, i.id) }))
    .filter((x) => x.inA.producers !== x.inB.producers || x.inA.consumers !== x.inB.consumers);

  const parameterDifferences = Object.values(p.parameters)
    .filter((prm) => parameterValue(prm, a) !== parameterValue(prm, b))
    .sort(compareByName)
    .map((prm) => ({ parameter: prm, ownerName: p.nodes[prm.ownerNodeId]?.name ?? '?', valueA: parameterValue(prm, a), valueB: parameterValue(prm, b) }));

  return { a, b, shared, onlyA, onlyB, interfaceDifferences, parameterDifferences };
}
