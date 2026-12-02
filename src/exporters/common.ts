import type { ArchNode, ArchitectureProject, Id } from '@/domain/models/types';
import { getNodesInDiagram } from '@/domain/hierarchy/hierarchy';
import { getNodeType } from '@/domain/registry/registry';
import { isNodeActiveInProfile } from '@/domain/profiles/profiles';

/** Shared exporter contract: exporters read the canonical model only, never UI state. */
export interface Exporter<Options> {
  id: string;
  label: string;
  extension: string;
  mimeType: string;
  run(project: ArchitectureProject, options: Options): string;
}

export type ExportScope =
  | { kind: 'diagram'; diagramId: Id }
  | { kind: 'root' }
  | { kind: 'subsystem'; nodeId: Id }
  | { kind: 'subsystemRecursive'; nodeId: Id }
  | { kind: 'project' };

/**
 * Nodes of a diagram in documentation/reading order: left→right, then top→bottom
 * (from the manual layout), with name/id as a deterministic tie-breaker.
 */
export function nodesInReadingOrder(p: ArchitectureProject, diagramId: Id, profileId: Id | null = null): ArchNode[] {
  const dia = p.diagrams[diagramId];
  return getNodesInDiagram(p, diagramId)
    .filter((n) => isNodeActiveInProfile(p, n.id, profileId))
    .sort((a, b) => {
      const la = dia?.layout[a.id];
      const lb = dia?.layout[b.id];
      const dx = Math.round((la?.x ?? 0) / 40) - Math.round((lb?.x ?? 0) / 40);
      if (dx) return dx;
      const dy = (la?.y ?? 0) - (lb?.y ?? 0);
      if (dy) return dy;
      return a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1);
    });
}

/** Nodes that are documented as architecture components (not notes or visual groups). */
export function isDocumentedNode(n: ArchNode): boolean {
  const shape = getNodeType(n.type).shape;
  return shape !== 'note' && shape !== 'group';
}

/** Resolve an export scope to the list of diagrams it covers, root-first. */
export function diagramsForScope(p: ArchitectureProject, scope: ExportScope, descendants: (diagramId: Id) => Id[]): Id[] {
  switch (scope.kind) {
    case 'diagram':
      return p.diagrams[scope.diagramId] ? [scope.diagramId] : [];
    case 'root':
      return [p.rootDiagramId];
    case 'subsystem': {
      const n = p.nodes[scope.nodeId];
      return n?.childDiagramId ? [n.childDiagramId] : [];
    }
    case 'subsystemRecursive': {
      const n = p.nodes[scope.nodeId];
      return n?.childDiagramId ? descendants(n.childDiagramId) : [];
    }
    case 'project':
      return descendants(p.rootDiagramId);
  }
}

/** Stable JSON serialization (sorted object keys) for Git-friendly diffs. */
export function stableStringify(value: unknown, indent = 2): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v as Record<string, unknown>).sort()) {
        const val = (v as Record<string, unknown>)[k];
        if (val !== undefined) out[k] = sort(val);
      }
      return out;
    }
    return v;
  };
  return JSON.stringify(sort(value), null, indent) + '\n';
}

export function slugifyFileName(s: string): string {
  return (
    s
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase() || 'architecture'
  );
}
