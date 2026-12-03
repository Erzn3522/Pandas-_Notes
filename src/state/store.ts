import { create } from 'zustand';
import { freeze, produce } from 'immer';
import type { ArchitectureProject, Id, Viewport } from '@/domain/models/types';
import { DomainError } from '@/domain/operations/operations';
import { getDiagramOwner, getParentDiagramId } from '@/domain/hierarchy/hierarchy';
import { loadPreferences, savePreferences, type Preferences } from '@/persistence/preferences';

/**
 * Editor store. The canonical project is immutable (immer); every edit goes through
 * `commit`, which runs a pure domain operation on a draft and records the previous
 * snapshot for undo. Structural sharing keeps snapshots cheap.
 *
 * UI-only state (current diagram, selection, panels) lives beside the project but is
 * never written into it — except per-diagram viewports, which are presentation data
 * of the model by design.
 */

export interface Selection {
  nodeIds: Id[];
  /** Connection ids. */
  edgeIds: Id[];
  /** Boundary binding ids (edges between boundary blocks and inner ports). */
  bindingIds: Id[];
  /** Owner-port id of a selected boundary block. */
  boundaryPortId: Id | null;
  interfaceId: Id | null;
}

export const EMPTY_SELECTION: Selection = { nodeIds: [], edgeIds: [], bindingIds: [], boundaryPortId: null, interfaceId: null };

export type SaveStatus = 'idle' | 'unsaved' | 'saving' | 'saved' | 'error';
export type DialogId = 'projects' | 'export' | 'search' | 'validation' | 'tf' | 'compare' | 'shortcuts' | null;

export interface Toast {
  id: number;
  tone: 'info' | 'success' | 'error';
  message: string;
}

const HISTORY_LIMIT = 200;

export interface EditorState {
  project: ArchitectureProject | null;
  past: ArchitectureProject[];
  future: ArchitectureProject[];
  /** Snapshot taken at gesture start (drag/resize) — pushed to history once the gesture changes something. */
  gestureBase: ArchitectureProject | null;

  currentDiagramId: Id | null;
  navBack: Id[];
  navForward: Id[];
  selection: Selection;
  selectionByDiagram: Record<Id, Selection>;
  activeProfileId: Id | null;
  /**
   * Live viewports per diagram. Kept outside the canonical project so panning/zooming never
   * creates a new project version (no re-validation, no panel re-renders, no undo entries);
   * merged into the project when it is saved.
   */
  viewports: Record<Id, Viewport>;
  focusRequest: { nodeIds: Id[]; nonce: number } | null;
  fitRequest: number;

  saveStatus: SaveStatus;
  lastSavedAt: string | null;
  prefs: Preferences;
  dialog: DialogId;
  documentView: boolean;
  toasts: Toast[];

  // project lifecycle
  setProject(p: ArchitectureProject, opts?: { keepHistory?: boolean }): void;
  closeProject(): void;
  // edits
  commit<T>(fn: (draft: ArchitectureProject) => T, opts?: { silentError?: boolean }): T | undefined;
  transient(fn: (draft: ArchitectureProject) => void): void;
  beginGesture(): void;
  endGesture(): void;
  undo(): void;
  redo(): void;
  // navigation
  openDiagram(diagramId: Id, opts?: { fromHistory?: boolean }): void;
  goBack(): void;
  goForward(): void;
  goUp(): void;
  navigateToNode(nodeId: Id, opts?: { open?: boolean }): void;
  navigateToInterface(interfaceId: Id): void;
  // selection
  setSelection(sel: Partial<Selection>): void;
  clearSelection(): void;
  requestFocus(nodeIds: Id[]): void;
  requestFit(): void;
  // ui
  setActiveProfile(id: Id | null): void;
  setViewportOf(diagramId: Id, viewport: Viewport): void;
  setDialog(d: DialogId): void;
  setDocumentView(v: boolean): void;
  updatePrefs(patch: Partial<Preferences>): void;
  toast(message: string, tone?: Toast['tone']): void;
  dismissToast(id: number): void;
  setSaveStatus(s: SaveStatus, at?: string): void;
}

let toastId = 0;

export const useEditor = create<EditorState>()((set, get) => ({
  project: null,
  past: [],
  future: [],
  gestureBase: null,
  currentDiagramId: null,
  navBack: [],
  navForward: [],
  selection: EMPTY_SELECTION,
  selectionByDiagram: {},
  activeProfileId: null,
  viewports: {},
  focusRequest: null,
  fitRequest: 0,
  saveStatus: 'idle',
  lastSavedAt: null,
  prefs: loadPreferences(),
  dialog: null,
  documentView: false,
  toasts: [],

  setProject(input, opts) {
    // Deep-freeze so the project is treated as immutable (enables the cached lookup index).
    const p = freeze(input, true);
    set({
      project: p,
      past: opts?.keepHistory ? get().past : [],
      future: opts?.keepHistory ? get().future : [],
      gestureBase: null,
      currentDiagramId: p.rootDiagramId,
      navBack: [],
      navForward: [],
      selection: EMPTY_SELECTION,
      selectionByDiagram: {},
      activeProfileId: null,
      viewports: {},
      saveStatus: 'saved',
    });
    get().updatePrefs({ lastProjectId: p.id });
  },

  closeProject() {
    set({ project: null, past: [], future: [], currentDiagramId: null, selection: EMPTY_SELECTION });
  },

  commit(fn, opts) {
    const before = get().project;
    if (!before) return undefined;
    let result: ReturnType<typeof fn> | undefined;
    try {
      const after = produce(before, (d) => {
        result = fn(d as ArchitectureProject);
      });
      if (after !== before) {
        set((s) => ({
          project: after,
          past: [...s.past, before].slice(-HISTORY_LIMIT),
          future: [],
          saveStatus: 'unsaved',
        }));
        ensureValidLocation();
      }
      return result;
    } catch (e) {
      if (!opts?.silentError) get().toast(e instanceof DomainError ? e.message : `Unexpected error: ${(e as Error).message}`, 'error');
      if (!(e instanceof DomainError)) console.error(e);
      return undefined;
    }
  },

  transient(fn) {
    const before = get().project;
    if (!before) return;
    const after = produce(before, (d) => {
      fn(d as ArchitectureProject);
    });
    if (after !== before) set({ project: after, saveStatus: 'unsaved' });
  },

  beginGesture() {
    if (!get().gestureBase) set({ gestureBase: get().project });
  },

  endGesture() {
    const { gestureBase, project } = get();
    if (gestureBase && project && gestureBase !== project) set((s) => ({ past: [...s.past, gestureBase].slice(-HISTORY_LIMIT), future: [] }));
    set({ gestureBase: null });
  },

  undo() {
    const { past, project } = get();
    if (!past.length || !project) return;
    const prev = past[past.length - 1];
    set((s) => ({ project: prev, past: s.past.slice(0, -1), future: [project, ...s.future].slice(0, HISTORY_LIMIT), saveStatus: 'unsaved' }));
    ensureValidLocation();
  },

  redo() {
    const { future, project } = get();
    if (!future.length || !project) return;
    const next = future[0];
    set((s) => ({ project: next, future: s.future.slice(1), past: [...s.past, project].slice(-HISTORY_LIMIT), saveStatus: 'unsaved' }));
    ensureValidLocation();
  },

  openDiagram(diagramId, opts) {
    const { project, currentDiagramId, selection, selectionByDiagram } = get();
    if (!project?.diagrams[diagramId] || diagramId === currentDiagramId) return;
    const saved = currentDiagramId ? { ...selectionByDiagram, [currentDiagramId]: selection } : selectionByDiagram;
    set((s) => ({
      currentDiagramId: diagramId,
      navBack: opts?.fromHistory || !currentDiagramId ? s.navBack : [...s.navBack, currentDiagramId].slice(-100),
      navForward: opts?.fromHistory ? s.navForward : [],
      selectionByDiagram: saved,
      selection: filterSelection(project, diagramId, saved[diagramId] ?? EMPTY_SELECTION),
    }));
  },

  goBack() {
    const { navBack, currentDiagramId, project } = get();
    const target = [...navBack].reverse().find((d) => project?.diagrams[d]);
    if (!target || !currentDiagramId) return;
    const idx = navBack.lastIndexOf(target);
    set((s) => ({ navBack: s.navBack.slice(0, idx), navForward: [currentDiagramId, ...s.navForward] }));
    get().openDiagram(target, { fromHistory: true });
  },

  goForward() {
    const { navForward, currentDiagramId, project } = get();
    const target = navForward.find((d) => project?.diagrams[d]);
    if (!target || !currentDiagramId) return;
    const idx = navForward.indexOf(target);
    set((s) => ({ navForward: s.navForward.slice(idx + 1), navBack: [...s.navBack, currentDiagramId] }));
    get().openDiagram(target, { fromHistory: true });
  },

  goUp() {
    const { project, currentDiagramId } = get();
    if (!project || !currentDiagramId) return;
    const parent = getParentDiagramId(project, currentDiagramId);
    if (!parent) return;
    const owner = getDiagramOwner(project, currentDiagramId);
    get().openDiagram(parent);
    if (owner) {
      get().setSelection({ ...EMPTY_SELECTION, nodeIds: [owner.id] });
      get().requestFocus([owner.id]);
    }
  },

  navigateToNode(nodeId, opts) {
    const p = get().project;
    const n = p?.nodes[nodeId];
    if (!p || !n) return;
    if (opts?.open && n.childDiagramId) {
      get().openDiagram(n.childDiagramId);
      return;
    }
    get().openDiagram(n.diagramId);
    set({ selection: { ...EMPTY_SELECTION, nodeIds: [nodeId] } });
    get().requestFocus([nodeId]);
  },

  navigateToInterface(interfaceId) {
    set({ selection: { ...EMPTY_SELECTION, interfaceId } });
  },

  setSelection(sel) {
    set((s) => ({ selection: { ...EMPTY_SELECTION, ...s.selection, ...sel } }));
  },
  clearSelection() {
    set({ selection: EMPTY_SELECTION });
  },
  requestFocus(nodeIds) {
    set({ focusRequest: { nodeIds, nonce: Date.now() + Math.random() } });
  },
  requestFit() {
    set((s) => ({ fitRequest: s.fitRequest + 1 }));
  },

  setActiveProfile(id) {
    set({ activeProfileId: id });
  },
  setViewportOf(diagramId, viewport) {
    const cur = get().viewports[diagramId];
    if (cur && cur.x === viewport.x && cur.y === viewport.y && cur.zoom === viewport.zoom) return;
    set((s) => ({ viewports: { ...s.viewports, [diagramId]: viewport }, saveStatus: 'unsaved' }));
  },
  setDialog(d) {
    set({ dialog: d });
  },
  setDocumentView(v) {
    set({ documentView: v });
  },
  updatePrefs(patch) {
    const prefs = { ...get().prefs, ...patch, panels: { ...get().prefs.panels, ...(patch.panels ?? {}) } };
    savePreferences(prefs);
    set({ prefs });
  },
  toast(message, tone = 'info') {
    const id = ++toastId;
    set((s) => ({ toasts: [...s.toasts, { id, tone, message }].slice(-4) }));
    setTimeout(() => get().dismissToast(id), tone === 'error' ? 6000 : 3500);
  },
  dismissToast(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },
  setSaveStatus(s, at) {
    set({ saveStatus: s, ...(at ? { lastSavedAt: at } : {}) });
  },
}));

function filterSelection(p: ArchitectureProject, diagramId: Id, sel: Selection): Selection {
  return {
    ...sel,
    nodeIds: sel.nodeIds.filter((id) => p.nodes[id]?.diagramId === diagramId),
    edgeIds: sel.edgeIds.filter((id) => p.connections[id]?.diagramId === diagramId),
    bindingIds: sel.bindingIds.filter((id) => p.boundaryBindings[id]?.diagramId === diagramId),
    boundaryPortId: sel.boundaryPortId && p.diagrams[diagramId]?.boundaryLayout[sel.boundaryPortId] ? sel.boundaryPortId : null,
    interfaceId: sel.interfaceId && p.interfaces[sel.interfaceId] ? sel.interfaceId : null,
  };
}

/** After undo/redo/delete the current diagram or selection may no longer exist. */
function ensureValidLocation() {
  const { project, currentDiagramId, selection } = useEditor.getState();
  if (!project) return;
  const diagramId = currentDiagramId && project.diagrams[currentDiagramId] ? currentDiagramId : project.rootDiagramId;
  useEditor.setState({ currentDiagramId: diagramId, selection: filterSelection(project, diagramId, selection) });
}

/** Imperative access for non-React modules (keyboard handlers, autosave). */
export const editor = () => useEditor.getState();

// Dev/test hook for inspecting state from browser automation. Not present in production builds.
if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { __hae: typeof useEditor }).__hae = useEditor;

/** Project with the live viewports merged in (what gets persisted/exported). */
export function projectWithViewports(p: ArchitectureProject, viewports: Record<Id, Viewport>): ArchitectureProject {
  const entries = Object.entries(viewports).filter(([id]) => p.diagrams[id]);
  if (!entries.length) return p;
  return produce(p, (d) => {
    for (const [id, vp] of entries) d.diagrams[id].viewport = vp;
  });
}
