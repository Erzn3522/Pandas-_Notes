import type { ArchitectureProject, Id } from '@/domain/models/types';
import { getDiagramOwner, formatDiagramPath, getNodesInDiagram, getPortsOfNode } from '@/domain/hierarchy/hierarchy';
import { getInterfaceKind, getNodeType } from '@/domain/registry/registry';
import { bundleConnections, bundleLabel } from '@/domain/graph/bundles';
import { BOUNDARY_SIZE, boundaryAnchor, bundleAnchor, effectiveLayout, portAnchor, portOffsetY, portRowIndex, portSide, routePath } from '@/domain/graph/geometry';
import { externalPeersOfPort } from '@/domain/interfaces/resolution';
import { isNodeActiveInProfile } from '@/domain/profiles/profiles';
import { connectionLabel } from '@/domain/interfaces/resolution';

/**
 * Faithful SVG export of a diagram as manually arranged on the canvas (vector, standalone).
 * Unlike Mermaid export, positions and sizes are taken from the diagram layout.
 */

export interface SvgOptions {
  /** Draw parallel connections between the same two components as one line. */
  bundleParallel: boolean;
  theme: 'light' | 'dark' | 'mono';
  showPorts: boolean;
  showEdgeLabels: boolean;
  showTitle: boolean;
  showLegend: boolean;
  profileId: Id | null;
  padding: number;
}

export const DEFAULT_SVG_OPTIONS: SvgOptions = { bundleParallel: false, theme: 'light', showPorts: true, showEdgeLabels: true, showTitle: true, showLegend: true, profileId: null, padding: 40 };

export const ACCENTS: Record<string, string> = {
  indigo: '#4f46e5',
  blue: '#2563eb',
  amber: '#b45309',
  violet: '#7c3aed',
  teal: '#0f766e',
  cyan: '#0e7490',
  slate: '#475569',
  emerald: '#047857',
  sky: '#0369a1',
  orange: '#c2410c',
  pink: '#be185d',
  yellow: '#a16207',
  red: '#b91c1c',
};

const THEMES = {
  light: { bg: '#ffffff', node: '#ffffff', text: '#0f172a', muted: '#64748b', border: '#cbd5e1', edge: '#334155', labelBg: '#ffffff', boundary: '#f8fafc' },
  dark: { bg: '#0b1020', node: '#141a2e', text: '#e2e8f0', muted: '#94a3b8', border: '#334155', edge: '#cbd5e1', labelBg: '#0b1020', boundary: '#111827' },
  mono: { bg: '#ffffff', node: '#ffffff', text: '#000000', muted: '#444444', border: '#000000', edge: '#000000', labelBg: '#ffffff', boundary: '#ffffff' },
};

export function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

export function diagramToSvg(p: ArchitectureProject, diagramId: Id, options: Partial<SvgOptions> = {}): string {
  const o = { ...DEFAULT_SVG_OPTIONS, ...options };
  const t = THEMES[o.theme];
  const accent = (name: string) => (o.theme === 'mono' ? '#000000' : (ACCENTS[name] ?? ACCENTS.slate));
  const dia = p.diagrams[diagramId];
  if (!dia) return '<svg xmlns="http://www.w3.org/2000/svg"/>';
  const owner = getDiagramOwner(p, diagramId);
  const nodes = getNodesInDiagram(p, diagramId).filter((n) => isNodeActiveInProfile(p, n.id, o.profileId));
  const visible = new Set(nodes.map((n) => n.id));

  // Bounds
  const boxes: Array<{ x: number; y: number; w: number; h: number }> = [];
  for (const n of nodes) {
    const l = effectiveLayout(p, diagramId, n.id);
    if (l) boxes.push({ x: l.x, y: l.y, w: l.width, h: l.height });
  }
  const ownerPorts = owner ? getPortsOfNode(p, owner.id).filter((x) => dia.boundaryLayout[x.id]) : [];
  for (const bp of ownerPorts) {
    const pos = dia.boundaryLayout[bp.id];
    boxes.push({ x: pos.x, y: pos.y, w: BOUNDARY_SIZE.width, h: BOUNDARY_SIZE.height });
  }
  const minX = boxes.length ? Math.min(...boxes.map((b) => b.x)) : 0;
  const minY = boxes.length ? Math.min(...boxes.map((b) => b.y)) : 0;
  const maxX = boxes.length ? Math.max(...boxes.map((b) => b.x + b.w)) : 400;
  const maxY = boxes.length ? Math.max(...boxes.map((b) => b.y + b.h)) : 200;
  const titleH = o.showTitle ? 44 : 0;
  const ox = o.padding - minX;
  const oy = o.padding + titleH - minY;
  const width = Math.ceil(maxX - minX + o.padding * 2);
  const contentH = Math.ceil(maxY - minY + o.padding * 2 + titleH);

  const parts: string[] = [];
  const defs: string[] = [];
  const markerIds = new Set<string>();
  const marker = (kind: 'arrow' | 'circle', color: string) => {
    const id = `m-${kind}-${color.replace('#', '')}`;
    if (!markerIds.has(id)) {
      markerIds.add(id);
      defs.push(
        kind === 'arrow'
          ? `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${color}"/></marker>`
          : `<marker id="${id}" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6"><circle cx="5" cy="5" r="4" fill="${t.bg}" stroke="${color}" stroke-width="1.5"/></marker>`,
      );
    }
    return `url(#${id})`;
  };

  if (o.showTitle) {
    parts.push(`<text x="${o.padding}" y="${o.padding + 6}" font-size="18" font-weight="600" fill="${t.text}">${escapeXml(owner ? owner.name : p.metadata.name)}</text>`);
    parts.push(`<text x="${o.padding}" y="${o.padding + 26}" font-size="11" fill="${t.muted}">${escapeXml(formatDiagramPath(p, diagramId))}</text>`);
  }

  // Groups first (behind everything)
  for (const n of nodes.filter((x) => getNodeType(x.type).shape === 'group')) {
    const l = effectiveLayout(p, diagramId, n.id)!;
    parts.push(
      `<g><rect x="${l.x + ox}" y="${l.y + oy}" width="${l.width}" height="${l.height}" rx="10" fill="none" stroke="${t.muted}" stroke-dasharray="6 4"/>` +
        `<text x="${l.x + ox + 10}" y="${l.y + oy + 18}" font-size="12" font-weight="600" fill="${t.muted}">${escapeXml(n.name)}</text></g>`,
    );
  }

  // Edges
  const edgeParts: string[] = [];
  const labelParts: string[] = [];
  const usedKinds = new Set<string>();
  // Lines to draw: individual connections, or bundles + remaining singles.
  type Line = { id: string; kindId: string; a: ReturnType<typeof portAnchor>; b: ReturnType<typeof portAnchor>; label: string; extra: number };
  const lines: Line[] = [];
  const kindOf = (c: (typeof p.connections)[string]) => (c.interfaceId ? (p.interfaces[c.interfaceId]?.kind ?? 'data') : 'data');
  if (o.bundleParallel) {
    const { bundles, singles } = bundleConnections(p, diagramId);
    for (const bd of bundles) {
      if (!visible.has(bd.sourceNodeId) || !visible.has(bd.targetNodeId)) continue;
      const kinds = Object.keys(bd.kinds);
      kinds.forEach((k) => usedKinds.add(k));
      lines.push({ id: bd.id, kindId: kinds.length === 1 ? kinds[0] : 'data', a: bundleAnchor(p, diagramId, bd.sourceNodeId, bd.sourceSide), b: bundleAnchor(p, diagramId, bd.targetNodeId, bd.targetSide), label: bundleLabel(bd, (k) => getInterfaceKind(k).label), extra: 1.2 });
    }
    for (const c of singles) if (visible.has(c.sourceNodeId) && visible.has(c.targetNodeId)) lines.push({ id: c.id, kindId: kindOf(c), a: portAnchor(p, diagramId, c.sourcePortId), b: portAnchor(p, diagramId, c.targetPortId), label: connectionLabel(p, c), extra: 0 });
  } else {
    for (const c of Object.values(p.connections).sort((x, y) => (x.id < y.id ? -1 : 1)))
      if (c.diagramId === diagramId && visible.has(c.sourceNodeId) && visible.has(c.targetNodeId))
        lines.push({ id: c.id, kindId: kindOf(c), a: portAnchor(p, diagramId, c.sourcePortId), b: portAnchor(p, diagramId, c.targetPortId), label: connectionLabel(p, c), extra: 0 });
  }
  for (const line of lines) {
    const { a, b } = line;
    if (!a || !b) continue;
    const kindId = line.kindId;
    usedKinds.add(kindId);
    const k = getInterfaceKind(kindId);
    const color = o.theme === 'mono' ? '#000000' : o.theme === 'dark' ? t.edge : (ACCENTS[k.edge.accent] ?? t.edge);
    const { d, mid } = routePath({ ...a, x: a.x + ox, y: a.y + oy }, { ...b, x: b.x + ox, y: b.y + oy }, shiftRoute(dia.edgeRoutes?.[line.id], ox, oy));
    const attrs = [
      `d="${d}"`,
      `fill="none"`,
      `stroke="${color}"`,
      `stroke-width="${k.edge.width + line.extra}"`,
      k.edge.dash ? `stroke-dasharray="${k.edge.dash}"` : '',
      k.edge.markerEnd !== 'none' ? `marker-end="${marker(k.edge.markerEnd, color)}"` : '',
      k.edge.markerStart !== 'none' ? `marker-start="${marker(k.edge.markerStart, color)}"` : '',
    ].filter(Boolean);
    edgeParts.push(`<path ${attrs.join(' ')}/>`);
    if (o.showEdgeLabels) {
      const label = truncate(line.label, 34);
      const w = label.length * 6.1 + 10;
      labelParts.push(
        `<g><rect x="${mid.x - w / 2}" y="${mid.y - 9}" width="${w}" height="18" rx="4" fill="${t.labelBg}" stroke="${t.border}" stroke-width="0.6"/>` +
          `<text x="${mid.x}" y="${mid.y + 4}" font-size="10.5" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" text-anchor="middle" fill="${t.text}">${escapeXml(label)}</text></g>`,
      );
    }
  }
  // Boundary bindings
  for (const b of Object.values(p.boundaryBindings).filter((x) => x.diagramId === diagramId)) {
    const inner = p.ports[b.innerPortId];
    if (!inner || !visible.has(inner.nodeId)) continue;
    const ba = boundaryAnchor(p, diagramId, b.boundaryPortId);
    const ia = portAnchor(p, diagramId, b.innerPortId);
    if (!ba || !ia) continue;
    const isIn = p.ports[b.boundaryPortId]?.direction === 'in';
    const from = isIn ? ba : ia;
    const to = isIn ? ia : ba;
    const { d } = routePath({ ...from, x: from.x + ox, y: from.y + oy }, { ...to, x: to.x + ox, y: to.y + oy }, shiftRoute(dia.edgeRoutes?.[b.id], ox, oy));
    edgeParts.push(`<path d="${d}" fill="none" stroke="${t.muted}" stroke-width="1.3" stroke-dasharray="4 3" marker-end="${marker('arrow', t.muted)}"/>`);
  }
  parts.push(...edgeParts);

  // Boundary blocks
  for (const bp of ownerPorts) {
    const pos = dia.boundaryLayout[bp.id];
    const iface = bp.interfaceId ? p.interfaces[bp.interfaceId] : undefined;
    const peers = [...new Set(externalPeersOfPort(p, bp.id).map((x) => p.nodes[x.peerPort.nodeId]?.name).filter(Boolean))];
    const x = pos.x + ox;
    const y = pos.y + oy;
    parts.push(
      `<g><rect x="${x}" y="${y}" width="${BOUNDARY_SIZE.width}" height="${BOUNDARY_SIZE.height}" rx="${BOUNDARY_SIZE.height / 2}" fill="${t.boundary}" stroke="${t.muted}" stroke-dasharray="5 3"/>` +
        `<text x="${x + 16}" y="${y + 20}" font-size="10" fill="${t.muted}">${bp.direction === 'in' ? 'PUBLIC INPUT' : 'PUBLIC OUTPUT'}${peers.length ? ` · ${bp.direction === 'in' ? 'from' : 'to'} ${escapeXml(truncate(peers.join(', '), 22))}` : ''}</text>` +
        `<text x="${x + 16}" y="${y + 38}" font-size="12" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" fill="${t.text}">${escapeXml(truncate(iface?.name ?? bp.name, 28))}</text>` +
        `<text x="${x + 16}" y="${y + 51}" font-size="9.5" fill="${t.muted}">${escapeXml(truncate(iface?.dataType ?? '', 36))}</text></g>`,
    );
  }

  // Nodes
  for (const n of nodes) {
    const def = getNodeType(n.type);
    if (def.shape === 'group') continue;
    const l = effectiveLayout(p, diagramId, n.id)!;
    const x = l.x + ox;
    const y = l.y + oy;
    const color = accent(n.style.color ?? def.accent);
    const rx = def.shape === 'pill' ? Math.min(28, l.height / 2) : def.shape === 'rounded' ? 14 : 6;
    if (def.shape === 'diamond') {
      parts.push(
        `<g><path d="M ${x + l.width / 2} ${y} L ${x + l.width} ${y + l.height / 2} L ${x + l.width / 2} ${y + l.height} L ${x} ${y + l.height / 2} Z" fill="${t.node}" stroke="${color}" stroke-width="1.5"/>` +
          `<text x="${x + l.width / 2}" y="${y + l.height / 2 + 4}" font-size="12" font-weight="600" text-anchor="middle" fill="${t.text}">${escapeXml(truncate(n.name, 22))}</text></g>`,
      );
      continue;
    }
    if (def.shape === 'note') {
      parts.push(
        `<g><rect x="${x}" y="${y}" width="${l.width}" height="${l.height}" fill="${o.theme === 'light' ? '#fefce8' : t.node}" stroke="${color}"/>` +
          `<text x="${x + 10}" y="${y + 20}" font-size="12" font-weight="600" fill="${t.text}">${escapeXml(truncate(n.name, 30))}</text>` +
          wrapText(n.description || n.shortDescription, Math.floor((l.width - 20) / 6.2), 5)
            .map((line, i) => `<text x="${x + 10}" y="${y + 38 + i * 14}" font-size="10.5" fill="${t.muted}">${escapeXml(line)}</text>`)
            .join('') +
          `</g>`,
      );
      continue;
    }
    const isSafety = n.tags.some((tag) => tag.toLowerCase() === 'safety');
    parts.push(`<g>`);
    parts.push(
      `<rect x="${x}" y="${y}" width="${l.width}" height="${l.height}" rx="${rx}" fill="${t.node}" stroke="${isSafety && o.theme !== 'mono' ? accent('red') : t.border}" stroke-width="${isSafety ? 1.8 : 1}"/>`,
    );
    parts.push(`<rect x="${x}" y="${y + rx}" width="3.5" height="${Math.max(0, l.height - 2 * rx)}" fill="${color}"/>`);
    parts.push(`<text x="${x + 12}" y="${y + 20}" font-size="12.5" font-weight="600" fill="${t.text}">${escapeXml(truncate(n.name, Math.floor((l.width - 40) / 7)))}</text>`);
    const sub = [def.label, n.technicalName].filter(Boolean).join(' · ');
    parts.push(`<text x="${x + 12}" y="${y + 35}" font-size="10" fill="${t.muted}">${escapeXml(truncate(sub, Math.floor((l.width - 24) / 5.6)))}</text>`);
    if (n.childDiagramId) parts.push(`<text x="${x + l.width - 12}" y="${y + 20}" font-size="12" text-anchor="end" fill="${color}">⧉</text>`);
    if (o.showPorts && def.showsPorts) {
      for (const port of getPortsOfNode(p, n.id)) {
        const idx = portRowIndex(p, port);
        const py = y + portOffsetY(idx);
        const left = portSide(p, port) === 'left';
        const iface = port.interfaceId ? p.interfaces[port.interfaceId] : undefined;
        const label = truncate(port.name, Math.floor((l.width / 2 - 14) / 5.8));
        parts.push(`<circle cx="${left ? x : x + l.width}" cy="${py}" r="3.6" fill="${t.node}" stroke="${iface ? accent(getInterfaceKind(iface.kind).edge.accent) : t.muted}" stroke-width="1.4"/>`);
        parts.push(
          `<text x="${left ? x + 9 : x + l.width - 9}" y="${py + 3.5}" font-size="10" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" text-anchor="${left ? 'start' : 'end'}" fill="${t.muted}">${escapeXml(label)}</text>`,
        );
      }
    }
    parts.push(`</g>`);
  }
  parts.push(...labelParts);

  // Legend
  let height = contentH;
  if (o.showLegend && usedKinds.size) {
    const kinds = [...usedKinds].sort().map(getInterfaceKind);
    const ly = contentH - o.padding / 2 + 8;
    let lx = o.padding;
    const items: string[] = [];
    for (const k of kinds) {
      const color = o.theme === 'mono' ? '#000000' : o.theme === 'dark' ? t.edge : (ACCENTS[k.edge.accent] ?? t.edge);
      items.push(
        `<path d="M ${lx} ${ly} L ${lx + 36} ${ly}" stroke="${color}" stroke-width="${k.edge.width}" ${k.edge.dash ? `stroke-dasharray="${k.edge.dash}"` : ''} ${k.edge.markerEnd !== 'none' ? `marker-end="${marker(k.edge.markerEnd, color)}"` : ''}/>` +
          `<text x="${lx + 44}" y="${ly + 4}" font-size="11" fill="${t.text}">${escapeXml(k.label)}</text>`,
      );
      lx += 60 + k.label.length * 6.5;
    }
    parts.push(`<g>${items.join('')}</g>`);
    height += 24;
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif">` +
    `<defs>${defs.join('')}</defs>` +
    `<rect width="100%" height="100%" fill="${t.bg}"/>` +
    parts.join('') +
    `</svg>\n`
  );
}

function wrapText(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.replace(/[#*_`>]/g, '').split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > maxChars) {
      out.push(line.trim());
      line = w;
      if (out.length === maxLines) break;
    } else line += ' ' + w;
  }
  if (out.length < maxLines && line.trim()) out.push(line.trim());
  return out;
}

function shiftRoute(route: import('@/domain/models/types').EdgeRoute | undefined, ox: number, oy: number) {
  return route ? { style: route.style, points: route.points.map((pt) => ({ x: pt.x + ox, y: pt.y + oy })) } : undefined;
}
