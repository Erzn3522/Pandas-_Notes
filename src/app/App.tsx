import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { cx, Dialog, Kbd, Tabs } from '@/components/ui';
import { useEditor, editor } from '@/state/store';
import { bootstrap, startAutosave } from '@/state/projectService';
import { Canvas } from '@/features/canvas/Canvas';
import { ArchitectureTree } from '@/features/hierarchy/ArchitectureTree';
import { Breadcrumbs } from '@/features/hierarchy/Breadcrumbs';
import { ComponentLibrary } from '@/features/component-library/ComponentLibrary';
import { InterfaceRegistry } from '@/features/interfaces/InterfaceRegistry';
import { Inspector } from '@/features/inspector/Inspector';
import { ExportDialog } from '@/features/export/ExportDialog';
import { DocumentView } from '@/features/document/DocumentView';
import { ProjectsDialog } from '@/features/project-management/ProjectsDialog';
import { SearchPalette } from '@/features/search/SearchPalette';
import { ValidationDialog } from '@/features/validation/ValidationDialog';
import { TfDialog } from '@/features/tf/TfDialog';
import { CompareDialog } from '@/features/profiles/CompareDialog';
import { Toolbar } from './Toolbar';
import { StatusBar } from './StatusBar';
import { handleKeyDown, SHORTCUTS } from './shortcuts';

function useTheme() {
  const theme = useEditor((s) => s.prefs.theme);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => document.documentElement.classList.toggle('dark', theme === 'dark' || (theme === 'system' && mq.matches));
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
}

export function App() {
  const project = useEditor((s) => s.project);
  const documentView = useEditor((s) => s.documentView);
  const [bootError, setBootError] = useState<string | null>(null);
  useTheme();

  useEffect(() => {
    bootstrap().catch((e) => setBootError((e as Error).message));
    const stop = startAutosave();
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      stop();
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  if (bootError)
    return (
      <div className="flex h-full items-center justify-center p-8 text-center">
        <div>
          <div className="mb-2 text-[14px] font-semibold">Local storage is unavailable</div>
          <div className="max-w-md text-[12.5px] text-muted">{bootError}. The editor needs IndexedDB (disabled in some private browsing modes).</div>
        </div>
      </div>
    );
  if (!project) return <div className="flex h-full items-center justify-center text-[12.5px] text-muted">Loading…</div>;
  if (documentView) return <DocumentView />;
  return (
    <div className="flex h-full flex-col">
      <Toolbar />
      <div className="flex min-h-0 flex-1">
        <LeftPanel />
        <main className="flex min-w-0 flex-1 flex-col">
          <Breadcrumbs />
          <div className="relative min-h-0 flex-1">
            <Canvas />
          </div>
        </main>
        <RightPanel />
      </div>
      <StatusBar />
      <ProjectsDialog />
      <ExportDialog />
      <SearchPalette />
      <ValidationDialog />
      <TfDialog />
      <CompareDialog />
      <ShortcutsDialog />
      <Toasts />
    </div>
  );
}

function LeftPanel() {
  const open = useEditor((s) => s.prefs.panels.left);
  const tab = useEditor((s) => s.prefs.leftTab);
  if (!open) return null;
  return (
    <aside className="flex w-[264px] shrink-0 flex-col border-r border-border bg-panel" aria-label="Architecture navigation">
      <div className="border-b border-border px-2 py-1.5">
        <Tabs
          value={tab}
          onChange={(v) => editor().updatePrefs({ leftTab: v })}
          tabs={[
            { id: 'tree', label: 'Hierarchy' },
            { id: 'library', label: 'Library' },
            { id: 'interfaces', label: 'Interfaces' },
          ]}
        />
      </div>
      <div className="min-h-0 flex-1">
        {tab === 'tree' && <ArchitectureTree />}
        {tab === 'library' && <ComponentLibrary />}
        {tab === 'interfaces' && <InterfaceRegistry />}
      </div>
    </aside>
  );
}

function RightPanel() {
  const open = useEditor((s) => s.prefs.panels.right);
  if (!open) return null;
  return (
    <aside className="w-[320px] shrink-0 border-l border-border bg-panel" aria-label="Properties inspector">
      <Inspector />
    </aside>
  );
}

function ShortcutsDialog() {
  const open = useEditor((s) => s.dialog === 'shortcuts');
  return (
    <Dialog open={open} onClose={() => editor().setDialog(null)} title="Keyboard shortcuts" width={560}>
      <table className="w-full text-[12.5px]">
        <tbody>
          {SHORTCUTS.map(([k, d]) => (
            <tr key={k} className="border-t border-border first:border-t-0">
              <td className="py-1.5 pr-4">
                <Kbd>{k}</Kbd>
              </td>
              <td className="py-1.5 text-muted">{d}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Dialog>
  );
}

function Toasts() {
  const toasts = useEditor((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed bottom-9 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-1.5" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cx(
            'toast-in pointer-events-auto flex max-w-[560px] items-center gap-2 rounded-md border px-3 py-2 text-[12.5px] shadow-lg',
            t.tone === 'error' ? 'border-danger/40 bg-danger-soft text-danger' : 'border-border bg-panel text-text',
          )}
        >
          {t.tone === 'error' ? <AlertCircle size={14} /> : t.tone === 'success' ? <CheckCircle2 size={14} className="text-ok" /> : <Info size={14} className="text-muted" />}
          <span>{t.message}</span>
          <button type="button" className="ml-1 text-faint hover:text-text" aria-label="Dismiss" onClick={() => editor().dismissToast(t.id)}>
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
