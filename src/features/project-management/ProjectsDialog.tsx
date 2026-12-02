import { useCallback, useEffect, useState } from 'react';
import { Copy, Download, FilePlus2, FolderOpen, History, Pencil, Sparkles, Trash2, Upload } from 'lucide-react';
import { listBackups, listProjects, type ProjectSummary } from '@/persistence/db';
import { getProject } from '@/persistence/db';
import { Badge, Button, Dialog, IconButton } from '@/components/ui';
import { editor, useEditor } from '@/state/store';
import { createProject, downloadProjectJson, duplicateProject, importProjectJson, openProject, pickTextFile, removeProject, renameProject, restoreBackup, saveNow } from '@/state/projectService';

export function ProjectsDialog() {
  const open = useEditor((s) => s.dialog === 'projects');
  const current = useEditor((s) => s.project?.id);
  const [list, setList] = useState<ProjectSummary[]>([]);
  const [importError, setImportError] = useState<{ message: string; details: string[] } | null>(null);
  const [backupsFor, setBackupsFor] = useState<string | null>(null);
  const [backups, setBackups] = useState<Awaited<ReturnType<typeof listBackups>>>([]);
  const close = () => editor().setDialog(null);

  const refresh = useCallback(async () => {
    if (editor().saveStatus === 'unsaved') await saveNow('autosave');
    setList(await listProjects());
  }, []);
  useEffect(() => {
    if (open) void refresh();
  }, [open, refresh]);
  useEffect(() => {
    if (backupsFor) void listBackups(backupsFor).then(setBackups);
  }, [backupsFor]);

  const doImport = async (replaceId?: string) => {
    const text = await pickTextFile();
    if (!text) return;
    const res = await importProjectJson(text, { replaceId });
    if (res.ok) {
      editor().toast(res.message, 'success');
      setImportError(null);
      close();
    } else setImportError({ message: res.message, details: res.details });
  };

  if (!open) return null;
  return (
    <Dialog
      open
      onClose={close}
      title="Projects"
      width={760}
      footer={
        <>
          <span className="mr-auto text-[11px] text-faint">Projects are stored locally in this browser (IndexedDB). Export JSON for backups and sharing.</span>
          <Button onClick={() => void doImport()}>
            <Upload size={13} /> Import JSON…
          </Button>
          <Button
            onClick={async () => {
              const name = window.prompt('Name of the new project', 'Untitled Architecture');
              if (name === null) return;
              await createProject('blank', name);
              close();
            }}
          >
            <FilePlus2 size={13} /> New project
          </Button>
          <Button
            variant="primary"
            onClick={async () => {
              await createProject('example');
              close();
            }}
          >
            <Sparkles size={13} /> New from example
          </Button>
        </>
      }
    >
      {importError && (
        <div className="mb-3 rounded-md border border-danger/40 bg-danger-soft p-2.5 text-[12px] text-danger">
          <div className="font-semibold">{importError.message}</div>
          {importError.details.length > 0 && (
            <ul className="mt-1 list-disc pl-4 font-mono text-[11px]">
              {importError.details.slice(0, 8).map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          )}
          <div className="mt-1 text-[11px]">No project was changed.</div>
        </div>
      )}
      <table className="w-full text-[12.5px]">
        <thead>
          <tr className="text-left text-[11px] text-muted">
            <th className="pb-1.5 font-medium">Name</th>
            <th className="pb-1.5 font-medium">Components</th>
            <th className="pb-1.5 font-medium">Updated</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list.map((p) => (
            <tr key={p.id} className="group border-t border-border">
              <td className="py-1.5 pr-2">
                <button
                  type="button"
                  className="text-left font-medium hover:text-accent"
                  onClick={async () => {
                    if (await openProject(p.id)) close();
                  }}
                >
                  {p.name}
                </button>
                {p.id === current && (
                  <Badge tone="accent" className="ml-2">
                    open
                  </Badge>
                )}
              </td>
              <td className="py-1.5 text-muted">
                {p.nodeCount} · {p.interfaceCount} interfaces
              </td>
              <td className="py-1.5 text-muted">{p.updatedAt.slice(0, 16).replace('T', ' ')}</td>
              <td className="py-1.5">
                <div className="flex justify-end gap-0.5">
                  <IconButton
                    label="Open"
                    onClick={async () => {
                      if (await openProject(p.id)) close();
                    }}
                  >
                    <FolderOpen size={14} />
                  </IconButton>
                  <IconButton
                    label="Rename"
                    onClick={async () => {
                      const name = window.prompt('Rename project', p.name);
                      if (name) {
                        await renameProject(p.id, name);
                        await refresh();
                      }
                    }}
                  >
                    <Pencil size={14} />
                  </IconButton>
                  <IconButton
                    label="Duplicate"
                    onClick={async () => {
                      await duplicateProject(p.id);
                      await refresh();
                    }}
                  >
                    <Copy size={14} />
                  </IconButton>
                  <IconButton
                    label="Export JSON"
                    onClick={async () => {
                      const proj = await getProject(p.id);
                      if (proj) downloadProjectJson(proj);
                    }}
                  >
                    <Download size={14} />
                  </IconButton>
                  <IconButton label="Recovery snapshots" active={backupsFor === p.id} onClick={() => setBackupsFor(backupsFor === p.id ? null : p.id)}>
                    <History size={14} />
                  </IconButton>
                  <IconButton
                    label="Delete"
                    onClick={async () => {
                      if (!window.confirm(`Permanently delete “${p.name}” and its recovery snapshots from this browser? This cannot be undone. Consider exporting JSON first.`)) return;
                      await removeProject(p.id);
                      await refresh();
                      if (p.id === current) {
                        const rest = await listProjects();
                        if (rest.length) await openProject(rest[0].id);
                        else await createProject('blank');
                      }
                    }}
                  >
                    <Trash2 size={14} />
                  </IconButton>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {backupsFor && (
        <div className="mt-4 rounded-md border border-border p-3">
          <div className="mb-2 flex items-center gap-2 text-[12px] font-semibold">
            <History size={13} /> Recovery snapshots
            <span className="font-normal text-faint">(taken on manual save, every few minutes of editing, and before imports/restores)</span>
          </div>
          {backups.length === 0 && <div className="text-[12px] text-faint">No snapshots yet.</div>}
          {backups.map((b) => (
            <div key={b.key} className="flex items-center gap-2 border-t border-border py-1 text-[12px]">
              <span className="font-mono text-[11.5px]">{b.createdAt.slice(0, 19).replace('T', ' ')}</span>
              <Badge>{b.reason}</Badge>
              <span className="text-muted">{b.nodeCount} components</span>
              <Button
                size="sm"
                className="ml-auto"
                onClick={async () => {
                  if (!window.confirm('Restore this snapshot? The current state is snapshotted first.')) return;
                  await restoreBackup(b.key);
                  close();
                }}
              >
                Restore
              </Button>
            </div>
          ))}
          <div className="mt-2 flex justify-end">
            <Button size="sm" variant="ghost" onClick={() => void doImport(backupsFor)}>
              Replace this project from a JSON file…
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
