import {
  CircleAlert,
  Download,
  FileText,
  FolderOpen,
  GitCompare,
  Keyboard,
  LayoutGrid,
  Magnet,
  Map as MapIcon,
  Maximize,
  Moon,
  PanelLeft,
  PanelRight,
  Redo2,
  Save,
  Search,
  Sun,
  ChevronDown,
  Combine,
  Tag,
  Tags,
  Undo2,
  Workflow,
} from 'lucide-react';
import { Button, IconButton, Select, TextInput } from '@/components/ui';
import { editor, useEditor } from '@/state/store';
import { useValidation } from '@/state/useDerived';
import { saveNow } from '@/state/projectService';
import { PORT_PLACEMENT_LABELS, runAutoLayout } from '@/features/canvas/autoLayout';
import { MOD } from './shortcuts';
import { useState } from 'react';
import { ContextMenu } from '@/features/canvas/ContextMenu';

export function Toolbar() {
  const [layoutMenu, setLayoutMenu] = useState<{ x: number; y: number } | null>(null);
  const project = useEditor((s) => s.project)!;
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const prefs = useEditor((s) => s.prefs);
  const activeProfile = useEditor((s) => s.activeProfileId);
  const issues = useValidation();
  const errors = issues.filter((i) => i.severity === 'error').length;
  const warnings = issues.filter((i) => i.severity === 'warning').length;
  const profiles = Object.values(project.profiles);
  const dark = document.documentElement.classList.contains('dark');
  const hasRos = project.metadata.templatePacks.includes('ros2');

  return (
    <header className="flex h-11 shrink-0 items-center gap-1 border-b border-border bg-panel px-2">
      <div className="flex items-center gap-1.5 pl-1 pr-2">
        <Workflow size={17} className="text-accent" />
      </div>
      <IconButton label="Projects" shortcut={`${MOD}+O`} onClick={() => editor().setDialog('projects')}>
        <FolderOpen size={15} />
      </IconButton>
      <div className="w-[260px] max-w-[28vw]">
        <TextInput
          value={project.metadata.name}
          ariaLabel="Project name"
          className="border-transparent bg-transparent font-semibold hover:border-border"
          onCommit={(v) =>
            v.trim() &&
            editor().commit((d) => {
              d.metadata.name = v.trim();
            })
          }
        />
      </div>
      <IconButton label="Save now" shortcut={`${MOD}+S`} onClick={() => void saveNow('manual').then(() => editor().toast('Saved. Recovery snapshot created.', 'success'))}>
        <Save size={15} />
      </IconButton>
      <div className="mx-1 h-5 w-px bg-border" />
      <IconButton label="Undo" shortcut={`${MOD}+Z`} disabled={!canUndo} onClick={() => editor().undo()}>
        <Undo2 size={15} />
      </IconButton>
      <IconButton label="Redo" shortcut={`${MOD}+Shift+Z`} disabled={!canRedo} onClick={() => editor().redo()}>
        <Redo2 size={15} />
      </IconButton>
      <div className="mx-1 h-5 w-px bg-border" />
      <IconButton
        label="Auto layout (ELK) — click for options"
        shortcut="Shift+L"
        onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setLayoutMenu({ x: r.left, y: r.bottom + 4 });
        }}
      >
        <LayoutGrid size={15} />
        <ChevronDown size={10} className="-ml-0.5" />
      </IconButton>
      {layoutMenu && (
        <ContextMenu
          {...layoutMenu}
          onClose={() => setLayoutMenu(null)}
          items={[
            { label: 'Auto layout', shortcut: 'Shift+L', onSelect: () => void runAutoLayout() },
            { separator: true, label: '' },
            ...(Object.keys(PORT_PLACEMENT_LABELS) as Array<keyof typeof PORT_PLACEMENT_LABELS>).map((mode) => ({
              label: `${prefs.portPlacement === mode ? '● ' : '○ '}Ports: ${PORT_PLACEMENT_LABELS[mode]}`,
              onSelect: () => editor().updatePrefs({ portPlacement: mode }),
            })),
          ]}
        />
      )}
      <IconButton
        label={prefs.bundleEdges ? 'Show every connection separately' : 'Bundle parallel connections (one line per component pair)'}
        active={prefs.bundleEdges}
        onClick={() => editor().updatePrefs({ bundleEdges: !prefs.bundleEdges })}
      >
        <Combine size={15} />
      </IconButton>
      <IconButton label="Fit to view" shortcut="Shift+1" onClick={() => editor().requestFit()}>
        <Maximize size={15} />
      </IconButton>
      <IconButton label="Snap to grid" active={prefs.snapToGrid} onClick={() => editor().updatePrefs({ snapToGrid: !prefs.snapToGrid })}>
        <Magnet size={15} />
      </IconButton>
      <IconButton
        label={`Connection labels: ${prefs.edgeLabels} (click to change)`}
        active={prefs.edgeLabels !== 'never'}
        onClick={() => editor().updatePrefs({ edgeLabels: prefs.edgeLabels === 'auto' ? 'always' : prefs.edgeLabels === 'always' ? 'never' : 'auto' })}
      >
        {prefs.edgeLabels === 'always' ? <Tags size={15} /> : <Tag size={15} />}
      </IconButton>
      <IconButton label="Minimap" active={prefs.panels.minimap} onClick={() => editor().updatePrefs({ panels: { ...prefs.panels, minimap: !prefs.panels.minimap } })}>
        <MapIcon size={15} />
      </IconButton>
      <div className="mx-1 h-5 w-px bg-border" />
      <button
        type="button"
        onClick={() => editor().setDialog('search')}
        className="flex h-7 w-[220px] items-center gap-2 rounded-md border border-border bg-panel-2 px-2 text-[12px] text-faint hover:border-border-strong"
        title={`Search (${MOD}+K)`}
      >
        <Search size={13} />
        <span className="flex-1 text-left">Search architecture…</span>
        <span className="font-mono text-[10.5px]">{MOD}K</span>
      </button>
      <div className="flex-1" />
      {profiles.length > 0 && (
        <div className="flex items-center gap-1" title="Active implementation profile — components outside it are dimmed">
          <span className="text-[11px] text-muted">Profile</span>
          <Select
            ariaLabel="Active profile"
            className="w-[150px]"
            value={activeProfile ?? ''}
            onChange={(v) => editor().setActiveProfile(v || null)}
            options={[{ value: '', label: 'All (generic)' }, ...profiles.map((p) => ({ value: p.id, label: p.name }))]}
          />
          {profiles.length > 1 && (
            <IconButton label="Compare profiles" onClick={() => editor().setDialog('compare')}>
              <GitCompare size={15} />
            </IconButton>
          )}
        </div>
      )}
      {hasRos && (
        <Button variant="ghost" size="sm" onClick={() => editor().setDialog('tf')} title="Coordinate frames (TF)">
          TF
        </Button>
      )}
      <button
        type="button"
        onClick={() => editor().setDialog('validation')}
        className="flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] hover:bg-hover"
        title="Architecture validation"
      >
        <CircleAlert size={14} className={errors ? 'text-danger' : warnings ? 'text-warn' : 'text-ok'} />
        <span className={errors ? 'text-danger' : 'text-muted'}>{errors}</span>
        <span className="text-faint">/</span>
        <span className={warnings ? 'text-warn' : 'text-muted'}>{warnings}</span>
      </button>
      <Button size="sm" onClick={() => editor().setDialog('export')} title={`Export (${MOD}+E)`}>
        <Download size={13} /> Export
      </Button>
      <Button size="sm" onClick={() => editor().setDocumentView(true)} title="Print-friendly document / PDF">
        <FileText size={13} /> Document
      </Button>
      <div className="mx-1 h-5 w-px bg-border" />
      <IconButton label="Toggle left panel" shortcut={`${MOD}+B`} active={prefs.panels.left} onClick={() => editor().updatePrefs({ panels: { ...prefs.panels, left: !prefs.panels.left } })}>
        <PanelLeft size={15} />
      </IconButton>
      <IconButton label="Toggle inspector" shortcut={`${MOD}+I`} active={prefs.panels.right} onClick={() => editor().updatePrefs({ panels: { ...prefs.panels, right: !prefs.panels.right } })}>
        <PanelRight size={15} />
      </IconButton>
      <IconButton label={dark ? 'Light theme' : 'Dark theme'} onClick={() => editor().updatePrefs({ theme: dark ? 'light' : 'dark' })}>
        {dark ? <Sun size={15} /> : <Moon size={15} />}
      </IconButton>
      <IconButton label="Keyboard shortcuts" shortcut="?" onClick={() => editor().setDialog('shortcuts')}>
        <Keyboard size={15} />
      </IconButton>
    </header>
  );
}
