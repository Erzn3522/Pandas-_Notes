import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection as RFConnection,
  type Edge,
  type EdgeChange,
  type FinalConnectionState,
  type NodeChange,
  type OnConnectEnd,
} from '@xyflow/react';
import { ClipboardPaste, Copy, Layers, LayoutGrid, Maximize, Plus, SquareArrowOutUpRight, Trash2 } from 'lucide-react';
import type { Id } from '@/domain/models/types';
import { bindBoundaryPort, connectPorts, deleteBindings, deleteConnections, instantiateTemplate, reconnect, saveNodeAsTemplate, setEdgeRoute, setBoundaryPosition, setNodeLayout } from '@/domain/operations/operations';
import { getNodeType, listNodeTypes } from '@/domain/registry/registry';
import { TypeIcon } from '@/components/Icon';
import { useEditor, editor, EMPTY_SELECTION, type Selection } from '@/state/store';
import { useValidation } from '@/state/useDerived';
import {
  addNodeAt,
  addPortToNode,
  autoOrientPorts,
  connectToNewNode,
  connectToNodeBody,
  copySelection,
  defaultInterfaceKind,
  deleteSelection,
  duplicateSelection,
  openOrCreateInternalDiagram,
  paste,
  selectAll,
} from '@/state/commands';
import { ArchNodeView } from './nodes/ArchNodeView';
import { BoundaryNodeView } from './nodes/BoundaryNodeView';
import { BindingEdge, EdgeMarkerDefs, InterfaceEdge } from './edges/InterfaceEdge';
import { BOUNDARY_HANDLE, bindingEdgeId, boundaryNodeId, buildFlow, indexIssues, type FlowNode } from './flowModel';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { runAutoLayout } from './autoLayout';
import { FLUSH_GEOMETRY_EVENT } from './canvasEvents';
import { useStableItems } from './stableFlow';
import { bundleConnections, isBundleId } from '@/domain/graph/bundles';
import { selectAllConnections } from '@/features/inspector/Inspector';

const nodeTypes = { arch: ArchNodeView, boundary: BoundaryNodeView };
const edgeTypes = { iface: InterfaceEdge, binding: BindingEdge };
export const DND_MIME = 'application/x-hae-node-type';
export const DND_TEMPLATE_MIME = 'application/x-hae-template';

const isBoundary = (id: string) => id.startsWith('boundary:');
type Geo = { x?: number; y?: number; width?: number; height?: number };

const boundaryPortOf = (id: string) => id.slice('boundary:'.length);

export function Canvas() {
  const diagramId = useEditor((s) => s.currentDiagramId);
  if (!diagramId) return null;
  // A fresh React Flow instance per diagram: each level has its own viewport and history.
  return (
    <ReactFlowProvider key={diagramId}>
      <Flow diagramId={diagramId} />
    </ReactFlowProvider>
  );
}

function Flow({ diagramId }: { diagramId: Id }) {
  const project = useEditor((s) => s.project)!;
  const selection = useEditor((s) => s.selection);
  const activeProfileId = useEditor((s) => s.activeProfileId);
  const focusRequest = useEditor((s) => s.focusRequest);
  const fitRequest = useEditor((s) => s.fitRequest);
  const prefs = useEditor((s) => s.prefs);
  const issues = useValidation();
  const rf = useReactFlow();
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const wrapper = useRef<HTMLDivElement>(null);

  const issueIndex = useMemo(() => indexIssues(project, issues), [project, issues]);
  const { nodes: rawNodes, edges: rawEdges } = useMemo(
    () => buildFlow(project, diagramId, selection, activeProfileId, issueIndex, { edgeLabels: prefs.edgeLabels, bundle: prefs.bundleEdges }),
    [project, diagramId, selection, activeProfileId, issueIndex, prefs.edgeLabels, prefs.bundleEdges],
  );
  // Keep object identity for unchanged nodes/edges so memoized renderers skip them.
  const nodes = useStableItems(rawNodes);
  const edges = useStableItems(rawEdges);
  const initialViewport = useRef(editor().viewports[diagramId] ?? project.diagrams[diagramId]?.viewport ?? null);

  // ── live geometry during drag/resize ──
  // While dragging or resizing, positions/sizes live only here (React Flow gets them directly);
  // the canonical project is written once when the gesture ends → one undo step, no per-frame
  // model updates, validation or panel re-renders.
  const [overrides, setOverrides] = useState<Map<string, Geo>>(() => new Map());
  const overridesRef = useRef(overrides);
  const updateOverrides = useCallback((fn: (m: Map<string, Geo>) => void) => {
    const next = new Map(overridesRef.current);
    fn(next);
    overridesRef.current = next;
    setOverrides(next);
  }, []);
  const flushGeometry = useCallback(() => {
    const pending = overridesRef.current;
    if (!pending.size) return;
    overridesRef.current = new Map();
    setOverrides(overridesRef.current);
    editor().commit((d) => {
      for (const [id, g] of pending) {
        if (isBoundary(id)) {
          if (g.x !== undefined && g.y !== undefined) setBoundaryPosition(d, diagramId, boundaryPortOf(id), { x: g.x, y: g.y });
        } else setNodeLayout(d, diagramId, id, g);
      }
    });
  }, [diagramId]);
  useEffect(() => {
    // Node resizers (inside node components) signal the end of a resize via this event.
    const onFlush = () => flushGeometry();
    window.addEventListener(FLUSH_GEOMETRY_EVENT, onFlush);
    return () => window.removeEventListener(FLUSH_GEOMETRY_EVENT, onFlush);
  }, [flushGeometry]);
  const displayNodes = useMemo(
    () =>
      overrides.size
        ? nodes.map((n) => {
            const o = overrides.get(n.id);
            return o ? { ...n, position: { x: o.x ?? n.position.x, y: o.y ?? n.position.y }, width: o.width ?? n.width, height: o.height ?? n.height } : n;
          })
        : nodes,
    [nodes, overrides],
  );

  // ── focus & fit requests ──
  useEffect(() => {
    if (!focusRequest) return;
    const t = setTimeout(() => {
      const ids = focusRequest.nodeIds.filter((id) => rf.getNode(id));
      if (ids.length) rf.fitView({ nodes: ids.map((id) => ({ id })), duration: 300, maxZoom: 1.1, padding: 0.6 });
    }, 60);
    return () => clearTimeout(t);
  }, [focusRequest, rf]);
  const firstFit = useRef(true);
  useEffect(() => {
    if (firstFit.current) {
      firstFit.current = false;
      return;
    }
    rf.fitView({ duration: 250, padding: 0.15 });
  }, [fitRequest, rf]);

  // ── selection ──
  const applySelect = useCallback((changes: Array<{ id: string; selected: boolean }>, kind: 'node' | 'edge') => {
    const sel: Selection = { ...editor().selection };
    const nodeIds = new Set(sel.nodeIds);
    const edgeIds = new Set(sel.edgeIds);
    const bindingIds = new Set(sel.bindingIds);
    let boundary = sel.boundaryPortId;
    for (const c of changes) {
      if (kind === 'node') {
        if (isBoundary(c.id)) boundary = c.selected ? boundaryPortOf(c.id) : boundary === boundaryPortOf(c.id) ? null : boundary;
        else if (c.selected) nodeIds.add(c.id);
        else nodeIds.delete(c.id);
      } else if (isBundleId(c.id)) {
        // A bundled line stands for all its member connections.
        const members = bundleConnections(editor().project!, diagramId).bundles.find((b) => b.id === c.id)?.connectionIds ?? [];
        members.forEach((m) => (c.selected ? edgeIds.add(m) : edgeIds.delete(m)));
      } else if (c.id.startsWith('bind:')) {
        if (c.selected) bindingIds.add(c.id.slice(5));
        else bindingIds.delete(c.id.slice(5));
      } else if (c.selected) edgeIds.add(c.id);
      else edgeIds.delete(c.id);
    }
    editor().setSelection({ nodeIds: [...nodeIds], edgeIds: [...edgeIds], bindingIds: [...bindingIds], boundaryPortId: boundary, interfaceId: null });
  }, []);

  const onNodesChange = useCallback(
    (changes: NodeChange<FlowNode>[]) => {
      const selects = changes.filter((c): c is Extract<NodeChange<FlowNode>, { type: 'select' }> => c.type === 'select');
      if (selects.length) applySelect(selects, 'node');
      const geo = changes.filter(
        (c): c is Extract<NodeChange<FlowNode>, { type: 'position' | 'dimensions' }> =>
          (c.type === 'position' && !!c.position) || (c.type === 'dimensions' && !!c.resizing && !!c.dimensions),
      );
      if (!geo.length) return;
      updateOverrides((m) => {
        for (const c of geo) {
          const cur = m.get(c.id) ?? {};
          if (c.type === 'position' && c.position) m.set(c.id, { ...cur, x: Math.round(c.position.x), y: Math.round(c.position.y) });
          else if (c.type === 'dimensions' && c.dimensions && !isBoundary(c.id))
            m.set(c.id, { ...cur, width: Math.round(c.dimensions.width), height: Math.round(c.dimensions.height) });
        }
      });
    },
    [applySelect, updateOverrides],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      const selects = changes.filter((c): c is Extract<EdgeChange, { type: 'select' }> => c.type === 'select');
      if (selects.length) applySelect(selects, 'edge');
    },
    [applySelect],
  );

  // ── connections ──
  const isValidConnection = useCallback(
    (c: RFConnection | Edge) => {
      if (!c.source || !c.target || c.source === c.target) return false;
      const p = editor().project!;
      const sb = isBoundary(c.source);
      const tb = isBoundary(c.target);
      if (sb && tb) return false;
      if (sb || tb) {
        const bp = p.ports[boundaryPortOf(sb ? c.source : c.target)];
        const ip = p.ports[(sb ? c.targetHandle : c.sourceHandle) ?? ''];
        if (!bp || !ip) return false;
        return bp.direction === 'inout' || ip.direction === 'inout' || bp.direction === ip.direction;
      }
      const a = p.ports[c.sourceHandle ?? ''];
      const b = p.ports[c.targetHandle ?? ''];
      if (!a || !b) return false;
      return !(a.direction === 'in' && b.direction === 'in') && !(a.direction === 'out' && b.direction === 'out');
    },
    [],
  );

  const onConnect = useCallback(
    (c: RFConnection) => {
      if (!c.source || !c.target) return;
      const s = editor();
      const kind = defaultInterfaceKind(s.project);
      if (isBoundary(c.source) || isBoundary(c.target)) {
        const sb = isBoundary(c.source);
        const boundaryPortId = boundaryPortOf(sb ? c.source : c.target);
        const innerPortId = (sb ? c.targetHandle : c.sourceHandle) as string;
        const id = s.commit((d) => bindBoundaryPort(d, { diagramId, boundaryPortId, innerPortId, defaultKind: kind }));
        if (id) s.setSelection({ ...EMPTY_SELECTION, bindingIds: [id] });
        return;
      }
      const id = s.commit((d) => connectPorts(d, { diagramId, sourcePortId: c.sourceHandle!, targetPortId: c.targetHandle!, defaultKind: kind }));
      if (id) s.setSelection({ ...EMPTY_SELECTION, edgeIds: [id] });
    },
    [diagramId],
  );

  /** Dropping a connection on a node body creates a matching port; on empty canvas creates a new component. */
  const onConnectEnd: OnConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
      if (state.isValid || !state.fromHandle?.id || !state.fromNode) return;
      const fromNodeId = state.fromNode.id;
      if (isBoundary(fromNodeId)) return;
      const point = 'changedTouches' in event ? event.changedTouches[0] : event;
      const el = document.elementFromPoint(point.clientX, point.clientY);
      const nodeEl = el?.closest('.react-flow__node') as HTMLElement | null;
      const targetId = nodeEl?.dataset.id;
      if (targetId && targetId !== fromNodeId) {
        if (isBoundary(targetId)) return;
        const n = editor().project?.nodes[targetId];
        if (n && getNodeType(n.type).showsPorts) connectToNodeBody(state.fromHandle.id, targetId);
        return;
      }
      if (!nodeEl && el?.closest('.react-flow__pane')) connectToNewNode(state.fromHandle.id, rf.screenToFlowPosition({ x: point.clientX, y: point.clientY }));
    },
    [rf],
  );

  const onReconnect = useCallback((oldEdge: Edge, c: RFConnection) => {
    if (oldEdge.id.startsWith('bind:')) return;
    const s = editor();
    const conn = s.project?.connections[oldEdge.id];
    if (!conn) return;
    if (c.sourceHandle && c.sourceHandle !== conn.sourcePortId && !isBoundary(c.source)) s.commit((d) => reconnect(d, conn.id, 'source', c.sourceHandle!));
    if (c.targetHandle && c.targetHandle !== conn.targetPortId && !isBoundary(c.target)) s.commit((d) => reconnect(d, conn.id, 'target', c.targetHandle!));
  }, []);

  // ── viewport ──
  const onMoveEnd = useCallback(
    (_: unknown, vp: { x: number; y: number; zoom: number }) => {
      editor().setViewportOf(diagramId, { x: Math.round(vp.x), y: Math.round(vp.y), zoom: Math.round(vp.zoom * 1000) / 1000 });
    },
    [diagramId],
  );

  // ── drag & drop from the component library ──
  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const pos = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      const type = e.dataTransfer.getData(DND_MIME);
      const tpl = e.dataTransfer.getData(DND_TEMPLATE_MIME);
      if (type) addNodeAt(type, { x: pos.x - 90, y: pos.y - 30 });
      else if (tpl) {
        const s = editor();
        const id = s.commit((d) => instantiateTemplate(d, tpl, diagramId, { x: Math.round(pos.x - 90), y: Math.round(pos.y - 30) }));
        if (id) s.setSelection({ ...EMPTY_SELECTION, nodeIds: [id] });
      }
    },
    [rf, diagramId],
  );

  // ── context menus ──
  const typeMenu = (pos: { x: number; y: number }): MenuItem[] => {
    const packs = editor().project!.metadata.templatePacks;
    const types = listNodeTypes(packs);
    const cats = [...new Set(types.map((t) => t.category))];
    return cats.map((cat) => ({
      label: cat,
      children: types
        .filter((t) => t.category === cat)
        .map((t) => ({ label: t.label, icon: <TypeIcon name={t.icon} size={13} />, onSelect: () => addNodeAt(t.id, pos) })),
    }));
  };

  const onPaneContextMenu = useCallback(
    (e: MouseEvent | React.MouseEvent) => {
      e.preventDefault();
      const pos = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      setMenu({
        x: e.clientX,
        y: e.clientY,
        items: [
          { label: 'Add component', icon: <Plus size={13} />, children: typeMenu(pos) },
          { label: 'Paste', icon: <ClipboardPaste size={13} />, shortcut: 'Ctrl/⌘+V', onSelect: () => void paste(pos) },
          { separator: true, label: '' },
          { label: 'Select all', shortcut: 'Ctrl/⌘+A', onSelect: selectAll },
          { label: 'Select all connections', onSelect: selectAllConnections },
          { label: 'Auto layout', icon: <LayoutGrid size={13} />, shortcut: 'Shift+L', onSelect: () => void runAutoLayout() },
          { label: 'Auto layout + optimize ports', icon: <LayoutGrid size={13} />, shortcut: 'Alt+Shift+L', onSelect: () => void runAutoLayout({ optimizePorts: true }) },
          { label: 'Fit to view', icon: <Maximize size={13} />, shortcut: 'Shift+1', onSelect: () => editor().requestFit() },
        ],
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rf],
  );

  const onNodeContextMenu = useCallback((e: React.MouseEvent, node: FlowNode) => {
    e.preventDefault();
    const s = editor();
    if (node.type === 'boundary') {
      s.setSelection({ ...EMPTY_SELECTION, boundaryPortId: node.data.portId });
      setMenu({
        x: e.clientX,
        y: e.clientY,
        items: [
          { label: 'Inspect public port', onSelect: () => s.setSelection({ ...EMPTY_SELECTION, boundaryPortId: node.data.portId }) },
          ...node.data.peers.map((peer) => ({ label: `Go to ${peer.name}`, icon: <SquareArrowOutUpRight size={13} />, onSelect: () => s.navigateToNode(peer.nodeId) })),
        ],
      });
      return;
    }
    if (!s.selection.nodeIds.includes(node.id)) s.setSelection({ ...EMPTY_SELECTION, nodeIds: [node.id] });
    const n = s.project!.nodes[node.id];
    const def = getNodeType(n.type);
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        ...(def.canContainDiagram
          ? [{ label: n.childDiagramId ? 'Open internal architecture' : 'Create internal architecture', icon: <Layers size={13} />, shortcut: 'Enter', onSelect: () => openOrCreateInternalDiagram(n.id) }]
          : []),
        ...(def.showsPorts
          ? [
              { label: 'Add input port', onSelect: () => addPortToNode(n.id, 'in') },
              { label: 'Add output port', onSelect: () => addPortToNode(n.id, 'out') },
            ]
          : []),
        ...(def.showsPorts ? [{ label: 'Auto-orient ports toward connections', onSelect: () => autoOrientPorts(s.selection.nodeIds.length ? s.selection.nodeIds : [n.id]) }] : []),
        { separator: true, label: '' },
        { label: 'Copy', icon: <Copy size={13} />, shortcut: 'Ctrl/⌘+C', onSelect: () => void copySelection() },
        { label: 'Duplicate', shortcut: 'Ctrl/⌘+D', onSelect: duplicateSelection },
        {
          label: 'Save as reusable template',
          onSelect: () => {
            const name = window.prompt('Template name', n.name);
            if (name) s.commit((d) => saveNodeAsTemplate(d, n.id, name)) && s.toast(`Template “${name}” saved to the component library.`, 'success');
          },
        },
        { separator: true, label: '' },
        { label: 'Delete', icon: <Trash2 size={13} />, shortcut: 'Del', danger: true, onSelect: deleteSelection },
      ],
    });
  }, []);

  const onEdgeContextMenu = useCallback((e: React.MouseEvent, edge: Edge) => {
    e.preventDefault();
    const s = editor();
    if (edge.id.startsWith('bind:')) {
      const bId = edge.id.slice(5);
      setMenu({ x: e.clientX, y: e.clientY, items: [...routeMenu(bId), { separator: true, label: '' }, { label: 'Remove boundary binding', danger: true, icon: <Trash2 size={13} />, onSelect: () => s.commit((d) => deleteBindings(d, [bId])) }] });
      return;
    }
    const conn = s.project!.connections[edge.id];
    const members = isBundleId(edge.id) ? (bundleConnections(s.project!, diagramId).bundles.find((b) => b.id === edge.id)?.connectionIds ?? []) : [edge.id];
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: members.length > 1 ? `Select ${members.length} connections` : 'Inspect connection', onSelect: () => s.setSelection({ ...EMPTY_SELECTION, edgeIds: members }) },
        ...(conn?.interfaceId ? [{ label: 'Inspect interface', onSelect: () => s.navigateToInterface(conn.interfaceId!) }] : []),
        { separator: true, label: '' },
        ...routeMenu(edge.id),
        { separator: true, label: '' },
        {
          label: members.length > 1 ? `Delete ${members.length} connections` : 'Delete connection',
          danger: true,
          icon: <Trash2 size={13} />,
          onSelect: () => s.commit((d) => deleteConnections(d, members)),
        },
      ],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diagramId]);

  const routeMenu = (edgeId: Id): MenuItem[] => {
    const cur = editor().project!.diagrams[diagramId]?.edgeRoutes?.[edgeId];
    const set = (style: 'bezier' | 'orthogonal' | 'straight') =>
      editor().commit((d) => setEdgeRoute(d, diagramId, edgeId, { style, points: cur?.points ?? [] }));
    return [
      {
        label: 'Route style',
        children: [
          { label: `${(cur?.style ?? 'bezier') === 'bezier' ? '✓ ' : ''}Curved`, onSelect: () => set('bezier') },
          { label: `${cur?.style === 'orthogonal' ? '✓ ' : ''}Orthogonal`, onSelect: () => set('orthogonal') },
          { label: `${cur?.style === 'straight' ? '✓ ' : ''}Straight`, onSelect: () => set('straight') },
        ],
      },
      { label: 'Reset route (remove bend points)', disabled: !cur, onSelect: () => editor().commit((d) => setEdgeRoute(d, diagramId, edgeId, null)) },
    ];
  };

  const onNodeDoubleClick = useCallback((_: React.MouseEvent, node: FlowNode) => {
    if (node.type === 'arch') {
      const n = editor().project?.nodes[node.id];
      if (n?.childDiagramId) openOrCreateInternalDiagram(node.id);
    }
  }, []);

  const onEdgeDoubleClick = useCallback((_: React.MouseEvent, edge: Edge) => {
    const conn = editor().project?.connections[edge.id];
    if (conn?.interfaceId) editor().navigateToInterface(conn.interfaceId);
  }, []);

  const onPaneClick = useCallback(() => {
    if (menu) setMenu(null);
  }, [menu]);

  return (
    <div ref={wrapper} className="relative h-full w-full" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <EdgeMarkerDefs />
      <ReactFlow<FlowNode, Edge>
        nodes={displayNodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onConnectEnd={onConnectEnd}
        onReconnect={onReconnect}
        isValidConnection={isValidConnection}
        onNodeDragStop={flushGeometry}
        onSelectionDragStop={flushGeometry}
        onNodeDoubleClick={onNodeDoubleClick}
        onEdgeDoubleClick={onEdgeDoubleClick}
        onPaneContextMenu={onPaneContextMenu}
        onNodeContextMenu={onNodeContextMenu}
        onEdgeContextMenu={onEdgeContextMenu}
        onPaneClick={onPaneClick}
        onMoveEnd={onMoveEnd}
        defaultViewport={initialViewport.current ?? undefined}
        fitView={!initialViewport.current}
        fitViewOptions={{ padding: 0.15 }}
        connectionMode={ConnectionMode.Loose}
        connectionRadius={24}
        snapToGrid={prefs.snapToGrid}
        snapGrid={[10, 10]}
        minZoom={0.08}
        maxZoom={3}
        deleteKeyCode={null}
        zoomOnDoubleClick={false}
        selectionOnDrag
        panOnDrag={[1]}
        panOnScroll
        zoomOnPinch
        zoomActivationKeyCode={['Meta', 'Control']}
        selectionKeyCode={null}
        multiSelectionKeyCode={['Meta', 'Control', 'Shift']}
        elevateEdgesOnSelect
        defaultEdgeOptions={{ type: 'iface' }}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.1} color="var(--grid)" />
        {prefs.panels.minimap && (
          <MiniMap
            pannable
            zoomable
            position="bottom-right"
            nodeStrokeWidth={2}
            nodeColor={(n) => (n.type === 'boundary' ? 'transparent' : 'var(--border-strong)')}
            nodeStrokeColor={(n) => (n.selected ? 'var(--accent)' : 'var(--border-strong)')}
            style={{ width: 170, height: 110 }}
          />
        )}
      </ReactFlow>
      {nodes.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="max-w-sm text-center text-[12.5px] text-faint">
            <div className="mb-1 text-[13px] font-medium text-muted">This architecture level is empty</div>
            Drag components from the library, or right-click the canvas to add one.
            {project.diagrams[diagramId]?.ownerNodeId && ' Public ports of this subsystem appear here as boundary blocks once it has ports.'}
          </div>
        </div>
      )}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

// Re-exported for tests/integration.
export { boundaryNodeId, bindingEdgeId, BOUNDARY_HANDLE };
