import { beforeEach, describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { addBackup, deleteProject, getBackup, getProject, listBackups, listProjects, putProject, resetDbConnection } from './db';
import { buildOrchardRobotExample } from '@/templates/ros2/exampleOrchardRobot';
import { emptyProject } from '@/tests/fixtures';
import { exportProjectJson } from '@/exporters/json/json';

beforeEach(async () => {
  await resetDbConnection();
  globalThis.indexedDB = new IDBFactory();
});

describe('IndexedDB persistence', () => {
  it('saves, lists and reloads projects exactly (simulated browser reload)', async () => {
    const ex = buildOrchardRobotExample();
    await putProject(ex);
    await putProject(emptyProject('Second'));
    // A fresh connection behaves like a page reload.
    await resetDbConnection();
    const list = await listProjects();
    expect(list.map((x) => x.name).sort()).toEqual(['Autonomous Orchard Robot — ROS 2 Architecture', 'Second']);
    const loaded = await getProject(ex.id);
    expect(exportProjectJson(loaded!)).toBe(exportProjectJson(ex));
  });

  it('keeps rolling recovery snapshots and deletes them with the project', async () => {
    const p = emptyProject('Backups');
    await putProject(p);
    for (let i = 0; i < 3; i++) {
      await addBackup({ ...p, metadata: { ...p.metadata, name: `v${i}` } }, 'autosave');
      await new Promise((r) => setTimeout(r, 2));
    }
    const backups = await listBackups(p.id);
    expect(backups).toHaveLength(3);
    const restored = await getBackup(backups[0].key);
    expect(restored?.metadata.name).toBe('v2');
    await deleteProject(p.id);
    expect(await getProject(p.id)).toBeNull();
    expect(await listBackups(p.id)).toHaveLength(0);
  });
});
