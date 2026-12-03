import type { ArchitectureProject, Id } from '@/domain/models/types';
import { createEmptyProject } from '@/domain/models/factories';
import { createId } from '@/domain/models/ids';
import { loadProject, ProjectLoadError } from '@/domain/schemas/migrations';
import { addBackup, deleteProject, getBackup, getProject, listProjects, putProject } from '@/persistence/db';
import { exportProjectJson } from '@/exporters/json/json';
import { slugifyFileName } from '@/exporters/common';
import { editor, projectWithViewports, useEditor } from './store';

/** Project lifecycle and local-first persistence orchestration. */

const AUTOSAVE_DELAY = 700;
const BACKUP_INTERVAL_MS = 5 * 60 * 1000;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let lastBackupAt = 0;
let savingChain: Promise<void> = Promise.resolve();

/** Duplicated/imported projects get a new project id; entity ids stay stable (they are unique per project). */
function withNewProjectId(p: ArchitectureProject, name?: string): ArchitectureProject {
  const now = new Date().toISOString();
  return { ...p, id: createId('proj'), metadata: { ...p.metadata, name: name ?? p.metadata.name, createdAt: now, updatedAt: now } };
}

export async function saveNow(reason = 'manual'): Promise<void> {
  const current = editor().project;
  const viewports = editor().viewports;
  if (!current) return;
  const p = projectWithViewports(current, viewports);
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  editor().setSaveStatus('saving');
  savingChain = savingChain.then(async () => {
    try {
      await putProject(p);
      if (reason === 'manual' || Date.now() - lastBackupAt > BACKUP_INTERVAL_MS) {
        await addBackup(p, reason);
        lastBackupAt = Date.now();
      }
      // Only mark saved if nothing changed while writing.
      if (editor().project === current && editor().viewports === viewports) editor().setSaveStatus('saved', new Date().toISOString());
      else scheduleSave();
    } catch (e) {
      console.error(e);
      editor().setSaveStatus('error');
      editor().toast(`Saving failed: ${(e as Error).message}. Export a JSON copy to be safe.`, 'error');
    }
  });
  await savingChain;
}

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void saveNow('autosave'), AUTOSAVE_DELAY);
}

/** Subscribe autosave to project changes. Returns an unsubscribe function. */
export function startAutosave(): () => void {
  const unsub = useEditor.subscribe((s, prev) => {
    if (s.project && prev.project && s.project !== prev.project && s.project.id === prev.project.id && !s.gestureBase) scheduleSave();
    if (s.project && prev.gestureBase && !s.gestureBase && s.project !== prev.gestureBase) scheduleSave();
    if (s.project && s.viewports !== prev.viewports && s.project === prev.project) scheduleSave();
  });
  const flush = () => {
    if (saveTimer) void saveNow('autosave');
  };
  window.addEventListener('beforeunload', flush);
  document.addEventListener('visibilitychange', flush);
  return () => {
    unsub();
    window.removeEventListener('beforeunload', flush);
    document.removeEventListener('visibilitychange', flush);
  };
}

export async function openProject(id: Id): Promise<boolean> {
  try {
    if (editor().saveStatus === 'unsaved') await saveNow('autosave');
    const p = await getProject(id);
    if (!p) {
      editor().toast('Project not found.', 'error');
      return false;
    }
    editor().setProject(p);
    editor().requestFit();
    return true;
  } catch (e) {
    const msg = e instanceof ProjectLoadError ? `${e.message} ${e.details.slice(0, 3).join('; ')}` : (e as Error).message;
    editor().toast(`Could not open project: ${msg}`, 'error');
    return false;
  }
}

export async function createProject(name?: string): Promise<void> {
  if (editor().saveStatus === 'unsaved') await saveNow('autosave');
  const p = createEmptyProject(name?.trim() || 'Untitled Architecture');
  await putProject(p);
  editor().setProject(p);
  editor().requestFit();
}

export async function duplicateProject(id: Id): Promise<void> {
  const p = await getProject(id);
  if (!p) return;
  const copy = withNewProjectId(p, `${p.metadata.name} (copy)`);
  await putProject(copy);
  editor().toast(`Duplicated as “${copy.metadata.name}”.`, 'success');
}

export async function renameProject(id: Id, name: string): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) return;
  if (editor().project?.id === id) {
    editor().commit((d) => {
      d.metadata.name = trimmed;
    });
    await saveNow('autosave');
    return;
  }
  const p = await getProject(id);
  if (!p) return;
  await putProject({ ...p, metadata: { ...p.metadata, name: trimmed, updatedAt: new Date().toISOString() } });
}

export async function removeProject(id: Id): Promise<void> {
  await deleteProject(id);
  if (editor().project?.id === id) editor().closeProject();
}

export interface ImportOutcome {
  ok: boolean;
  message: string;
  details: string[];
}

/**
 * Import a JSON project. It is always validated first; the existing project is only
 * replaced if `replaceId` is given AND validation succeeded. Otherwise a new project is created.
 */
export async function importProjectJson(text: string, opts: { replaceId?: Id } = {}): Promise<ImportOutcome> {
  try {
    const { project, migratedFrom, invariantIssues } = loadProject(text);
    let p = project;
    if (opts.replaceId) {
      const existing = await getProject(opts.replaceId);
      if (existing) await addBackup(existing, 'before-import');
      p = { ...p, id: opts.replaceId };
    } else {
      const all = await listProjects();
      if (all.some((x) => x.id === p.id)) p = withNewProjectId(p, `${p.metadata.name} (imported)`);
    }
    await putProject(p);
    editor().setProject(p);
    editor().requestFit();
    const notes = [migratedFrom !== null ? `Migrated from schema v${migratedFrom}.` : '', invariantIssues.length ? `${invariantIssues.length} reference issue(s) — see Validation.` : ''].filter(Boolean);
    return { ok: true, message: `Imported “${p.metadata.name}”. ${notes.join(' ')}`.trim(), details: invariantIssues.map((i) => i.message) };
  } catch (e) {
    if (e instanceof ProjectLoadError) return { ok: false, message: e.message, details: e.details };
    return { ok: false, message: `Import failed: ${(e as Error).message}`, details: [] };
  }
}

export async function restoreBackup(key: string): Promise<void> {
  const p = await getBackup(key);
  if (!p) return;
  const current = editor().project;
  if (current && current.id === p.id) await addBackup(current, 'before-restore');
  await putProject(p);
  editor().setProject(p);
  editor().toast('Recovery snapshot restored.', 'success');
}

// ───────────── Files ─────────────

export function downloadText(fileName: string, text: string, mime = 'text/plain'): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type FsWindow = Window & {
  showSaveFilePicker?: (o: object) => Promise<{ createWritable(): Promise<{ write(d: string): Promise<void>; close(): Promise<void> }> }>;
};

export const supportsFileSystemAccess = () => typeof (window as FsWindow).showSaveFilePicker === 'function';

/** Save project JSON to a user-chosen file via the File System Access API when available, else download. */
export async function exportProjectFile(p: ArchitectureProject): Promise<void> {
  const text = exportProjectJson(p);
  const name = `${slugifyFileName(p.metadata.name)}.architecture.json`;
  const w = window as FsWindow;
  if (w.showSaveFilePicker) {
    try {
      const handle = await w.showSaveFilePicker({ suggestedName: name, types: [{ description: 'Architecture project', accept: { 'application/json': ['.json'] } }] });
      const writable = await handle.createWritable();
      await writable.write(text);
      await writable.close();
      editor().toast('Project file saved.', 'success');
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    }
  }
  downloadText(name, text, 'application/json');
}

/** Pick a text file with a standard file input (works in every browser, no permissions). */
export async function pickTextFile(accept = '.json,application/json'): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    input.onchange = async () => {
      resolve(input.files?.[0] ? await input.files[0].text() : null);
      input.remove();
    };
    input.oncancel = () => {
      resolve(null);
      input.remove();
    };
    document.body.appendChild(input);
    input.click();
  });
}

export function downloadProjectJson(input: ArchitectureProject): void {
  const p = input.id === editor().project?.id ? projectWithViewports(input, editor().viewports) : input;
  downloadText(`${slugifyFileName(p.metadata.name)}.architecture.json`, exportProjectJson(p), 'application/json');
}

/** Startup: open the last project, else the most recent, else create an empty project. */
export async function bootstrap(): Promise<void> {
  const last = editor().prefs.lastProjectId;
  const all = await listProjects();
  if (last && all.some((x) => x.id === last) && (await openProject(last))) return;
  if (all.length && (await openProject(all[0].id))) return;
  await createProject();
}
