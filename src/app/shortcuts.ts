import { editor, EMPTY_SELECTION } from '@/state/store';
import { copySelection, cutSelection, deleteSelection, duplicateSelection, openOrCreateInternalDiagram, paste, selectAll } from '@/state/commands';
import { saveNow } from '@/state/projectService';
import { setNodeLayout } from '@/domain/operations/operations';
import { runAutoLayout } from '@/features/canvas/autoLayout';

export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const MOD = IS_MAC ? '⌘' : 'Ctrl';

export const SHORTCUTS: Array<[string, string]> = [
  [`${MOD}+Z`, 'Undo'],
  [`${MOD}+Shift+Z / ${MOD}+Y`, 'Redo'],
  [`${MOD}+C / X / V`, 'Copy / cut / paste components'],
  [`${MOD}+D`, 'Duplicate selection'],
  [`${MOD}+A`, 'Select all at this level'],
  ['Delete / Backspace', 'Delete selection'],
  ['Arrow keys (Shift = 1 px)', 'Nudge selection by 10 px'],
  ['Enter / double-click', 'Open internal architecture'],
  [`Alt+↑ / ${MOD}+↑`, 'Up one hierarchy level'],
  [`Alt+← / Alt+→`, 'Navigation history back / forward'],
  [`${MOD}+K`, 'Search'],
  [`${MOD}+S`, 'Save now (+ recovery snapshot)'],
  [`${MOD}+E`, 'Export'],
  [`${MOD}+O`, 'Projects'],
  [`${MOD}+B / ${MOD}+I`, 'Toggle left panel / inspector'],
  ['Shift+1 / Shift+2', 'Fit view / zoom to selection'],
  ['Shift+L / Alt+Shift+L', 'Automatic layout / with port optimization'],
  ['Space + drag, middle mouse, scroll', 'Pan'],
  [`${MOD}+scroll, pinch`, 'Zoom'],
  ['Alt+drag on a connection', 'Add a bend point where grabbed'],
  ['Double-click a bend point', 'Remove it'],
  ['Drag on empty canvas', 'Box selection'],
  [`Shift / ${MOD}+click`, 'Add to selection'],
  ['Esc', 'Clear selection / close dialog'],
  ['?', 'This list'],
];

function isEditable(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

/** Global keyboard handler. macOS uses ⌘, Linux/Windows use Ctrl (either is accepted). */
export function handleKeyDown(e: KeyboardEvent): void {
  const s = editor();
  if (!s.project || s.documentView) return;
  const mod = e.metaKey || e.ctrlKey;
  const key = e.key.toLowerCase();

  if (mod && key === 's') {
    e.preventDefault();
    void saveNow('manual').then(() => editor().toast('Saved. Recovery snapshot created.', 'success'));
    return;
  }
  if (mod && key === 'k') {
    e.preventDefault();
    s.setDialog(s.dialog === 'search' ? null : 'search');
    return;
  }
  if (s.dialog || isEditable(e.target)) return;

  if (mod && key === 'z') {
    e.preventDefault();
    if (e.shiftKey) s.redo();
    else s.undo();
    return;
  }
  if (mod && key === 'y') {
    e.preventDefault();
    s.redo();
    return;
  }
  if (mod && key === 'c') return void copySelection();
  if (mod && key === 'x') return void cutSelection();
  if (mod && key === 'v') {
    e.preventDefault();
    return void paste();
  }
  if (mod && key === 'd') {
    e.preventDefault();
    return duplicateSelection();
  }
  if (mod && key === 'a') {
    e.preventDefault();
    return selectAll();
  }
  if (mod && key === 'e') {
    e.preventDefault();
    return s.setDialog('export');
  }
  if (mod && key === 'o') {
    e.preventDefault();
    return s.setDialog('projects');
  }
  if (mod && key === 'b') {
    e.preventDefault();
    return s.updatePrefs({ panels: { ...s.prefs.panels, left: !s.prefs.panels.left } });
  }
  if (mod && key === 'i') {
    e.preventDefault();
    return s.updatePrefs({ panels: { ...s.prefs.panels, right: !s.prefs.panels.right } });
  }
  if ((e.altKey || mod) && e.key === 'ArrowUp') {
    e.preventDefault();
    return s.goUp();
  }
  if (e.altKey && e.key === 'ArrowLeft') {
    e.preventDefault();
    return s.goBack();
  }
  if (e.altKey && e.key === 'ArrowRight') {
    e.preventDefault();
    return s.goForward();
  }
  if (mod && (e.key === '[' || e.key === ']')) {
    e.preventDefault();
    return e.key === '[' ? s.goBack() : s.goForward();
  }
  if (mod) return;
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    return deleteSelection();
  }
  if (e.key === 'Escape') return s.clearSelection();
  if (e.key === 'Enter' && s.selection.nodeIds.length === 1) {
    e.preventDefault();
    return openOrCreateInternalDiagram(s.selection.nodeIds[0]);
  }
  if (e.shiftKey && (e.key === '!' || e.code === 'Digit1')) return s.requestFit();
  if (e.shiftKey && (e.key === '@' || e.key === '"' || e.code === 'Digit2')) return s.selection.nodeIds.length ? s.requestFocus(s.selection.nodeIds) : undefined;
  if (e.shiftKey && key === 'l') return void runAutoLayout(e.altKey ? { optimizePorts: true } : {});
  if (e.key === '?') return s.setDialog('shortcuts');
  if (e.key.startsWith('Arrow') && s.selection.nodeIds.length && s.currentDiagramId) {
    e.preventDefault();
    const step = e.shiftKey ? 1 : 10;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    const dia = s.currentDiagramId;
    s.commit((d) => {
      for (const id of s.selection.nodeIds) {
        const l = d.diagrams[dia].layout[id];
        if (l) setNodeLayout(d, dia, id, { x: l.x + dx, y: l.y + dy });
      }
    });
    return;
  }
  if (e.key === 'Tab' && s.selection.nodeIds.length === 0 && s.currentDiagramId) {
    const first = Object.values(s.project.nodes).find((n) => n.diagramId === s.currentDiagramId);
    if (first) {
      e.preventDefault();
      s.setSelection({ ...EMPTY_SELECTION, nodeIds: [first.id] });
    }
  }
}
