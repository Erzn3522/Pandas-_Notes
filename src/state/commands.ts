import type { ArchitectureProject, Id } from '@/domain/models/types';
import {
  addNode,
  addPort,
  connectPorts,
  deleteBindings,
  deleteConnections,
  deleteNodes,
  duplicateNodes,
  ensureChildDiagram,
  extractFragment,
  insertFragment,
  layoutBoundaryPorts,
  setNodeLayout,
  setPortSide,
  type Fragment,
} from '@/domain/operations/operations';
import { getNodeType } from '@/domain/registry/registry';
import { editor, EMPTY_SELECTION } from './store';

/** Editor commands shared by toolbar, keyboard shortcuts and context menus. */

export function defaultInterfaceKind(p: ArchitectureProject | null): string {
  return p?.metadata.templatePacks.includes('ros2') ? 'topic' : 'data';
}

export function defaultComponentType(p: ArchitectureProject | null): string {
  return p?.metadata.templatePacks.includes('ros2') ? 'ros2.node' : 'software';
}

export function addNodeAt(type: string, position: { x: number; y: number }, name?: string): Id | undefined {
  const s = editor();
  const diagramId = s.currentDiagramId;
  if (!diagramId) return;
  const def = getNodeType(type);
  const id = s.commit((d) =>
    addNode(d, {
      diagramId,
      type,
      name: name ?? def.label,
      position: { x: Math.round(position.x / 10) * 10, y: Math.round(position.y / 10) * 10 },
      patch: s.activeProfileId && def.id !== 'group' && def.id !== 'note' ? { profileIds: [s.activeProfileId] } : undefined,
    }),
  );
  if (id) s.setSelection({ ...EMPTY_SELECTION, nodeIds: [id] });
  return id;
}

export function deleteSelection(): void {
  const s = editor();
  const { nodeIds, edgeIds, bindingIds } = s.selection;
  if (!nodeIds.length && !edgeIds.length && !bindingIds.length) return;
  const p = s.project!;
  const childCount = nodeIds.reduce((acc, id) => acc + (p.nodes[id]?.childDiagramId ? 1 : 0), 0);
  if (childCount && !window.confirm(`Delete ${nodeIds.length} component(s)? ${childCount} of them contain internal architecture, which will be deleted too. (Undo is available.)`)) return;
  s.commit((d) => {
    if (edgeIds.length) deleteConnections(d, edgeIds);
    if (bindingIds.length) deleteBindings(d, bindingIds);
    if (nodeIds.length) deleteNodes(d, nodeIds);
  });
  s.clearSelection();
}

export function duplicateSelection(): void {
  const s = editor();
  if (!s.selection.nodeIds.length) return;
  const ids = s.commit((d) => duplicateNodes(d, s.selection.nodeIds));
  if (ids) s.setSelection({ ...EMPTY_SELECTION, nodeIds: ids });
}

let clipboard: Fragment | null = null;
let pasteCount = 0;

export async function copySelection(): Promise<void> {
  const s = editor();
  if (!s.project || !s.selection.nodeIds.length) return;
  clipboard = extractFragment(s.project, s.selection.nodeIds);
  pasteCount = 0;
  try {
    await navigator.clipboard?.writeText(JSON.stringify(clipboard));
  } catch {
    /* system clipboard is optional */
  }
  s.toast(`Copied ${s.selection.nodeIds.length} component(s).`);
}

export async function cutSelection(): Promise<void> {
  await copySelection();
  deleteSelection();
}

export async function paste(at?: { x: number; y: number }): Promise<void> {
  const s = editor();
  const diagramId = s.currentDiagramId;
  if (!s.project || !diagramId) return;
  let frag = clipboard;
  try {
    const text = await navigator.clipboard?.readText();
    if (text?.includes('"hae-fragment"')) {
      const parsed = JSON.parse(text) as Fragment;
      if (parsed.kind === 'hae-fragment') frag = parsed;
    }
  } catch {
    /* permission denied: fall back to the in-app clipboard */
  }
  if (!frag || !frag.rootNodeIds.length) return;
  pasteCount++;
  let offset = { x: 40 * pasteCount, y: 40 * pasteCount };
  if (at) {
    const first = frag.rootLayout[frag.rootNodeIds[0]];
    if (first) offset = { x: at.x - first.x, y: at.y - first.y };
  }
  const ids = s.commit((d) => insertFragment(d, frag!, diagramId, offset));
  if (ids) s.setSelection({ ...EMPTY_SELECTION, nodeIds: ids });
}

export function selectAll(): void {
  const s = editor();
  const p = s.project;
  if (!p || !s.currentDiagramId) return;
  s.setSelection({
    ...EMPTY_SELECTION,
    nodeIds: Object.values(p.nodes).filter((n) => n.diagramId === s.currentDiagramId).map((n) => n.id),
    edgeIds: Object.values(p.connections).filter((c) => c.diagramId === s.currentDiagramId).map((c) => c.id),
  });
}

export function openOrCreateInternalDiagram(nodeId: Id): void {
  const s = editor();
  const n = s.project?.nodes[nodeId];
  if (!n) return;
  if (!getNodeType(n.type).canContainDiagram) {
    s.toast(`A ${getNodeType(n.type).label} cannot contain an internal diagram.`, 'error');
    return;
  }
  const diaId = n.childDiagramId ?? s.commit((d) => ensureChildDiagram(d, nodeId));
  if (diaId) {
    s.openDiagram(diaId);
    s.requestFit();
  }
}

export function addPortToNode(nodeId: Id, direction: 'in' | 'out'): Id | undefined {
  const s = editor();
  const n = s.project?.nodes[nodeId];
  if (!n) return;
  const count = Object.values(s.project!.ports).filter((p) => p.nodeId === nodeId && (direction === 'in' ? p.direction === 'in' : p.direction !== 'in')).length;
  return s.commit((d) => {
    const id = addPort(d, nodeId, { name: `${direction === 'in' ? 'input' : 'output'}_${count + 1}`, direction });
    if (n.childDiagramId) layoutBoundaryPorts(d, n.childDiagramId);
    return id;
  });
}

/** Connect a dragged port to a node body: creates a matching port on the target and connects. */
export function connectToNodeBody(fromPortId: Id, targetNodeId: Id): void {
  const s = editor();
  const p = s.project;
  const from = p?.ports[fromPortId];
  if (!p || !from || !s.currentDiagramId || from.nodeId === targetNodeId) return;
  const diagramId = s.currentDiagramId;
  s.commit((d) => {
    const direction = from.direction === 'in' ? 'out' : 'in';
    const iface = from.interfaceId ? d.interfaces[from.interfaceId] : undefined;
    const name = iface ? iface.name.replace(/^\//, '').split('/').pop() || from.name : from.name;
    const portId = addPort(d, targetNodeId, { name, direction, interfaceId: from.interfaceId });
    connectPorts(d, { diagramId, sourcePortId: from.id, targetPortId: portId, defaultKind: defaultInterfaceKind(d) });
  });
}

/** Drop a dragged port onto empty canvas: create a new component with a matching port and connect. */
export function connectToNewNode(fromPortId: Id, position: { x: number; y: number }): void {
  const s = editor();
  const p = s.project;
  const from = p?.ports[fromPortId];
  if (!p || !from || !s.currentDiagramId) return;
  const diagramId = s.currentDiagramId;
  const type = defaultComponentType(p);
  const newId = s.commit((d) => {
    const def = getNodeType(type);
    const nodeId = addNode(d, {
      diagramId,
      type,
      name: def.label,
      position: { x: position.x, y: position.y - 30 },
      ports: [],
      patch: s.activeProfileId ? { profileIds: [s.activeProfileId] } : undefined,
    });
    const direction = from.direction === 'in' ? 'out' : 'in';
    const portId = addPort(d, nodeId, { name: from.name, direction, interfaceId: from.interfaceId });
    connectPorts(d, { diagramId, sourcePortId: from.id, targetPortId: portId, defaultKind: defaultInterfaceKind(d) });
    return nodeId;
  });
  if (newId) s.setSelection({ ...EMPTY_SELECTION, nodeIds: [newId] });
}

export type AlignMode = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom' | 'hdistribute' | 'vdistribute';

export function alignSelection(mode: AlignMode): void {
  const s = editor();
  const p = s.project;
  const dia = s.currentDiagramId;
  if (!p || !dia) return;
  const ids = s.selection.nodeIds.filter((id) => p.diagrams[dia].layout[id]);
  if (ids.length < 2) return;
  const ls = ids.map((id) => ({ id, ...p.diagrams[dia].layout[id] }));
  const minX = Math.min(...ls.map((l) => l.x));
  const maxX = Math.max(...ls.map((l) => l.x + l.width));
  const minY = Math.min(...ls.map((l) => l.y));
  const maxY = Math.max(...ls.map((l) => l.y + l.height));
  s.commit((d) => {
    const set = (id: Id, patch: { x?: number; y?: number }) => setNodeLayout(d, dia, id, patch);
    if (mode === 'left') ls.forEach((l) => set(l.id, { x: minX }));
    if (mode === 'right') ls.forEach((l) => set(l.id, { x: maxX - l.width }));
    if (mode === 'hcenter') ls.forEach((l) => set(l.id, { x: Math.round((minX + maxX) / 2 - l.width / 2) }));
    if (mode === 'top') ls.forEach((l) => set(l.id, { y: minY }));
    if (mode === 'bottom') ls.forEach((l) => set(l.id, { y: maxY - l.height }));
    if (mode === 'vcenter') ls.forEach((l) => set(l.id, { y: Math.round((minY + maxY) / 2 - l.height / 2) }));
    if (mode === 'hdistribute') {
      const sorted = [...ls].sort((a, b) => a.x - b.x);
      const total = sorted.reduce((acc, l) => acc + l.width, 0);
      const gap = (maxX - minX - total) / (sorted.length - 1);
      let x = minX;
      sorted.forEach((l) => {
        set(l.id, { x: Math.round(x) });
        x += l.width + gap;
      });
    }
    if (mode === 'vdistribute') {
      const sorted = [...ls].sort((a, b) => a.y - b.y);
      const total = sorted.reduce((acc, l) => acc + l.height, 0);
      const gap = (maxY - minY - total) / (sorted.length - 1);
      let y = minY;
      sorted.forEach((l) => {
        set(l.id, { y: Math.round(y) });
        y += l.height + gap;
      });
    }
  });
}

/**
 * Put every port of the given nodes on the side facing the component(s) it is connected to
 * (in the current diagram), so connections stop crossing over their own node.
 */
export function autoOrientPorts(nodeIds: Id[]): void {
  const s = editor();
  const p = s.project;
  const dia = s.currentDiagramId;
  if (!p || !dia) return;
  const center = (nodeId: Id) => {
    const l = p.diagrams[dia].layout[nodeId];
    return l ? l.x + l.width / 2 : null;
  };
  const boundaryCenter = (portId: Id) => {
    const b = p.diagrams[dia].boundaryLayout[portId];
    return b ? b.x + 115 : null;
  };
  s.commit((d) => {
    for (const nodeId of nodeIds) {
      const me = center(nodeId);
      if (me === null) continue;
      for (const port of Object.values(p.ports).filter((x) => x.nodeId === nodeId)) {
        const peers: number[] = [];
        for (const c of Object.values(p.connections)) {
          if (c.diagramId !== dia) continue;
          if (c.sourcePortId === port.id) peers.push(center(c.targetNodeId) ?? me);
          if (c.targetPortId === port.id) peers.push(center(c.sourceNodeId) ?? me);
        }
        for (const b of Object.values(p.boundaryBindings)) if (b.diagramId === dia && b.innerPortId === port.id) peers.push(boundaryCenter(b.boundaryPortId) ?? me);
        if (!peers.length) continue;
        const avg = peers.reduce((a, x) => a + x, 0) / peers.length;
        setPortSide(d, port.id, avg < me ? 'left' : 'right');
      }
    }
  });
}
