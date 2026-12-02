import type { ArchNode, ArchitectureProject, Id, Port } from '@/domain/models/types';
import { formatDiagramPath, getNodesInDiagram, getPortsOfNode, compareByName } from '@/domain/hierarchy/hierarchy';
import { getInterfaceKind, getNodeType, listInterfaceKinds } from '@/domain/registry/registry';
import { bindingsOfBoundaryPort, externalPeersOfPort, getInterfaceUsage, resolveDown } from '@/domain/interfaces/resolution';
import { activeNodeIds, isNodeActiveInProfile, parameterValue } from '@/domain/profiles/profiles';
import { validateProject } from '@/domain/validation/validation';
import { diagramToMermaid, type MermaidOptions } from '../mermaid/mermaid';
import { isDocumentedNode, nodesInReadingOrder } from '../common';

/**
 * Format-independent technical document generated from the canonical model.
 * The Markdown exporter and the print/PDF view both render this structure, so their
 * content cannot drift apart. Text fields are Markdown (inline or block).
 */

export type Block =
  | { type: 'markdown'; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; items: string[] }
  | { type: 'kv'; rows: Array<[string, string]> }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'mermaid'; code: string; caption: string; diagramId: Id; large: boolean }
  | { type: 'callout'; tone: 'info' | 'warning'; title: string; text: string };

export interface Section {
  id: string;
  number: string;
  title: string;
  level: number;
  blocks: Block[];
  children: Section[];
  /** Entity documented by this section (for navigation from previews). */
  nodeId?: Id;
}

export interface DocumentModel {
  title: string;
  subtitle: string;
  version: string;
  date: string;
  author: string;
  language: string;
  sections: Section[];
}

export interface DocumentOptions {
  /** Diagram whose content is documented (root = whole project). */
  rootDiagramId: Id | null;
  /** Maximum hierarchy depth below the root diagram (Infinity = all). */
  maxDepth: number;
  includeDiagrams: boolean;
  detail: 'compact' | 'detailed';
  direction: 'LR' | 'TB';
  numberSections: boolean;
  includeRegistries: boolean;
  includeParameters: boolean;
  includeTf: boolean;
  includeProfiles: boolean;
  includeValidation: boolean;
  /** Node field groups to include. */
  includeFields: { technologies: boolean; algorithms: boolean; ports: boolean; status: boolean; typeFields: boolean };
  profileId: Id | null;
  /** Fixed date string for deterministic output (defaults to project updatedAt date). */
  date?: string;
}

export function defaultDocumentOptions(p: ArchitectureProject): DocumentOptions {
  const s = p.exportSettings;
  return {
    rootDiagramId: null,
    maxDepth: Infinity,
    includeDiagrams: true,
    detail: s.detail,
    direction: s.mermaidDirection,
    numberSections: s.numberSections,
    includeRegistries: s.includeRegistries,
    includeParameters: s.includeParameters,
    includeTf: s.includeTf,
    includeProfiles: s.includeProfiles,
    includeValidation: true,
    includeFields: { technologies: true, algorithms: true, ports: true, status: true, typeFields: true },
    profileId: null,
  };
}

/** Inline code span that survives any backticks in the value. */
export function code(s: string): string {
  if (!s) return '';
  const fence = s.includes('`') ? '``' : '`';
  return `${fence}${s}${fence}`;
}
const or = (s: string, fallback = '—') => (s && s.trim() ? s : fallback);
const join = (xs: string[]) => (xs.length ? xs.join(', ') : '—');

class Numberer {
  private counters: number[] = [];
  next(level: number): string {
    this.counters = this.counters.slice(0, level);
    while (this.counters.length < level) this.counters.push(0);
    this.counters[level - 1]++;
    return this.counters.join('.');
  }
}

export function buildDocument(p: ArchitectureProject, options: Partial<DocumentOptions> = {}): DocumentModel {
  const o: DocumentOptions = { ...defaultDocumentOptions(p), ...options };
  const rootDia = o.rootDiagramId && p.diagrams[o.rootDiagramId] ? o.rootDiagramId : p.rootDiagramId;
  const mermaidOpts: Partial<MermaidOptions> = { direction: o.direction, detail: o.detail, includeBoundary: true, profileId: o.profileId };
  const active = activeNodeIds(p, o.profileId);
  const num = new Numberer();
  let anchor = 0;
  const section = (level: number, title: string, numbered = true, nodeId?: Id): Section => ({
    id: `sec-${++anchor}`,
    number: numbered && o.numberSections ? num.next(level) : '',
    title,
    level,
    blocks: [],
    children: [],
    nodeId,
  });

  const sections: Section[] = [];
  const rootOwner = p.diagrams[rootDia]?.ownerNodeId ? p.nodes[p.diagrams[rootDia].ownerNodeId!] : null;
  const scopeName = rootOwner ? rootOwner.name : p.metadata.name;

  // ── Executive summary (unnumbered) ──
  const summary = section(1, 'Executive Summary', false);
  if (p.metadata.description) summary.blocks.push({ type: 'markdown', text: p.metadata.description });
  const allNodes = Object.values(p.nodes).filter((n) => active.has(n.id) && isDocumentedNode(n));
  const levels = new Set(allNodes.map((n) => n.diagramId)).size;
  const countByKind = new Map<string, number>();
  for (const i of Object.values(p.interfaces)) countByKind.set(i.kind, (countByKind.get(i.kind) ?? 0) + 1);
  summary.blocks.push({
    type: 'kv',
    rows: [
      ['Scope', rootOwner ? formatDiagramPath(p, rootDia) : 'Complete system'],
      ['Top-level components', String(nodesInReadingOrder(p, rootDia, o.profileId).filter(isDocumentedNode).length)],
      ['Documented components', String(allNodes.length)],
      ['Architecture levels (diagrams)', String(levels)],
      [
        'Logical interfaces',
        [...countByKind.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, n]) => `${n} ${getInterfaceKind(k).label.toLowerCase()}${n === 1 ? '' : 's'}`)
          .join(', ') || '—',
      ],
      ['Implementation profiles', join(Object.values(p.profiles).sort(compareByName).map((x) => x.name))],
      ...(o.profileId && p.profiles[o.profileId] ? ([['Filtered to profile', p.profiles[o.profileId].name]] as Array<[string, string]>) : []),
    ],
  });
  const statusCounts = new Map<string, number>();
  for (const n of allNodes) statusCounts.set(n.status || 'Unspecified', (statusCounts.get(n.status || 'Unspecified') ?? 0) + 1);
  if (o.includeFields.status && statusCounts.size)
    summary.blocks.push({
      type: 'table',
      headers: ['Implementation status', 'Components'],
      rows: [...statusCounts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([s, n]) => [s, String(n)]),
    });
  sections.push(summary);

  // ── 1. System architecture ──
  const sys = section(1, rootOwner ? `${scopeName} — Architecture` : 'System Architecture');
  if (rootOwner?.description) sys.blocks.push({ type: 'markdown', text: rootOwner.description });
  if (o.includeDiagrams) sys.blocks.push({ type: 'mermaid', code: diagramToMermaid(p, rootDia, { ...mermaidOpts, includeLegend: true }), caption: `${scopeName} — top-level architecture`, diagramId: rootDia, large: true });
  const top = nodesInReadingOrder(p, rootDia, o.profileId).filter(isDocumentedNode);
  sys.blocks.push(componentTable(top, o));
  sections.push(sys);

  // ── 2.. one section per top-level component, nested recursively ──
  const documentNode = (n: ArchNode, level: number, depth: number): Section => {
    const s = section(level, n.name, true, n.id);
    nodeBlocks(p, n, s, o);
    if (n.childDiagramId && depth < o.maxDepth) {
      const children = nodesInReadingOrder(p, n.childDiagramId, o.profileId).filter(isDocumentedNode);
      if (children.length) {
        if (o.includeDiagrams)
          s.blocks.push({
            type: 'mermaid',
            code: diagramToMermaid(p, n.childDiagramId, mermaidOpts),
            caption: `${n.name} — internal architecture`,
            diagramId: n.childDiagramId,
            large: children.length > 8,
          });
        s.blocks.push(componentTable(children, o));
        for (const c of children) s.children.push(documentNode(c, Math.min(level + 1, 6), depth + 1));
      }
    }
    return s;
  };
  const external = top.filter((n) => n.type === 'external');
  for (const n of top.filter((x) => x.type !== 'external')) sections.push(documentNode(n, 1, 1));
  if (external.length) {
    const ext = section(1, 'External Systems');
    for (const n of external) ext.children.push(documentNode(n, 2, 1));
    sections.push(ext);
  }

  // ── Implementation profiles ──
  const profiles = Object.values(p.profiles).sort(compareByName);
  if (o.includeProfiles && profiles.length) {
    const s = section(1, 'Implementation Profiles');
    s.blocks.push({
      type: 'paragraph',
      text: 'Components without a profile are shared by every profile. Profile-specific components are listed below.',
    });
    s.blocks.push({ type: 'table', headers: ['Profile', 'Kind', 'Description'], rows: profiles.map((x) => [x.name, x.kind, or(x.description)]) });
    const specific = Object.values(p.nodes)
      .filter((n) => n.profileIds.length && isDocumentedNode(n))
      .sort(compareByName);
    if (specific.length)
      s.blocks.push({
        type: 'table',
        headers: ['Component', 'Location', ...profiles.map((x) => x.name)],
        rows: specific.map((n) => [n.name, formatDiagramPath(p, n.diagramId), ...profiles.map((x) => (n.profileIds.includes(x.id) ? '✓' : ''))]),
      });
    const prmDiffs = Object.values(p.parameters).filter((x) => Object.keys(x.profileValues).length).sort(compareByName);
    if (prmDiffs.length)
      s.blocks.push({
        type: 'table',
        headers: ['Parameter', 'Owner', 'Design value', ...profiles.map((x) => x.name)],
        rows: prmDiffs.map((x) => [code(x.name), p.nodes[x.ownerNodeId]?.name ?? '?', or(x.designValue || x.defaultValue), ...profiles.map((pr) => parameterValue(x, pr.id))]),
      });
    sections.push(s);
  }

  // ── Safety architecture ──
  const safetyNodes = Object.values(p.nodes)
    .filter((n) => active.has(n.id) && n.tags.some((t) => t.toLowerCase() === 'safety'))
    .sort(compareByName);
  const safetyIfs = Object.values(p.interfaces)
    .filter((i) => i.kind === 'safety')
    .sort(compareByName);
  if (safetyNodes.length || safetyIfs.length) {
    const s = section(1, 'Safety Architecture');
    s.blocks.push({
      type: 'callout',
      tone: 'warning',
      title: 'Functional safety notice',
      text:
        'This document describes the intended safety architecture only. Ordinary software components (including ROS 2, Nav2 and ' +
        'perception algorithms) are not certified safety functions. Required performance levels must be derived from a formal risk assessment.',
    });
    if (safetyNodes.length)
      s.blocks.push({
        type: 'table',
        headers: ['Component', 'Location', 'Description'],
        rows: safetyNodes.map((n) => [n.name, formatDiagramPath(p, n.diagramId), or(n.shortDescription)]),
      });
    if (safetyIfs.length)
      s.blocks.push({
        type: 'table',
        headers: ['Safety signal', 'Type', 'Safety function', 'Reaction time', 'Integrity', 'Fail-safe state'],
        rows: safetyIfs.map((i) => [
          code(i.name),
          or(i.dataType),
          or(String(i.fields.safetyFunction ?? '')),
          or(String(i.fields.reactionTime ?? '')),
          or(String(i.fields.integrity ?? '')),
          or(String(i.fields.failSafeState ?? '')),
        ]),
      });
    sections.push(s);
  }

  // ── Failure handling, limitations, open questions ──
  const withFailure = allNodes.filter((n) => n.failureBehavior.trim()).sort(compareByName);
  if (withFailure.length) {
    const s = section(1, 'Failure Handling');
    s.blocks.push({ type: 'table', headers: ['Component', 'Failure behavior'], rows: withFailure.map((n) => [n.name, n.failureBehavior.replace(/\n+/g, ' ')]) });
    sections.push(s);
  }
  const withLimits = allNodes.filter((n) => n.limitations.trim()).sort(compareByName);
  if (withLimits.length) {
    const s = section(1, 'Known Limitations');
    s.blocks.push({ type: 'table', headers: ['Component', 'Limitation'], rows: withLimits.map((n) => [n.name, n.limitations.replace(/\n+/g, ' ')]) });
    sections.push(s);
  }
  const open: string[][] = [];
  for (const n of allNodes) {
    if (n.tags.some((t) => t.toUpperCase() === 'TBD')) open.push([n.name, 'Component', or(n.shortDescription, 'Marked TBD')]);
    if (n.validationStatus === 'Candidate') open.push([n.name, 'Technology choice', `Candidate: ${join(n.technologies)}`]);
  }
  for (const prm of Object.values(p.parameters)) if (prm.tbd && active.has(prm.ownerNodeId)) open.push([`${p.nodes[prm.ownerNodeId]?.name ?? '?'} · ${code(prm.name)}`, 'Parameter', or(prm.description, 'Value TBD')]);
  for (const i of Object.values(p.interfaces)) if (i.tags.some((t) => t.toUpperCase() === 'TBD')) open.push([code(i.name), 'Interface', or(i.description, 'Definition TBD')]);
  if (open.length) {
    const s = section(1, 'Open Engineering Questions');
    s.blocks.push({ type: 'table', headers: ['Item', 'Category', 'Question / status'], rows: open.sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0])) });
    sections.push(s);
  }
  if (o.includeValidation) {
    const issues = validateProject(p).filter((i) => i.severity !== 'info');
    if (issues.length) {
      const s = section(1, 'Validation Findings');
      s.blocks.push({ type: 'paragraph', text: `${issues.filter((i) => i.severity === 'error').length} error(s), ${issues.filter((i) => i.severity === 'warning').length} warning(s) at generation time.` });
      s.blocks.push({ type: 'table', headers: ['Severity', 'Finding'], rows: issues.map((i) => [i.severity, i.message]) });
      sections.push(s);
    }
  }

  // ── Appendices ──
  const appendix = (letter: string, title: string): Section => ({ id: `sec-${++anchor}`, number: '', title: `Appendix ${letter} — ${title}`, level: 1, blocks: [], children: [] });
  const letters = 'ABCDEFGHIJ';
  let li = 0;
  if (o.includeRegistries) {
    const preferred = ['topic', 'service', 'action', 'tf'];
    const kinds = listInterfaceKinds().sort((a, b) => {
      const ia = preferred.indexOf(a.id);
      const ib = preferred.indexOf(b.id);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.label.localeCompare(b.label);
    });
    for (const kind of kinds) {
      const ifs = Object.values(p.interfaces)
        .filter((i) => i.kind === kind.id)
        .sort(compareByName);
      if (!ifs.length) continue;
      const s = appendix(letters[li++] ?? '?', `${kind.label} Registry`);
      s.blocks.push(registryTable(p, kind.id, ifs, o.profileId));
      sections.push(s);
    }
  }
  if (o.includeParameters) {
    const prms = Object.values(p.parameters)
      .filter((x) => active.has(x.ownerNodeId))
      .sort((a, b) => (p.nodes[a.ownerNodeId]?.name ?? '').localeCompare(p.nodes[b.ownerNodeId]?.name ?? '') || a.name.localeCompare(b.name));
    if (prms.length) {
      const s = appendix(letters[li++] ?? '?', 'Parameter Registry');
      s.blocks.push({
        type: 'table',
        headers: ['Node', 'Parameter', 'Type', 'Default', 'Design value', 'Units', 'Range', 'Runtime', 'Description'],
        rows: prms.map((x) => [
          p.nodes[x.ownerNodeId]?.name ?? '?',
          code(x.name),
          or(x.dataType),
          or(x.defaultValue),
          x.tbd ? '**TBD**' : or(o.profileId ? parameterValue(x, o.profileId) : x.designValue),
          or(x.units),
          or(x.range),
          x.mutable ? 'mutable' : 'fixed',
          or(x.description),
        ]),
      });
      sections.push(s);
    }
  }
  if (o.includeTf && Object.keys(p.tfRelations).length) {
    const s = appendix(letters[li++] ?? '?', 'Coordinate Frames (TF)');
    const tfs = Object.values(p.tfRelations).sort((a, b) => a.parentFrame.localeCompare(b.parentFrame) || a.childFrame.localeCompare(b.childFrame));
    s.blocks.push({ type: 'mermaid', code: tfToMermaid(p), caption: 'TF tree', diagramId: '', large: false });
    s.blocks.push({
      type: 'table',
      headers: ['Parent', 'Child', 'Kind', 'Publisher', 'Translation', 'Rotation', 'Calibration', 'Description'],
      rows: tfs.map((t) => [
        code(t.parentFrame),
        code(t.childFrame),
        t.isStatic ? 'static' : 'dynamic',
        t.publisherNodeId ? (p.nodes[t.publisherNodeId]?.name ?? '?') : '—',
        or(t.translation),
        or(t.rotation),
        or(t.calibrationRef),
        or(t.description),
      ]),
    });
    sections.push(s);
  }
  const refs = new Map<string, string[]>();
  for (const n of allNodes) for (const r of n.references) refs.set(r, [...(refs.get(r) ?? []), n.name]);
  if (refs.size) {
    const s = appendix(letters[li++] ?? '?', 'References');
    s.blocks.push({ type: 'table', headers: ['Reference', 'Referenced by'], rows: [...refs.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([r, ns]) => [r, ns.sort().join(', ')]) });
    sections.push(s);
  }

  return {
    title: p.metadata.name,
    subtitle: rootOwner ? `Subsystem documentation: ${formatDiagramPath(p, rootDia)}` : 'Technical Architecture Documentation',
    version: p.metadata.version,
    date: o.date ?? p.metadata.updatedAt.slice(0, 10),
    author: p.metadata.author,
    language: p.metadata.language,
    sections,
  };
}

function componentTable(nodes: ArchNode[], o: DocumentOptions): Block {
  return {
    type: 'table',
    headers: ['Component', 'Type', 'Responsibility', ...(o.includeFields.status ? ['Status'] : [])],
    rows: nodes.map((n) => [
      n.childDiagramId ? `**${n.name}**` : n.name,
      getNodeType(n.type).label,
      or(n.shortDescription || n.responsibilities[0] || ''),
      ...(o.includeFields.status ? [or([n.status, n.phase].filter(Boolean).join(' · '))] : []),
    ]),
  };
}

function roleLabel(p: ArchitectureProject, port: Port): string {
  const iface = port.interfaceId ? p.interfaces[port.interfaceId] : undefined;
  const k = getInterfaceKind(iface?.kind ?? 'data');
  if (port.direction === 'inout') return `${k.producerLabel} / ${k.consumerLabel}`;
  return port.direction === 'out' ? k.producerLabel : k.consumerLabel;
}

function nodeBlocks(p: ArchitectureProject, n: ArchNode, s: Section, o: DocumentOptions) {
  const def = getNodeType(n.type);
  if (n.shortDescription) s.blocks.push({ type: 'paragraph', text: n.shortDescription });
  if (n.description) s.blocks.push({ type: 'markdown', text: n.description });
  const kv: Array<[string, string]> = [['Type', def.label]];
  if (n.technicalName) kv.push(['Technical name', code(n.technicalName)]);
  if (o.includeFields.status) {
    if (n.status) kv.push(['Status', n.status]);
    if (n.phase) kv.push(['Phase', n.phase]);
    if (n.validationStatus) kv.push(['Validation', n.validationStatus]);
  }
  if (n.language) kv.push(['Language', n.language]);
  if (o.includeFields.technologies && n.technologies.length) kv.push(['Technologies', n.technologies.join(', ')]);
  if (o.includeFields.algorithms && n.algorithms.length) kv.push(['Algorithms', n.algorithms.join('; ')]);
  if (n.dependencies.length) kv.push(['Dependencies', n.dependencies.join(', ')]);
  if (n.profileIds.length) kv.push(['Implementation profiles', n.profileIds.map((id) => p.profiles[id]?.name ?? id).join(', ')]);
  if (o.includeFields.typeFields)
    for (const f of def.fields) {
      const v = n.fields[f.key];
      if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) continue;
      kv.push([f.label, Array.isArray(v) ? v.join(', ') : String(v)]);
    }
  for (const [k, v] of Object.entries(n.custom).sort(([a], [b]) => a.localeCompare(b))) kv.push([k, v]);
  if (n.tags.length) kv.push(['Tags', n.tags.join(', ')]);
  if (kv.length > 1 || n.technicalName) s.blocks.push({ type: 'kv', rows: kv });
  if (n.responsibilities.length) s.blocks.push({ type: 'list', items: n.responsibilities });

  if (o.includeFields.ports) {
    const ports = getPortsOfNode(p, n.id);
    if (ports.length) {
      const rows = ports.map((port) => {
        const iface = port.interfaceId ? p.interfaces[port.interfaceId] : undefined;
        const peers = externalPeersOfPort(p, port.id)
          .filter((x) => isNodeActiveInProfile(p, x.peerPort.nodeId, o.profileId))
          .map((x) => p.nodes[x.peerPort.nodeId]?.name)
          .filter(Boolean) as string[];
        const bound = bindingsOfBoundaryPort(p, port.id)
          .map((b) => p.ports[b.innerPortId])
          .filter((x): x is Port => !!x && isNodeActiveInProfile(p, x.nodeId, o.profileId))
          .map((x) => `${p.nodes[x.nodeId]?.name}.${x.name}`);
        const leaves = bound.length ? resolveDown(p, port.id).filter((x) => isNodeActiveInProfile(p, x.nodeId, o.profileId)) : [];
        const impl = leaves.length && leaves.some((l) => !bound.includes(`${p.nodes[l.nodeId]?.name}.${l.name}`)) ? ` (→ ${[...new Set(leaves.map((l) => p.nodes[l.nodeId]?.name))].join(', ')})` : '';
        return [
          code(port.name),
          roleLabel(p, port),
          iface ? code(iface.name) : '*unassigned*',
          iface ? getInterfaceKind(iface.kind).label : '—',
          iface?.dataType ? code(iface.dataType) : '—',
          [...new Set(peers)].join(', ') || '—',
          bound.length ? bound.join(', ') + impl : '—',
        ];
      });
      s.blocks.push({ type: 'table', headers: ['Port', 'Role', 'Interface', 'Kind', 'Type', 'Connected to', 'Implemented by'], rows });
    }
  }
  if (o.includeParameters) {
    const prms = Object.values(p.parameters)
      .filter((x) => x.ownerNodeId === n.id)
      .sort(compareByName);
    if (prms.length)
      s.blocks.push({
        type: 'table',
        headers: ['Parameter', 'Type', 'Value', 'Units', 'Description'],
        rows: prms.map((x) => [code(x.name), or(x.dataType), x.tbd ? '**TBD**' : or(parameterValue(x, o.profileId)), or(x.units), or(x.description)]),
      });
  }
  if (n.limitations) s.blocks.push({ type: 'callout', tone: 'info', title: 'Known limitations', text: n.limitations });
  if (n.failureBehavior) s.blocks.push({ type: 'callout', tone: 'warning', title: 'Failure behavior', text: n.failureBehavior });
  const notes = n.childDiagramId ? getNodesInDiagram(p, n.childDiagramId).filter((x) => getNodeType(x.type).shape === 'note' && x.description) : [];
  for (const note of notes) s.blocks.push({ type: 'callout', tone: 'info', title: note.name, text: note.description });
}

function registryTable(p: ArchitectureProject, kindId: string, ifs: ArchitectureProject['interfaces'][string][], profileId: Id | null): Block {
  const kind = getInterfaceKind(kindId);
  const names = (ports: Port[]) =>
    [...new Set(ports.filter((x) => isNodeActiveInProfile(p, x.nodeId, profileId)).map((x) => p.nodes[x.nodeId]?.technicalName || p.nodes[x.nodeId]?.name))].join(', ') || '—';
  const f = (i: (typeof ifs)[number], k: string) => {
    const v = i.fields[k];
    return v === undefined || v === null || v === '' ? '—' : Array.isArray(v) ? v.join(', ') : String(v);
  };
  if (kindId === 'topic') {
    return {
      type: 'table',
      headers: ['Topic', kind.producerLabel + 's', kind.consumerLabel + 's', 'Message Type', 'Frequency', 'QoS', 'Frame'],
      rows: ifs.map((i) => {
        const u = getInterfaceUsage(p, i.id)!;
        const qos = [f(i, 'reliability'), f(i, 'durability'), i.fields.history ? `${f(i, 'history')}${i.fields.depth ? `(${f(i, 'depth')})` : ''}` : ''].filter((x) => x && x !== '—').join(', ');
        return [code(i.name), names(u.producers), names(u.consumers), i.dataType ? code(i.dataType) : '—', f(i, 'frequency'), qos || '—', f(i, 'frame')];
      }),
    };
  }
  if (kindId === 'service') {
    return {
      type: 'table',
      headers: ['Service', 'Server', 'Clients', 'Service Type', 'Request', 'Response', 'Timeout', 'Failure behavior'],
      rows: ifs.map((i) => {
        const u = getInterfaceUsage(p, i.id)!;
        return [code(i.name), names(u.producers), names(u.consumers), i.dataType ? code(i.dataType) : '—', f(i, 'requestDescription'), f(i, 'responseDescription'), f(i, 'timeout'), f(i, 'failureBehavior')];
      }),
    };
  }
  if (kindId === 'action') {
    return {
      type: 'table',
      headers: ['Action', 'Server', 'Clients', 'Action Type', 'Goal', 'Feedback', 'Result', 'Cancellation'],
      rows: ifs.map((i) => {
        const u = getInterfaceUsage(p, i.id)!;
        return [code(i.name), names(u.producers), names(u.consumers), i.dataType ? code(i.dataType) : '—', f(i, 'goalDescription'), f(i, 'feedbackDescription'), f(i, 'resultDescription'), f(i, 'cancellation')];
      }),
    };
  }
  return {
    type: 'table',
    headers: ['Interface', kind.producerLabel + 's', kind.consumerLabel + 's', kind.dataTypeLabel, ...kind.fields.slice(0, 3).map((x) => x.label), 'Description'],
    rows: ifs.map((i) => {
      const u = getInterfaceUsage(p, i.id)!;
      return [code(i.name), names(u.producers), names(u.consumers), or(i.dataType), ...kind.fields.slice(0, 3).map((x) => f(i, x.key)), or(i.description)];
    }),
  };
}

/** Mermaid graph of the TF tree. */
export function tfToMermaid(p: ArchitectureProject): string {
  const frames = new Set<string>();
  const tfs = Object.values(p.tfRelations).sort((a, b) => a.parentFrame.localeCompare(b.parentFrame) || a.childFrame.localeCompare(b.childFrame));
  tfs.forEach((t) => {
    frames.add(t.parentFrame);
    frames.add(t.childFrame);
  });
  const id = (f: string) => 'F_' + f.replace(/[^A-Za-z0-9]+/g, '_').toUpperCase();
  const out = ['flowchart TB'];
  for (const f of [...frames].sort()) out.push(`    ${id(f)}(["${f.replace(/"/g, '#quot;')}"])`);
  const styles: string[] = [];
  tfs.forEach((t, i) => {
    const pub = t.publisherNodeId ? (p.nodes[t.publisherNodeId]?.technicalName || p.nodes[t.publisherNodeId]?.name || '') : '';
    const label = [t.isStatic ? 'static' : 'dynamic', pub].filter(Boolean).join(' · ').replace(/"/g, '#quot;');
    out.push(`    ${id(t.parentFrame)} ${t.isStatic ? '-->' : '-.->'}|"${label}"| ${id(t.childFrame)}`);
    if (!t.isStatic) styles.push(`    linkStyle ${i} stroke-dasharray: 2 4`);
  });
  return [...out, ...styles].join('\n') + '\n';
}
