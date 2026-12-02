import type { ArchNode, ArchitectureProject, Connection, Id } from '@/domain/models/types';
import { getDescendantDiagramIds, formatDiagramPath, getDiagramOwner } from '@/domain/hierarchy/hierarchy';
import { getInterfaceKind, getNodeType, listInterfaceKinds } from '@/domain/registry/registry';
import { isNodeActiveInProfile } from '@/domain/profiles/profiles';
import { bindingsOfBoundaryPort, externalPeersOfPort } from '@/domain/interfaces/resolution';
import { diagramsForScope, isDocumentedNode, nodesInReadingOrder, type ExportScope } from '../common';

/**
 * Mermaid flowchart generation from the canonical model.
 *
 * This is a *semantic* representation: Mermaid performs its own layout, so manual canvas
 * positions are not reproduced (use SVG export for a faithful picture). Output is
 * deterministic for identical input, which keeps generated docs reviewable in Git.
 */

export interface MermaidOptions {
  direction: 'LR' | 'TB';
  detail: 'compact' | 'detailed';
  /** Show the subsystem boundary and its public ports when exporting an internal diagram. */
  includeBoundary: boolean;
  includeLegend: boolean;
  includeMessageTypes: boolean;
  includeAlgorithms: boolean;
  /** Only include nodes active in this implementation profile (null = all). */
  profileId: Id | null;
}

export const DEFAULT_MERMAID_OPTIONS: MermaidOptions = {
  direction: 'LR',
  detail: 'compact',
  includeBoundary: true,
  includeLegend: false,
  includeMessageTypes: false,
  includeAlgorithms: false,
  profileId: null,
};

const RESERVED = new Set(['END', 'GRAPH', 'SUBGRAPH', 'STYLE', 'CLASS', 'CLASSDEF', 'CLICK', 'FLOWCHART', 'LINKSTYLE', 'DIRECTION', 'DEFAULT']);

/** Escape text for use inside a double-quoted Mermaid label. */
export function escapeMermaidLabel(text: string): string {
  return text
    .replace(/#/g, '#35;')
    .replace(/"/g, '#quot;')
    .replace(/</g, '#lt;')
    .replace(/>/g, '#gt;')
    .replace(/\r?\n/g, '<br/>')
    .replace(/\|/g, '#124;')
    .replace(/`/g, '#96;')
    .trim();
}

/** Join pre-escaped label lines. */
const lines = (...parts: Array<string | undefined | false>) =>
  parts
    .filter((x): x is string => !!x && x.trim().length > 0)
    .map(escapeMermaidLabel)
    .join('<br/>');

/** Deterministic, valid, readable Mermaid identifier allocator. */
export class MermaidIdAllocator {
  private used = new Set<string>();
  private byKey = new Map<string, string>();
  get(key: string, preferred: string): string {
    const existing = this.byKey.get(key);
    if (existing) return existing;
    let base = preferred
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .toUpperCase();
    if (!base) base = 'N';
    if (/^[0-9]/.test(base)) base = `N_${base}`;
    if (RESERVED.has(base)) base = `${base}_`;
    base = base.slice(0, 40);
    let id = base;
    for (let i = 2; this.used.has(id); i++) id = `${base}_${i}`;
    this.used.add(id);
    this.byKey.set(key, id);
    return id;
  }
}

function shapeFor(n: ArchNode, label: string, hasChildren: boolean): string {
  const q = `"${label}"`;
  const shape = getNodeType(n.type).shape;
  if (hasChildren) return `[[${q}]]`;
  switch (shape) {
    case 'rounded':
      return `(${q})`;
    case 'pill':
      return `([${q}])`;
    case 'cylinder':
      return `[(${q})]`;
    case 'diamond':
      return `{${q}}`;
    case 'note':
      return `>${q}]`;
    default:
      return `[${q}]`;
  }
}

const CLASS_DEFS: Record<string, string> = {
  subsystem: 'fill:#eef2ff,stroke:#4f46e5,stroke-width:1.5px,color:#1e1b4b',
  software: 'fill:#f8fafc,stroke:#475569,color:#0f172a',
  ros: 'fill:#eff6ff,stroke:#2563eb,color:#0f172a',
  hardware: 'fill:#fffbeb,stroke:#b45309,color:#422006',
  algorithm: 'fill:#f5f3ff,stroke:#7c3aed,color:#2e1065',
  external: 'fill:#f1f5f9,stroke:#64748b,stroke-dasharray:4 3,color:#0f172a',
  storage: 'fill:#ecfdf5,stroke:#047857,color:#022c22',
  safety: 'fill:#fef2f2,stroke:#b91c1c,stroke-width:2px,color:#450a0a',
  boundary: 'fill:#ffffff,stroke:#94a3b8,stroke-dasharray:3 3,color:#334155',
  note: 'fill:#fefce8,stroke:#ca8a04,color:#422006',
};

function classFor(n: ArchNode): string {
  if (n.tags.some((t) => t.toLowerCase() === 'safety')) return 'safety';
  const t = getNodeType(n.type);
  if (t.id === 'subsystem') return 'subsystem';
  if (t.pack === 'ros2') return 'ros';
  if (t.category === 'Hardware') return 'hardware';
  if (t.id === 'algorithm' || t.id === 'dataProcessing' || t.id === 'controller') return 'algorithm';
  if (t.id === 'external') return 'external';
  if (t.id === 'storage') return 'storage';
  if (t.id === 'note') return 'note';
  return 'software';
}

interface EdgeOut {
  from: string;
  to: string;
  arrow: string;
  label: string;
  linkStyle: string | null;
  sortKey: string;
}

/** Generate a Mermaid flowchart for one diagram (hierarchy level). */
export function diagramToMermaid(p: ArchitectureProject, diagramId: Id, options: Partial<MermaidOptions> = {}): string {
  const o = { ...DEFAULT_MERMAID_OPTIONS, ...options };
  const ids = new MermaidIdAllocator();
  const out: string[] = [`flowchart ${o.direction}`];
  const owner = getDiagramOwner(p, diagramId);
  const nodes = nodesInReadingOrder(p, diagramId, o.profileId).filter((n) => getNodeType(n.type).shape !== 'group');
  const visible = new Set(nodes.map((n) => n.id));
  const nodeLine = (n: ArchNode) => {
    const extra: Array<string | undefined> = [];
    if (o.detail === 'detailed') {
      if (n.technicalName && n.technicalName !== n.name) extra.push(n.technicalName);
      if (n.technologies.length) extra.push(n.technologies.slice(0, 2).join(' / '));
    }
    if (o.includeAlgorithms && n.algorithms.length) extra.push(n.algorithms.slice(0, 2).join(' / '));
    return `${ids.get(n.id, n.technicalName || n.name)}${shapeFor(n, lines(n.name, ...extra), !!n.childDiagramId && nodesExist(p, n.childDiagramId))}`;
  };

  const indent = owner && o.includeBoundary ? '        ' : '    ';
  // Boundary (public ports of the owner) outside the subsystem subgraph.
  const boundaryEdges: EdgeOut[] = [];
  if (owner && o.includeBoundary) {
    const ports = Object.values(p.ports)
      .filter((x) => x.nodeId === owner.id)
      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    for (const port of ports) {
      const iface = port.interfaceId ? p.interfaces[port.interfaceId] : undefined;
      const peers = externalPeersOfPort(p, port.id).map((x) => p.nodes[x.peerPort.nodeId]?.name).filter(Boolean);
      const label = lines(
        iface?.name ?? port.name,
        o.includeMessageTypes || o.detail === 'detailed' ? iface?.dataType : undefined,
        o.detail === 'detailed' && peers.length ? `${port.direction === 'in' ? 'from' : 'to'} ${[...new Set(peers)].join(', ')}` : undefined,
      );
      const bid = ids.get(`boundary:${port.id}`, `${port.direction === 'in' ? 'IN' : 'OUT'}_${iface?.name ?? port.name}`);
      out.push(`    ${bid}(["${label}"])`);
      out.push(`    class ${bid} boundary`);
      for (const b of bindingsOfBoundaryPort(p, port.id)) {
        const inner = p.ports[b.innerPortId];
        if (!inner || !visible.has(inner.nodeId)) continue;
        const innerId = ids.get(inner.nodeId, p.nodes[inner.nodeId].technicalName || p.nodes[inner.nodeId].name);
        const kind = getInterfaceKind(iface?.kind ?? 'data');
        boundaryEdges.push(
          port.direction === 'in'
            ? { from: bid, to: innerId, arrow: kind.mermaid.arrow, label: '', linkStyle: kind.mermaid.linkStyle, sortKey: `0|${bid}|${innerId}` }
            : { from: innerId, to: bid, arrow: kind.mermaid.arrow, label: '', linkStyle: kind.mermaid.linkStyle, sortKey: `1|${innerId}|${bid}` },
        );
      }
    }
    out.push(`    subgraph ${ids.get(`owner:${owner.id}`, `SUB_${owner.technicalName || owner.name}`)}["${escapeMermaidLabel(owner.name)}"]`);
    out.push(`        direction ${o.direction}`);
  }
  const classes = new Map<string, string[]>();
  for (const n of nodes) {
    out.push(`${indent}${nodeLine(n)}`);
    const cls = classFor(n);
    classes.set(cls, [...(classes.get(cls) ?? []), ids.get(n.id, n.name)]);
  }
  if (owner && o.includeBoundary) out.push('    end');

  // Connections (compact mode merges parallel connections between the same pair).
  const conns = Object.values(p.connections).filter((c) => c.diagramId === diagramId && visible.has(c.sourceNodeId) && visible.has(c.targetNodeId));
  const edges: EdgeOut[] = [];
  const labelFor = (c: Connection) => {
    const iface = c.interfaceId ? p.interfaces[c.interfaceId] : undefined;
    const name = c.label || iface?.name || p.ports[c.sourcePortId]?.name || '';
    const extra: Array<string | undefined> = [];
    if ((o.includeMessageTypes || o.detail === 'detailed') && iface?.dataType) extra.push(iface.dataType);
    if (o.detail === 'detailed' && typeof iface?.fields.frequency === 'string') extra.push(iface.fields.frequency);
    return { name, extra, kind: iface?.kind ?? 'data' };
  };
  if (o.detail === 'compact') {
    const groups = new Map<string, Connection[]>();
    for (const c of conns) {
      const key = `${c.sourceNodeId}|${c.targetNodeId}`;
      groups.set(key, [...(groups.get(key) ?? []), c]);
    }
    for (const [, group] of groups) {
      const infos = group.map(labelFor);
      const names = [...new Set(infos.map((i) => [i.name, ...i.extra].join(' · ')))].sort();
      const kinds = new Set(infos.map((i) => i.kind));
      const kind = getInterfaceKind(kinds.size === 1 ? [...kinds][0] : 'data');
      const shown = names.length > 4 ? [...names.slice(0, 3), `+${names.length - 3} more`] : names;
      const from = ids.get(group[0].sourceNodeId, '');
      const to = ids.get(group[0].targetNodeId, '');
      edges.push({ from, to, arrow: kind.mermaid.arrow, label: lines(...shown), linkStyle: kind.mermaid.linkStyle, sortKey: `${from}|${to}` });
    }
  } else {
    const seen = new Set<string>();
    for (const c of conns) {
      const info = labelFor(c);
      const from = ids.get(c.sourceNodeId, '');
      const to = ids.get(c.targetNodeId, '');
      const key = `${from}|${to}|${info.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const kind = getInterfaceKind(info.kind);
      edges.push({ from, to, arrow: kind.mermaid.arrow, label: lines(info.name, ...info.extra), linkStyle: kind.mermaid.linkStyle, sortKey: key });
    }
  }
  const allEdges = [...boundaryEdges.sort((a, b) => a.sortKey.localeCompare(b.sortKey)), ...edges.sort((a, b) => a.sortKey.localeCompare(b.sortKey))];
  const linkStyles: string[] = [];
  allEdges.forEach((e, i) => {
    out.push(e.label ? `    ${e.from} ${e.arrow}|"${e.label}"| ${e.to}` : `    ${e.from} ${e.arrow} ${e.to}`);
    if (e.linkStyle) linkStyles.push(`    linkStyle ${i} ${e.linkStyle}`);
  });

  if (o.includeLegend) {
    const usedKinds = [...new Set(conns.map((c) => (c.interfaceId ? p.interfaces[c.interfaceId]?.kind : 'data') ?? 'data'))].sort();
    const kinds = listInterfaceKinds().filter((k) => usedKinds.includes(k.id));
    if (kinds.length) {
      out.push('    subgraph LEGEND["Legend"]');
      out.push('        direction LR');
      let idx = allEdges.length;
      kinds.forEach((k, i) => {
        out.push(`        LEGEND_${i}_A[" "] ${k.mermaid.arrow}|"${escapeMermaidLabel(k.label)}"| LEGEND_${i}_B[" "]`);
        if (k.mermaid.linkStyle) linkStyles.push(`    linkStyle ${idx} ${k.mermaid.linkStyle}`);
        idx++;
      });
      out.push('    end');
      out.push(`    class ${kinds.map((_, i) => `LEGEND_${i}_A,LEGEND_${i}_B`).join(',')} legend`);
      out.push('    classDef legend fill:transparent,stroke:transparent,color:transparent');
    }
  }

  out.push(...linkStyles);
  for (const [cls, members] of [...classes.entries()].sort(([a], [b]) => a.localeCompare(b))) out.push(`    class ${members.join(',')} ${cls}`);
  const usedClasses = new Set([...classes.keys(), ...(owner && o.includeBoundary ? ['boundary'] : [])]);
  for (const cls of [...usedClasses].sort()) out.push(`    classDef ${cls} ${CLASS_DEFS[cls]}`);
  return out.join('\n') + '\n';
}

function nodesExist(p: ArchitectureProject, diagramId: Id): boolean {
  return Object.values(p.nodes).some((n) => n.diagramId === diagramId);
}

export interface MermaidDiagramExport {
  diagramId: Id;
  title: string;
  path: string;
  code: string;
}

/** Export one Mermaid flowchart per architecture level covered by the scope. */
export function exportMermaidScope(p: ArchitectureProject, scope: ExportScope, options: Partial<MermaidOptions> = {}): MermaidDiagramExport[] {
  const dias = diagramsForScope(p, scope, (d) => getDescendantDiagramIds(p, d)).filter((d) => {
    const owner = getDiagramOwner(p, d);
    return !owner || isNodeActiveInProfile(p, owner.id, options.profileId ?? null);
  });
  return dias
    .filter((d) => Object.values(p.nodes).some((n) => n.diagramId === d && isDocumentedNode(n)))
    .map((d) => {
      const owner = getDiagramOwner(p, d);
      return { diagramId: d, title: owner ? owner.name : p.metadata.name, path: formatDiagramPath(p, d), code: diagramToMermaid(p, d, options) };
    });
}

/** Combine several diagrams into one Markdown file with fenced Mermaid blocks. */
export function mermaidBundleToMarkdown(p: ArchitectureProject, diagrams: MermaidDiagramExport[]): string {
  const parts = [`# ${p.metadata.name} — Mermaid diagrams`, ''];
  for (const d of diagrams) parts.push(`## ${d.path}`, '', '```mermaid', d.code.trimEnd(), '```', '');
  return parts.join('\n');
}
