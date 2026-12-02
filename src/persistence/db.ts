import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { ArchitectureProject, Id } from '@/domain/models/types';
import { loadProject } from '@/domain/schemas/migrations';

/**
 * Local-first persistence in IndexedDB (no server, no account).
 *  - `projects`: one record per project (the full canonical JSON model)
 *  - `backups`: rolling recovery snapshots per project
 * Lightweight UI preferences live in localStorage (see preferences.ts), never project data.
 */

export interface ProjectSummary {
  id: Id;
  name: string;
  updatedAt: string;
  nodeCount: number;
  interfaceCount: number;
}

export interface BackupRecord {
  key: string;
  projectId: Id;
  createdAt: string;
  reason: string;
  project: ArchitectureProject;
}

interface HaeDB extends DBSchema {
  projects: { key: string; value: ArchitectureProject };
  backups: { key: string; value: BackupRecord; indexes: { byProject: string } };
}

const DB_NAME = 'hierarchical-architecture-editor';
const MAX_BACKUPS_PER_PROJECT = 15;

let dbPromise: Promise<IDBPDatabase<HaeDB>> | null = null;

function db(): Promise<IDBPDatabase<HaeDB>> {
  dbPromise ??= openDB<HaeDB>(DB_NAME, 1, {
    upgrade(database) {
      if (!database.objectStoreNames.contains('projects')) database.createObjectStore('projects', { keyPath: 'id' });
      if (!database.objectStoreNames.contains('backups')) {
        const s = database.createObjectStore('backups', { keyPath: 'key' });
        s.createIndex('byProject', 'projectId');
      }
    },
  });
  return dbPromise;
}

/** For tests: close and forget the connection. */
export async function resetDbConnection(): Promise<void> {
  if (dbPromise) (await dbPromise).close();
  dbPromise = null;
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const all = await (await db()).getAll('projects');
  return all
    .map((p) => ({
      id: p.id,
      name: p.metadata?.name ?? '(unnamed)',
      updatedAt: p.metadata?.updatedAt ?? '',
      nodeCount: Object.keys(p.nodes ?? {}).length,
      interfaceCount: Object.keys(p.interfaces ?? {}).length,
    }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Load and validate (and migrate, if needed) a stored project. */
export async function getProject(id: Id): Promise<ArchitectureProject | null> {
  const raw = await (await db()).get('projects', id);
  if (!raw) return null;
  return loadProject(raw).project;
}

export async function putProject(p: ArchitectureProject): Promise<void> {
  await (await db()).put('projects', p);
}

export async function deleteProject(id: Id): Promise<void> {
  const d = await db();
  const tx = d.transaction(['projects', 'backups'], 'readwrite');
  await tx.objectStore('projects').delete(id);
  const keys = await tx.objectStore('backups').index('byProject').getAllKeys(id);
  for (const k of keys) await tx.objectStore('backups').delete(k);
  await tx.done;
}

export async function addBackup(p: ArchitectureProject, reason: string): Promise<void> {
  const d = await db();
  const createdAt = new Date().toISOString();
  await d.put('backups', { key: `${p.id}:${createdAt}`, projectId: p.id, createdAt, reason, project: p });
  const keys = (await d.getAllKeysFromIndex('backups', 'byProject', p.id)).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_BACKUPS_PER_PROJECT))) await d.delete('backups', k);
}

export async function listBackups(projectId: Id): Promise<Array<Omit<BackupRecord, 'project'> & { nodeCount: number }>> {
  const all = await (await db()).getAllFromIndex('backups', 'byProject', projectId);
  return all
    .map((b) => ({ key: b.key, projectId: b.projectId, createdAt: b.createdAt, reason: b.reason, nodeCount: Object.keys(b.project.nodes ?? {}).length }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getBackup(key: string): Promise<ArchitectureProject | null> {
  const b = await (await db()).get('backups', key);
  return b ? loadProject(b.project).project : null;
}
