import type { ArchitectureProject, Connection, Id, PortSide } from '../models/types';
import { projectIndex } from './projectIndex';
import { portSide } from './geometry';

/**
 * Parallel-connection bundles: connections between the same ordered pair of components in a
 * diagram, shown as one line. Purely a derived view — the model keeps every connection.
 */
export interface Bundle {
  id: string;
  sourceNodeId: Id;
  targetNodeId: Id;
  connectionIds: Id[];
  /** Interface kind id → number of member connections. */
  kinds: Record<string, number>;
  sourceSide: PortSide;
  targetSide: PortSide;
}

export const BUNDLE_PREFIX = 'bundle:';
export const bundleId = (sourceNodeId: Id, targetNodeId: Id) => `${BUNDLE_PREFIX}${sourceNodeId}:${targetNodeId}`;
export const isBundleId = (id: string) => id.startsWith(BUNDLE_PREFIX);
export function parseBundleId(id: string): { sourceNodeId: Id; targetNodeId: Id } | null {
  if (!isBundleId(id)) return null;
  const [sourceNodeId, targetNodeId] = id.slice(BUNDLE_PREFIX.length).split(':');
  return sourceNodeId && targetNodeId ? { sourceNodeId, targetNodeId } : null;
}

const majority = (sides: PortSide[], fallback: PortSide): PortSide => {
  const left = sides.filter((s) => s === 'left').length;
  return left * 2 > sides.length ? 'left' : left * 2 < sides.length ? 'right' : fallback;
};

/** Group a diagram's connections: pairs with 2+ connections become bundles, the rest stay single. */
export function bundleConnections(p: ArchitectureProject, diagramId: Id): { bundles: Bundle[]; singles: Connection[] } {
  const ix = projectIndex(p);
  const conns = (ix ? (ix.connectionsByDiagram.get(diagramId) ?? []) : Object.values(p.connections).filter((c) => c.diagramId === diagramId))
    .filter((c) => p.nodes[c.sourceNodeId] && p.nodes[c.targetNodeId])
    .slice()
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const groups = new Map<string, Connection[]>();
  for (const c of conns) {
    const key = bundleId(c.sourceNodeId, c.targetNodeId);
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const bundles: Bundle[] = [];
  const singles: Connection[] = [];
  for (const [id, members] of groups) {
    if (members.length < 2) {
      singles.push(...members);
      continue;
    }
    const kinds: Record<string, number> = {};
    for (const c of members) {
      const k = c.interfaceId ? (p.interfaces[c.interfaceId]?.kind ?? 'data') : 'data';
      kinds[k] = (kinds[k] ?? 0) + 1;
    }
    const srcSides = members.map((c) => p.ports[c.sourcePortId]).filter(Boolean).map((port) => portSide(p, port));
    const tgtSides = members.map((c) => p.ports[c.targetPortId]).filter(Boolean).map((port) => portSide(p, port));
    bundles.push({
      id,
      sourceNodeId: members[0].sourceNodeId,
      targetNodeId: members[0].targetNodeId,
      connectionIds: members.map((c) => c.id),
      kinds,
      sourceSide: majority(srcSides, 'right'),
      targetSide: majority(tgtSides, 'left'),
    });
  }
  return { bundles: bundles.sort((a, b) => (a.id < b.id ? -1 : 1)), singles };
}

/** Short label such as "6 topics" or "4 topics · 2 services". */
export function bundleLabel(b: Bundle, kindLabel: (kind: string) => string): string {
  return Object.entries(b.kinds)
    .sort(([a, x], [c, y]) => y - x || a.localeCompare(c))
    .map(([k, n]) => `${n} ${kindLabel(k).toLowerCase()}${n === 1 ? '' : 's'}`)
    .join(' · ');
}
