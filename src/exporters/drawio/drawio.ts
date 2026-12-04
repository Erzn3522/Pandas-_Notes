import type { ArchNode, ArchitectureProject, Id, Port } from '@/domain/models/types';
import { getDescendantDiagramIds, getDiagramOwner, getNodesInDiagram, getParentDiagramId, getPortsOfNode } from '@/domain/hierarchy/hierarchy';
import { getInterfaceKind, getNodeType, listInterfaceKinds } from '@/domain/registry/registry';
import { BOUNDARY_SIZE, effectiveLayout, portOffsetY, portRowIndex, portSide } from '@/domain/graph/geometry';
import { connectionLabel, externalPeersOfPort } from '@/domain/interfaces/resolution';
import { isNodeActiveInProfile } from '@/domain/profiles/profiles';
import { diagramsForScope, type ExportScope } from '../common';
import { bundleConnections, bundleLabel } from '@/domain/graph/bundles';
import { ACCENTS, escapeXml } from '../svg/svg';

/**
 * draw.io (diagrams.net) export — one-way, layout-faithful.
 *
 * Every hierarchy level becomes a page of one .drawio file; components with an internal
 * diagram link to that page (draw.io "data:page/id," links), inner pages link back up.
 * Ports are child cells of their component and connections attach to ports, so moving a
 * component in draw.io keeps its connections. Cell ids derive from model ids, so the same
 * model always produces the same file (Git-friendly).
 */

export interface DrawioOptions {
  includeLegend: boolean;
  includeMetadata: boolean;
  /** 'all': every component; 'filter': only those active in profileId; 'layers': one draw.io layer per profile. */
  profileMode: 'all' | 'filter' | 'layers';
  profileId: Id | null;
  theme: 'light' | 'mono';
  /** One line per component pair instead of one per connection. */
  bundleParallel: boolean;
}

export const DEFAULT_DRAWIO_OPTIONS: DrawioOptions = { bundleParallel: false, includeLegend: true, includeMetadata: true, profileMode: 'all', profileId: null, theme: 'light' };

const PORT = 8;
const SHARED_LAYER = '1';

const esc = escapeXml;
const style = (parts: Record<string, string | number | boolean | undefined>) =>
  Object.entries(parts)
    .filter(([, v]) => v !== undefined && v !== false)
    .map(([k, v]) => (v === true ? `${k}=1` : `${k}=${v}`))
    .join(';') + ';';

export const cellId = {
  node: (id: Id) => `n:${id}`,
  port: (id: Id) => `p:${id}`,
  edge: (id: Id) => `e:${id}`,
  boundary: (portId: Id) => `b:${portId}`,
  binding: (id: Id) => `bd:${id}`,
  layer: (profileId: Id) => `layer:${profileId}`,
  bundle: (bundleId: string) => bundleId,
};

interface PageInfo {
  diagramId: Id;
  name: string;
}

export interface DrawioExport {
  xml: string;
  pages: Array<PageInfo & { components: number; connections: number }>;
}

export function exportDrawio(p: ArchitectureProject, scope: ExportScope, options: Partial<DrawioOptions> = {}): DrawioExport {
  const o = { ...DEFAULT_DRAWIO_OPTIONS, ...options };
  const filterProfile = o.profileMode === 'filter' ? o.profileId : null;
  const diagrams = diagramsForScope(p, scope, (d) => getDescendantDiagramIds(p, d)).filter((d) => {
    const owner = getDiagramOwner(p, d);
    if (owner && !isNodeActiveInProfile(p, owner.id, filterProfile)) return false;
    return getNodesInDiagram(p, d).length > 0;
  });
  const exported = new Set(diagrams);
  const pages: DrawioExport['pages'] = [];
  const body = diagrams.map((d) => {
    const owner = getDiagramOwner(p, d);
    const name = owner ? owner.name : p.metadata.name;
    const { xml, components, connections } = page(p, d, o, exported);
    pages.push({ diagramId: d, name, components, connections });
    return `  <diagram id="${esc(d)}" name="${esc(name)}">\n${xml}  </diagram>\n`;
  });
  const xml = `<mxfile host="hierarchical-architecture-editor" type="device">\n${body.join('')}</mxfile>\n`;
  return { xml, pages };
}

function accent(o: DrawioOptions, name: string): string {
  return o.theme === 'mono' ? '#000000' : (ACCENTS[name] ?? ACCENTS.slate);
}

function nodeStyle(n: ArchNode, o: DrawioOptions, hasChildren: boolean): string {
  const def = getNodeType(n.type);
  const color = accent(o, n.style.color ?? def.accent);
  const safety = n.tags.some((t) => t.toLowerCase() === 'safety');
  const base = {
    html: true,
    whiteSpace: 'wrap',
    verticalAlign: 'top',
    align: 'left',
    spacingLeft: 10,
    spacingTop: 4,
    fontSize: 12,
    fillColor: o.theme === 'mono' ? '#ffffff' : hasChildren ? '#f5f7ff' : '#ffffff',
    strokeColor: safety && o.theme !== 'mono' ? '#b91c1c' : color,
    strokeWidth: safety ? 2 : hasChildren ? 1.5 : 1,
  };
  switch (def.shape) {
    case 'rounded':
      return style({ rounded: true, arcSize: 10, ...base, dashed: def.id === 'external' });
    case 'pill':
      return style({ rounded: true, arcSize: 50, ...base });
    case 'cylinder':
      return style({ shape: 'cylinder3', boundedLbl: true, size: 8, ...base, spacingTop: 14 });
    case 'diamond':
      return style({ rhombus: true, ...base, align: 'center', verticalAlign: 'middle', spacingLeft: 0 });
    case 'note':
      return style({ shape: 'note', size: 14, ...base, fillColor: o.theme === 'mono' ? '#ffffff' : '#fefce8' });
    case 'group':
      return style({ rounded: true, arcSize: 4, container: true, ...base, fillColor: 'none', dashed: true, strokeColor: o.theme === 'mono' ? '#000000' : '#94a3b8', fontStyle: 1 });
    default:
      return style({ rounded: true, arcSize: 4, ...base });
  }
}

function nodeLabel(n: ArchNode, o: DrawioOptions): string {
  const def = getNodeType(n.type);
  if (def.shape === 'note') return `<b>${esc(n.name)}</b><br>${esc(n.description || n.shortDescription)}`;
  if (def.shape === 'group') return esc(n.name);
  const sub = [def.label, n.technicalName].filter(Boolean).join(' · ');
  return `<b>${esc(n.name)}</b><br><span style="font-size:10px;color:${o.theme === 'mono' ? '#444444' : '#64748b'}">${esc(sub)}</span>`;
}

function metadataAttrs(n: ArchNode, o: DrawioOptions): string {
  if (!o.includeMetadata) return '';
  const attrs: Record<string, string> = {
    type: getNodeType(n.type).label,
    technicalName: n.technicalName,
    shortDescription: n.shortDescription,
    status: n.status,
    phase: n.phase,
    technologies: n.technologies.join(', '),
    algorithms: n.algorithms.join('; '),
    tags: n.tags.join(', '),
    modelId: n.id,
  };
  return Object.entries(attrs)
    .filter(([, v]) => v)
    .map(([k, v]) => ` ${k}="${esc(v)}"`)
    .join('');
}

/** Generate one page (mxGraphModel) for a diagram. */
function page(p: ArchitectureProject, diagramId: Id, o: DrawioOptions, exported: Set<Id>): { xml: string; components: number; connections: number } {
  const dia = p.diagrams[diagramId];
  const filterProfile = o.profileMode === 'filter' ? o.profileId : null;
  const nodes = getNodesInDiagram(p, diagramId).filter((n) => isNodeActiveInProfile(p, n.id, filterProfile));
  const visible = new Set(nodes.map((n) => n.id));
  const cells: string[] = ['        <mxCell id="0" />'];

  // Layers: "Shared" is the default layer; in layers mode each profile gets its own.
  const profiles = Object.values(p.profiles).sort((a, b) => a.name.localeCompare(b.name));
  const useLayers = o.profileMode === 'layers' && profiles.length > 0;
  cells.push(`        <mxCell id="${SHARED_LAYER}" value="${useLayers ? 'Shared' : ''}" parent="0" />`);
  if (useLayers) for (const pr of profiles) cells.push(`        <mxCell id="${esc(cellId.layer(pr.id))}" value="${esc(pr.name)}" parent="0" />`);
  const layerOf = (n: ArchNode | undefined) => (useLayers && n && n.profileIds.length ? cellId.layer(n.profileIds[0]) : SHARED_LAYER);

  let minX = Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  // Groups first so they render behind components.
  const ordered = [...nodes.filter((n) => getNodeType(n.type).shape === 'group'), ...nodes.filter((n) => getNodeType(n.type).shape !== 'group')];
  for (const n of ordered) {
    const l = effectiveLayout(p, diagramId, n.id);
    if (!l) continue;
    minX = Math.min(minX, l.x);
    minY = Math.min(minY, l.y);
    maxY = Math.max(maxY, l.y + l.height);
    const def = getNodeType(n.type);
    const hasChildren = !!n.childDiagramId && exported.has(n.childDiagramId);
    const link = hasChildren ? ` link="data:page/id,${esc(n.childDiagramId!)}"` : '';
    const tooltip = hasChildren ? ' tooltip="Open internal architecture"' : '';
    cells.push(
      `        <object id="${esc(cellId.node(n.id))}" label="${esc(nodeLabel(n, o))}"${metadataAttrs(n, o)}${link}${tooltip}>\n` +
        `          <mxCell style="${esc(nodeStyle(n, o, hasChildren))}" vertex="1" parent="${esc(layerOf(n))}">\n` +
        `            <mxGeometry x="${l.x}" y="${l.y}" width="${l.width}" height="${l.height}" as="geometry" />\n` +
        `          </mxCell>\n        </object>`,
    );
    if (!def.showsPorts) continue;
    for (const port of getPortsOfNode(p, n.id)) cells.push(portCell(p, port, l.width, l.height, def.shape === 'diamond', o));
  }

  // Boundary blocks (public ports of the subsystem owning this level).
  if (dia.ownerNodeId) {
    for (const port of getPortsOfNode(p, dia.ownerNodeId)) {
      const pos = dia.boundaryLayout[port.id];
      if (!pos) continue;
      minX = Math.min(minX, pos.x);
      minY = Math.min(minY, pos.y);
      maxY = Math.max(maxY, pos.y + BOUNDARY_SIZE.height);
      const iface = port.interfaceId ? p.interfaces[port.interfaceId] : undefined;
      const peers = [...new Set(externalPeersOfPort(p, port.id).map((x) => p.nodes[x.peerPort.nodeId]?.name).filter(Boolean))];
      const head = `${port.direction === 'in' ? 'PUBLIC INPUT' : 'PUBLIC OUTPUT'}${peers.length ? ` · ${port.direction === 'in' ? 'from' : 'to'} ${peers.join(', ')}` : ''}`;
      const label = `<span style="font-size:9px;color:#94a3b8">${esc(head)}</span><br><font face="monospace">${esc(iface?.name ?? port.name)}</font>${iface?.dataType ? `<br><span style="font-size:9px;color:#64748b">${esc(iface.dataType)}</span>` : ''}`;
      cells.push(
        `        <mxCell id="${esc(cellId.boundary(port.id))}" value="${esc(label)}" style="${esc(
          style({ rounded: true, arcSize: 50, html: true, whiteSpace: 'wrap', align: 'left', spacingLeft: 16, fontSize: 11, dashed: true, fillColor: '#ffffff', strokeColor: o.theme === 'mono' ? '#000000' : '#94a3b8' }),
        )}" vertex="1" parent="${SHARED_LAYER}">\n          <mxGeometry x="${pos.x}" y="${pos.y}" width="${BOUNDARY_SIZE.width}" height="${BOUNDARY_SIZE.height}" as="geometry" />\n        </mxCell>`,
      );
    }
  }

  // Connections, port to port.
  const kindsUsed = new Set<string>();
  let connections = 0;
  const routes = dia.edgeRoutes ?? {};
  const bundled = new Set<Id>();
  if (o.bundleParallel) {
    for (const bd of bundleConnections(p, diagramId).bundles) {
      if (!visible.has(bd.sourceNodeId) || !visible.has(bd.targetNodeId)) continue;
      bd.connectionIds.forEach((id) => bundled.add(id));
      const kinds = Object.keys(bd.kinds);
      kinds.forEach((k) => kindsUsed.add(k));
      const kindId = kinds.length === 1 ? kinds[0] : 'data';
      const st = edgeStyle(kindId, o, routes[bd.id]?.style, bd.sourceSide, bd.targetSide).replace(/strokeWidth=([\d.]+)/, (_, w) => `strokeWidth=${Number(w) + 1.2}`);
      const layer = layerOf(p.nodes[bd.sourceNodeId]?.profileIds.length ? p.nodes[bd.sourceNodeId] : p.nodes[bd.targetNodeId]);
      cells.push(edgeCell(cellId.bundle(bd.id), bundleLabel(bd, (k) => getInterfaceKind(k).label), st, cellId.node(bd.sourceNodeId), cellId.node(bd.targetNodeId), layer, routes[bd.id]?.points ?? []));
      connections += bd.connectionIds.length;
    }
  }
  for (const c of Object.values(p.connections).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (c.diagramId !== diagramId || !visible.has(c.sourceNodeId) || !visible.has(c.targetNodeId) || bundled.has(c.id)) continue;
    const kindId = c.interfaceId ? (p.interfaces[c.interfaceId]?.kind ?? 'data') : 'data';
    kindsUsed.add(kindId);
    const sp = p.ports[c.sourcePortId];
    const tp = p.ports[c.targetPortId];
    if (!sp || !tp) continue;
    const layer = layerOf(p.nodes[c.sourceNodeId]?.profileIds.length ? p.nodes[c.sourceNodeId] : p.nodes[c.targetNodeId]);
    cells.push(
      edgeCell(cellId.edge(c.id), connectionLabel(p, c), edgeStyle(kindId, o, routes[c.id]?.style, portSide(p, sp), portSide(p, tp)), cellId.port(sp.id), cellId.port(tp.id), layer, routes[c.id]?.points ?? []),
    );
    connections++;
  }
  // Boundary bindings (boundary block ↔ internal port).
  for (const b of Object.values(p.boundaryBindings).sort((a, b2) => (a.id < b2.id ? -1 : 1))) {
    if (b.diagramId !== diagramId) continue;
    const inner = p.ports[b.innerPortId];
    const bp = p.ports[b.boundaryPortId];
    if (!inner || !bp || !visible.has(inner.nodeId) || !dia.boundaryLayout[bp.id]) continue;
    const isIn = bp.direction === 'in';
    const st = style({
      html: true,
      endArrow: 'block',
      endFill: true,
      dashed: true,
      dashPattern: '4 3',
      strokeColor: o.theme === 'mono' ? '#000000' : '#94a3b8',
      ...routeStyle(routes[b.id]?.style),
      ...(isIn ? { exitX: 1, exitY: 0.5, exitDx: 0, exitDy: 0 } : { entryX: 0, entryY: 0.5, entryDx: 0, entryDy: 0 }),
    });
    cells.push(
      edgeCell(
        cellId.binding(b.id),
        '',
        st,
        isIn ? cellId.boundary(bp.id) : cellId.port(inner.id),
        isIn ? cellId.port(inner.id) : cellId.boundary(bp.id),
        SHARED_LAYER,
        routes[b.id]?.points ?? [],
      ),
    );
  }

  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxY = 0;
  }
  // "Up one level" link on inner pages.
  const parent = getParentDiagramId(p, diagramId);
  if (parent && exported.has(parent)) {
    const parentName = getDiagramOwner(p, parent)?.name ?? p.metadata.name;
    cells.push(
      `        <UserObject id="up:${esc(diagramId)}" label="${esc(`↑ ${parentName}`)}" link="data:page/id,${esc(parent)}">\n` +
        `          <mxCell style="${esc(style({ text: true, html: true, fontSize: 12, fontColor: o.theme === 'mono' ? '#000000' : '#2563eb', align: 'left', verticalAlign: 'middle' }))}" vertex="1" parent="${SHARED_LAYER}">\n` +
        `            <mxGeometry x="${minX}" y="${minY - 50}" width="260" height="24" as="geometry" />\n          </mxCell>\n        </UserObject>`,
    );
  }
  if (o.includeLegend && kindsUsed.size) cells.push(...legend([...kindsUsed], o, minX, maxY + 40, diagramId));

  const xml =
    `    <mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="0" pageScale="1" math="0" shadow="0">\n` +
    `      <root>\n${cells.join('\n')}\n      </root>\n    </mxGraphModel>\n`;
  return { xml, components: nodes.length, connections };
}

function portCell(p: ArchitectureProject, port: Port, width: number, height: number, diamond: boolean, o: DrawioOptions): string {
  const side = portSide(p, port);
  const iface = port.interfaceId ? p.interfaces[port.interfaceId] : undefined;
  const color = iface ? accent(o, getInterfaceKind(iface.kind).edge.accent) : o.theme === 'mono' ? '#000000' : '#94a3b8';
  const y = diamond ? height / 2 : portOffsetY(portRowIndex(p, port));
  const x = side === 'left' ? -PORT / 2 : width - PORT / 2;
  const st = style({
    ellipse: true,
    html: true,
    aspect: 'fixed',
    fillColor: '#ffffff',
    strokeColor: color,
    strokeWidth: 1.5,
    fontSize: 9,
    fontFamily: 'monospace',
    fontColor: o.theme === 'mono' ? '#444444' : '#64748b',
    labelPosition: side === 'left' ? 'right' : 'left',
    align: side === 'left' ? 'left' : 'right',
    verticalLabelPosition: 'middle',
    verticalAlign: 'middle',
    spacingLeft: side === 'left' ? 4 : 0,
    spacingRight: side === 'left' ? 0 : 4,
    movable: 0,
    resizable: 0,
    rotatable: 0,
    portConstraint: side === 'left' ? 'west' : 'east',
  });
  const tooltip = [iface ? `${iface.name} (${getInterfaceKind(iface.kind).label})` : 'no interface', iface?.dataType].filter(Boolean).join(' · ');
  return (
    `        <object id="${esc(cellId.port(port.id))}" label="${esc(port.name)}" tooltip="${esc(tooltip)}">\n` +
    `          <mxCell style="${esc(st)}" vertex="1" connectable="1" parent="${esc(cellId.node(port.nodeId))}">\n` +
    `            <mxGeometry x="${x}" y="${y - PORT / 2}" width="${PORT}" height="${PORT}" as="geometry" />\n` +
    `          </mxCell>\n        </object>`
  );
}

function routeStyle(route: 'bezier' | 'orthogonal' | 'straight' | undefined): Record<string, string | number | boolean> {
  if (route === 'straight') return { edgeStyle: 'none' };
  if (route === 'orthogonal') return { edgeStyle: 'orthogonalEdgeStyle', rounded: true };
  return { edgeStyle: 'orthogonalEdgeStyle', curved: true, rounded: true };
}

const marker = (m: 'arrow' | 'circle' | 'none') => (m === 'arrow' ? { arrow: 'block', fill: true } : m === 'circle' ? { arrow: 'oval', fill: false } : { arrow: 'none', fill: false });

function edgeStyle(kindId: string, o: DrawioOptions, route: 'bezier' | 'orthogonal' | 'straight' | undefined, srcSide: 'left' | 'right', tgtSide: 'left' | 'right'): string {
  const k = getInterfaceKind(kindId);
  const end = marker(k.edge.markerEnd);
  const start = marker(k.edge.markerStart);
  return style({
    html: true,
    ...routeStyle(route),
    strokeColor: accent(o, k.edge.accent),
    strokeWidth: k.edge.width,
    dashed: !!k.edge.dash,
    dashPattern: k.edge.dash ?? undefined,
    endArrow: end.arrow,
    endFill: end.fill ? 1 : 0,
    startArrow: start.arrow,
    startFill: start.fill ? 1 : 0,
    exitX: srcSide === 'left' ? 0 : 1,
    exitY: 0.5,
    exitDx: 0,
    exitDy: 0,
    entryX: tgtSide === 'left' ? 0 : 1,
    entryY: 0.5,
    entryDx: 0,
    entryDy: 0,
    fontFamily: 'monospace',
    fontSize: 10,
    labelBackgroundColor: '#ffffff',
  });
}

function edgeCell(id: string, label: string, st: string, source: string, target: string, parent: string, points: Array<{ x: number; y: number }>): string {
  const pts = points.length ? `\n            <Array as="points">\n${points.map((pt) => `              <mxPoint x="${pt.x}" y="${pt.y}" />`).join('\n')}\n            </Array>\n          ` : '';
  return (
    `        <mxCell id="${esc(id)}" value="${esc(label)}" style="${esc(st)}" edge="1" parent="${esc(parent)}" source="${esc(source)}" target="${esc(target)}">\n` +
    `          <mxGeometry relative="1" as="geometry">${pts}</mxGeometry>\n        </mxCell>`
  );
}

function legend(kinds: string[], o: DrawioOptions, x: number, y: number, diagramId: Id): string[] {
  const defs = listInterfaceKinds().filter((k) => kinds.includes(k.id));
  const cells: string[] = [];
  defs.forEach((k, i) => {
    const yy = y + i * 24;
    const end = marker(k.edge.markerEnd);
    const st = style({
      html: true,
      strokeColor: accent(o, k.edge.accent),
      strokeWidth: k.edge.width,
      dashed: !!k.edge.dash,
      dashPattern: k.edge.dash ?? undefined,
      endArrow: end.arrow,
      endFill: end.fill ? 1 : 0,
    });
    cells.push(
      `        <mxCell id="legend:${esc(diagramId)}:${esc(k.id)}" value="" style="${esc(st)}" edge="1" parent="${SHARED_LAYER}">\n` +
        `          <mxGeometry relative="1" as="geometry">\n            <mxPoint x="${x}" y="${yy}" as="sourcePoint" />\n            <mxPoint x="${x + 50}" y="${yy}" as="targetPoint" />\n          </mxGeometry>\n        </mxCell>`,
      `        <mxCell id="legend-label:${esc(diagramId)}:${esc(k.id)}" value="${esc(k.label)}" style="${esc(style({ text: true, html: true, fontSize: 11, align: 'left', verticalAlign: 'middle' }))}" vertex="1" parent="${SHARED_LAYER}">\n` +
        `          <mxGeometry x="${x + 60}" y="${yy - 10}" width="200" height="20" as="geometry" />\n        </mxCell>`,
    );
  });
  return cells;
}
