import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Copy, Download, FileText, Printer, XCircle } from 'lucide-react';
import type { ArchitectureProject, ExportSettings, Id } from '@/domain/models/types';
import { getDiagramOwner, formatDiagramPath } from '@/domain/hierarchy/hierarchy';
import { exportMermaidScope, mermaidBundleToMarkdown, type MermaidOptions } from '@/exporters/mermaid/mermaid';
import { exportMarkdown } from '@/exporters/markdown/markdown';
import { diagramToSvg, type SvgOptions } from '@/exporters/svg/svg';
import { exportProjectJson } from '@/exporters/json/json';
import { exportDrawio, type DrawioOptions } from '@/exporters/drawio/drawio';
import { projectWithViewports } from '@/state/store';
import { slugifyFileName, type ExportScope } from '@/exporters/common';
import { Button, Checkbox, Dialog, Field, Select, Tabs } from '@/components/ui';
import { editor, useEditor } from '@/state/store';
import { downloadProjectJson, downloadText, exportProjectFile, supportsFileSystemAccess } from '@/state/projectService';
import { isDarkTheme, renderMermaid, validateMermaid } from './mermaidRender';

type Format = 'mermaid' | 'markdown' | 'svg' | 'drawio' | 'json' | 'pdf';

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    editor().toast('Copied to clipboard.', 'success');
  } catch {
    editor().toast('Clipboard not available — use Download instead.', 'error');
  }
}

export function ExportDialog() {
  const open = useEditor((s) => s.dialog === 'export');
  const project = useEditor((s) => s.project);
  const [format, setFormat] = useState<Format>('mermaid');
  if (!open || !project) return null;
  return (
    <Dialog open onClose={() => editor().setDialog(null)} title="Export" width={1040} bodyClassName="p-0">
      <div className="flex h-[70vh] flex-col">
        <div className="border-b border-border px-4 py-2">
          <Tabs<Format>
            value={format}
            onChange={setFormat}
            tabs={[
              { id: 'mermaid', label: 'Mermaid' },
              { id: 'markdown', label: 'Markdown document' },
              { id: 'pdf', label: 'PDF' },
              { id: 'svg', label: 'SVG (canvas)' },
              { id: 'drawio', label: 'draw.io' },
              { id: 'json', label: 'JSON project' },
            ]}
          />
        </div>
        <div className="min-h-0 flex-1">
          {format === 'mermaid' && <MermaidExport project={project} />}
          {format === 'markdown' && <MarkdownExport project={project} />}
          {format === 'svg' && <SvgExport project={project} />}
          {format === 'drawio' && <DrawioExport project={project} />}
          {format === 'json' && <JsonExport project={project} />}
          {format === 'pdf' && <PdfExport />}
        </div>
      </div>
    </Dialog>
  );
}

function useSettings(project: ArchitectureProject) {
  const s = project.exportSettings;
  const set = (patch: Partial<ExportSettings>) =>
    editor().commit((d) => {
      Object.assign(d.exportSettings, patch);
    });
  return [s, set] as const;
}

function Sidebar({ children }: { children: React.ReactNode }) {
  return <div className="flex w-[270px] shrink-0 flex-col gap-3 overflow-y-auto border-r border-border p-4">{children}</div>;
}

function ScopePicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const project = useEditor((s) => s.project)!;
  const diagramId = useEditor((s) => s.currentDiagramId)!;
  const selected = useEditor((s) => s.selection.nodeIds);
  const owner = getDiagramOwner(project, diagramId);
  const selNode = selected.length === 1 ? project.nodes[selected[0]] : null;
  const subject = selNode?.childDiagramId ? selNode : owner;
  return (
    <Field label="Scope">
      <Select
        ariaLabel="Scope"
        value={value}
        onChange={onChange}
        options={[
          { value: 'diagram', label: `Current level (${owner?.name ?? 'root'})` },
          { value: 'root', label: 'Root architecture' },
          ...(subject ? [{ value: 'subsystem', label: `Subsystem: ${subject.name}` }, { value: 'subsystemRecursive', label: `${subject.name} + descendants` }] : []),
          { value: 'project', label: 'Complete project hierarchy' },
        ]}
      />
    </Field>
  );
}

function scopeFrom(v: string, project: ArchitectureProject, diagramId: Id, selected: Id[]): ExportScope {
  const owner = getDiagramOwner(project, diagramId);
  const selNode = selected.length === 1 ? project.nodes[selected[0]] : null;
  const subject = selNode?.childDiagramId ? selNode : owner;
  if (v === 'root') return { kind: 'root' };
  if (v === 'project') return { kind: 'project' };
  if (v === 'subsystem' && subject) return { kind: 'subsystem', nodeId: subject.id };
  if (v === 'subsystemRecursive' && subject) return { kind: 'subsystemRecursive', nodeId: subject.id };
  return { kind: 'diagram', diagramId };
}

function ProfilePicker({ value, onChange }: { value: Id | null; onChange: (v: Id | null) => void }) {
  const project = useEditor((s) => s.project)!;
  const profiles = Object.values(project.profiles);
  if (!profiles.length) return null;
  return (
    <Field label="Implementation profile">
      <Select ariaLabel="Profile" value={value ?? ''} onChange={(v) => onChange(v || null)} options={[{ value: '', label: 'All (generic architecture)' }, ...profiles.map((p) => ({ value: p.id, label: p.name }))]} />
    </Field>
  );
}

function MermaidExport({ project }: { project: ArchitectureProject }) {
  const diagramId = useEditor((s) => s.currentDiagramId)!;
  const selected = useEditor((s) => s.selection.nodeIds);
  const activeProfile = useEditor((s) => s.activeProfileId);
  const [settings, set] = useSettings(project);
  const [scope, setScope] = useState('diagram');
  const [legend, setLegend] = useState(true);
  const [types, setTypes] = useState(false);
  const [algos, setAlgos] = useState(false);
  const [profileId, setProfileId] = useState<Id | null>(activeProfile);
  const [showSource, setShowSource] = useState(false);
  const opts: Partial<MermaidOptions> = { direction: settings.mermaidDirection, detail: settings.detail, includeLegend: legend, includeMessageTypes: types, includeAlgorithms: algos, profileId };
  const diagrams = useMemo(() => exportMermaidScope(project, scopeFrom(scope, project, diagramId, selected), opts), [project, scope, diagramId, selected, settings, legend, types, algos, profileId]); // eslint-disable-line react-hooks/exhaustive-deps
  const bundle = diagrams.length === 1 ? diagrams[0].code : mermaidBundleToMarkdown(project, diagrams);
  return (
    <div className="flex h-full">
      <Sidebar>
        <ScopePicker value={scope} onChange={setScope} />
        <Field label="Detail">
          <Select ariaLabel="Detail" value={settings.detail} onChange={(v) => set({ detail: v })} options={[{ value: 'compact', label: 'Compact (readability)' }, { value: 'detailed', label: 'Detailed (types, rates, tech)' }]} />
        </Field>
        <Field label="Layout direction">
          <Select ariaLabel="Direction" value={settings.mermaidDirection} onChange={(v) => set({ mermaidDirection: v })} options={[{ value: 'LR', label: 'Horizontal (LR)' }, { value: 'TB', label: 'Vertical (TB)' }]} />
        </Field>
        <ProfilePicker value={profileId} onChange={setProfileId} />
        <Checkbox checked={legend} onChange={setLegend} label="Include legend" />
        <Checkbox checked={types} onChange={setTypes} label="Include message types" />
        <Checkbox checked={algos} onChange={setAlgos} label="Include algorithm names" />
        <Checkbox checked={showSource} onChange={setShowSource} label="Show source" />
        <div className="mt-auto flex flex-col gap-1.5">
          <Button onClick={() => copy(bundle)}>
            <Copy size={13} /> Copy Mermaid source
          </Button>
          <Button
            variant="primary"
            onClick={() =>
              diagrams.length === 1
                ? downloadText(`${slugifyFileName(diagrams[0].title)}.mmd`, diagrams[0].code)
                : downloadText(`${slugifyFileName(project.metadata.name)}-diagrams.md`, bundle, 'text/markdown')
            }
          >
            <Download size={13} /> Download {diagrams.length === 1 ? '.mmd' : `${diagrams.length} diagrams (.md)`}
          </Button>
          <div className="text-[11px] text-faint">Mermaid re-layouts automatically; use SVG export for the exact canvas arrangement.</div>
        </div>
      </Sidebar>
      <div className="min-w-0 flex-1 overflow-y-auto p-4">
        {diagrams.length === 0 && <div className="text-[12.5px] text-faint">Nothing to export for this scope.</div>}
        {diagrams.map((d) => (
          <MermaidPreview key={d.diagramId} title={d.path} code={d.code} showSource={showSource} />
        ))}
      </div>
    </div>
  );
}

function MermaidPreview({ title, code, showSource }: { title: string; code: string; showSource: boolean }) {
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [valid, setValid] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    setSvg(null);
    void validateMermaid(code).then((err) => alive && setValid(err === null));
    void renderMermaid(code, isDarkTheme() ? 'dark' : 'default').then((r) => {
      if (!alive) return;
      if ('svg' in r) {
        setSvg(r.svg);
        setError(null);
      } else setError(r.error);
    });
    return () => {
      alive = false;
    };
  }, [code]);
  return (
    <div className="mb-5">
      <div className="mb-1.5 flex items-center gap-2">
        <div className="text-[12.5px] font-semibold">{title}</div>
        {valid === true && (
          <span className="flex items-center gap-1 text-[11px] text-ok">
            <CheckCircle2 size={12} /> valid syntax
          </span>
        )}
        {valid === false && (
          <span className="flex items-center gap-1 text-[11px] text-danger">
            <XCircle size={12} /> syntax error
          </span>
        )}
        <button type="button" className="ml-auto text-[11px] text-muted hover:text-text" onClick={() => copy(code)}>
          Copy
        </button>
      </div>
      <div className="overflow-auto rounded-md border border-border bg-panel p-3">
        {svg ? <div className="[&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-w-full" dangerouslySetInnerHTML={{ __html: svg }} /> : error ? <pre className="whitespace-pre-wrap text-[11px] text-danger">{error}</pre> : <div className="text-[12px] text-faint">Rendering…</div>}
      </div>
      {showSource && <pre className="mt-1.5 max-h-64 overflow-auto rounded-md border border-border bg-panel-2 p-2 font-mono text-[11px] leading-snug">{code}</pre>}
    </div>
  );
}

function MarkdownExport({ project }: { project: ArchitectureProject }) {
  const diagramId = useEditor((s) => s.currentDiagramId)!;
  const [settings, set] = useSettings(project);
  const [scopeSub, setScopeSub] = useState(false);
  const [depth, setDepth] = useState('all');
  const [profileId, setProfileId] = useState<Id | null>(null);
  const [diagrams, setDiagrams] = useState(true);
  const [validation, setValidation] = useState(true);
  const owner = getDiagramOwner(project, diagramId);
  const md = useMemo(
    () =>
      exportMarkdown(project, {
        rootDiagramId: scopeSub && owner ? diagramId : null,
        maxDepth: depth === 'all' ? Infinity : Number(depth),
        includeDiagrams: diagrams,
        includeValidation: validation,
        profileId,
      }),
    [project, scopeSub, owner, diagramId, depth, diagrams, validation, profileId],
  );
  return (
    <div className="flex h-full">
      <Sidebar>
        <Field label="Scope">
          <Select
            ariaLabel="Document scope"
            value={scopeSub ? 'sub' : 'all'}
            onChange={(v) => setScopeSub(v === 'sub')}
            options={[{ value: 'all', label: 'Complete system' }, ...(owner ? [{ value: 'sub', label: `${formatDiagramPath(project, diagramId)}` }] : [])]}
          />
        </Field>
        <Field label="Architecture levels">
          <Select ariaLabel="Depth" value={depth} onChange={setDepth} options={[{ value: 'all', label: 'All levels' }, ...[1, 2, 3, 4].map((n) => ({ value: String(n), label: `${n} level${n > 1 ? 's' : ''} below scope` }))]} />
        </Field>
        <Field label="Diagram detail">
          <Select ariaLabel="Detail" value={settings.detail} onChange={(v) => set({ detail: v })} options={[{ value: 'compact', label: 'Compact' }, { value: 'detailed', label: 'Detailed' }]} />
        </Field>
        <Field label="Diagram orientation">
          <Select ariaLabel="Direction" value={settings.mermaidDirection} onChange={(v) => set({ mermaidDirection: v })} options={[{ value: 'LR', label: 'Horizontal' }, { value: 'TB', label: 'Vertical' }]} />
        </Field>
        <ProfilePicker value={profileId} onChange={setProfileId} />
        <Checkbox checked={diagrams} onChange={setDiagrams} label="Mermaid diagrams" />
        <Checkbox checked={settings.numberSections} onChange={(v) => set({ numberSections: v })} label="Section numbering" />
        <Checkbox checked={settings.includeRegistries} onChange={(v) => set({ includeRegistries: v })} label="Interface registries" />
        <Checkbox checked={settings.includeParameters} onChange={(v) => set({ includeParameters: v })} label="Parameter tables" />
        <Checkbox checked={settings.includeTf} onChange={(v) => set({ includeTf: v })} label="TF definitions" />
        <Checkbox checked={settings.includeProfiles} onChange={(v) => set({ includeProfiles: v })} label="Implementation profiles" />
        <Checkbox checked={validation} onChange={setValidation} label="Validation findings" />
        <div className="mt-auto flex flex-col gap-1.5">
          <Button onClick={() => copy(md)}>
            <Copy size={13} /> Copy Markdown
          </Button>
          <Button variant="primary" onClick={() => downloadText(`${slugifyFileName(project.metadata.name)}.md`, md, 'text/markdown')}>
            <Download size={13} /> Download .md
          </Button>
          <div className="text-[11px] text-faint">Deterministic output — commit it to Git and review changes as diffs.</div>
        </div>
      </Sidebar>
      <pre className="min-w-0 flex-1 overflow-auto whitespace-pre-wrap p-4 font-mono text-[11.5px] leading-relaxed">{md}</pre>
    </div>
  );
}

function SvgExport({ project }: { project: ArchitectureProject }) {
  const diagramId = useEditor((s) => s.currentDiagramId)!;
  const bundlePrefSvg = useEditor((s) => s.prefs.bundleEdges);
  const [opts, setOpts] = useState<Partial<SvgOptions>>({ theme: 'light', showLegend: true, showEdgeLabels: true, showPorts: true, showTitle: true, bundleParallel: bundlePrefSvg });
  const svg = useMemo(() => diagramToSvg(project, diagramId, opts), [project, diagramId, opts]);
  const owner = getDiagramOwner(project, diagramId);
  return (
    <div className="flex h-full">
      <Sidebar>
        <div className="text-[12px] text-muted">Faithful vector export of the current level exactly as arranged on the canvas.</div>
        <Field label="Theme">
          <Select<NonNullable<SvgOptions['theme']>>
            ariaLabel="Theme"
            value={opts.theme ?? 'light'}
            onChange={(v) => setOpts({ ...opts, theme: v })}
            options={[
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
              { value: 'mono', label: 'Monochrome (print)' },
            ]}
          />
        </Field>
        <Checkbox checked={!!opts.showPorts} onChange={(v) => setOpts({ ...opts, showPorts: v })} label="Port labels" />
        <Checkbox checked={!!opts.showEdgeLabels} onChange={(v) => setOpts({ ...opts, showEdgeLabels: v })} label="Interface labels" />
        <Checkbox checked={!!opts.showLegend} onChange={(v) => setOpts({ ...opts, showLegend: v })} label="Legend" />
        <Checkbox checked={!!opts.bundleParallel} onChange={(v) => setOpts({ ...opts, bundleParallel: v })} label="Bundle parallel connections" />
        <Checkbox checked={!!opts.showTitle} onChange={(v) => setOpts({ ...opts, showTitle: v })} label="Title" />
        <div className="mt-auto">
          <Button variant="primary" className="w-full" onClick={() => downloadText(`${slugifyFileName(owner?.name ?? project.metadata.name)}.svg`, svg, 'image/svg+xml')}>
            <Download size={13} /> Download .svg
          </Button>
        </div>
      </Sidebar>
      <div className="min-w-0 flex-1 overflow-auto bg-panel-2 p-4">
        <div className="[&_svg]:h-auto [&_svg]:max-w-full" dangerouslySetInnerHTML={{ __html: svg }} />
      </div>
    </div>
  );
}

function JsonExport({ project }: { project: ArchitectureProject }) {
  const json = useMemo(() => exportProjectJson(project), [project]);
  return (
    <div className="flex h-full">
      <Sidebar>
        <div className="text-[12px] text-muted">The complete, editable project (schema v{project.schemaVersion}). Re-import it from the Projects dialog on any machine.</div>
        <div className="text-[11.5px] text-faint">
          {(json.length / 1024).toFixed(1)} KB · {Object.keys(project.nodes).length} components · {Object.keys(project.interfaces).length} interfaces · {Object.keys(project.diagrams).length} diagrams
        </div>
        <div className="mt-auto flex flex-col gap-1.5">
          <Button onClick={() => copy(json)}>
            <Copy size={13} /> Copy JSON
          </Button>
          <Button variant="primary" onClick={() => downloadProjectJson(project)}>
            <Download size={13} /> Download .json
          </Button>
          {supportsFileSystemAccess() && (
            <Button onClick={() => void exportProjectFile(project)}>
              <Download size={13} /> Save to file…
            </Button>
          )}
        </div>
      </Sidebar>
      <pre className="min-w-0 flex-1 overflow-auto p-4 font-mono text-[11px] leading-snug">{json.length > 400_000 ? json.slice(0, 400_000) + '\n…' : json}</pre>
    </div>
  );
}

function PdfExport() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
      <FileText size={28} className="text-muted" />
      <div className="max-w-md text-[12.5px] text-muted">
        PDF export uses a dedicated print-friendly document generated from the same model as the Markdown export, with rendered diagrams, page numbers and an A4 layout. Use your browser&apos;s
        <b> Print → Save as PDF</b>.
      </div>
      <Button
        variant="primary"
        onClick={() => {
          editor().setDialog(null);
          editor().setDocumentView(true);
        }}
      >
        <Printer size={13} /> Open print document
      </Button>
    </div>
  );
}

function DrawioExport({ project }: { project: ArchitectureProject }) {
  const diagramId = useEditor((s) => s.currentDiagramId)!;
  const selected = useEditor((s) => s.selection.nodeIds);
  const activeProfile = useEditor((s) => s.activeProfileId);
  const [scope, setScope] = useState('project');
  const bundlePref = useEditor((s) => s.prefs.bundleEdges);
  const [opts, setOpts] = useState<Partial<DrawioOptions>>({ includeLegend: true, includeMetadata: true, profileMode: 'all', profileId: activeProfile, theme: 'light', bundleParallel: bundlePref });
  const [previewId, setPreviewId] = useState<Id | null>(null);
  const result = useMemo(() => exportDrawio(project, scopeFrom(scope, project, diagramId, selected), opts), [project, scope, diagramId, selected, opts]);
  const shown = result.pages.find((p) => p.diagramId === previewId) ?? result.pages[0];
  const svg = useMemo(
    () => (shown ? diagramToSvg(project, shown.diagramId, { profileId: opts.profileMode === 'filter' ? (opts.profileId ?? null) : null, showLegend: false, bundleParallel: !!opts.bundleParallel }) : ''),
    [project, shown, opts.profileMode, opts.profileId, opts.bundleParallel],
  );
  const hasProfiles = Object.keys(project.profiles).length > 0;
  return (
    <div className="flex h-full">
      <Sidebar>
        <div className="text-[12px] text-muted">
          Editable draw.io file that keeps your canvas layout. Each architecture level is a page; components with internal architecture link to their page.
        </div>
        <ScopePicker value={scope} onChange={setScope} />
        {hasProfiles && (
          <Field label="Implementation profiles">
            <Select<NonNullable<DrawioOptions['profileMode']>>
              ariaLabel="Profiles"
              value={opts.profileMode ?? 'all'}
              onChange={(v) => setOpts({ ...opts, profileMode: v })}
              options={[
                { value: 'all', label: 'All components' },
                { value: 'filter', label: 'Only one profile' },
                { value: 'layers', label: 'One draw.io layer per profile' },
              ]}
            />
          </Field>
        )}
        {hasProfiles && opts.profileMode === 'filter' && (
          <ProfilePicker value={opts.profileId ?? null} onChange={(v) => setOpts({ ...opts, profileId: v })} />
        )}
        <Field label="Colors">
          <Select<NonNullable<DrawioOptions['theme']>>
            ariaLabel="Colors"
            value={opts.theme ?? 'light'}
            onChange={(v) => setOpts({ ...opts, theme: v })}
            options={[
              { value: 'light', label: 'Color' },
              { value: 'mono', label: 'Monochrome (print)' },
            ]}
          />
        </Field>
        <Checkbox checked={!!opts.bundleParallel} onChange={(v) => setOpts({ ...opts, bundleParallel: v })} label="Bundle parallel connections" />
        <Checkbox checked={!!opts.includeLegend} onChange={(v) => setOpts({ ...opts, includeLegend: v })} label="Legend" />
        <Checkbox checked={!!opts.includeMetadata} onChange={(v) => setOpts({ ...opts, includeMetadata: v })} label="Component metadata (Edit Data)" />
        <div className="mt-auto flex flex-col gap-1.5">
          <Button
            variant="primary"
            disabled={!result.pages.length}
            onClick={() => {
              // Include the live viewports so the file matches what is saved.
              const fresh = exportDrawio(projectWithViewports(project, editor().viewports), scopeFrom(scope, project, diagramId, selected), opts);
              downloadText(`${slugifyFileName(project.metadata.name)}.drawio`, fresh.xml, 'application/vnd.jgraph.mxfile');
            }}
          >
            <Download size={13} /> Download .drawio
          </Button>
          <div className="text-[11px] text-faint">One-way export: changes made in draw.io are not imported back.</div>
        </div>
      </Sidebar>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-wrap gap-1 border-b border-border px-3 py-2">
          {result.pages.map((p) => (
            <button
              key={p.diagramId}
              type="button"
              onClick={() => setPreviewId(p.diagramId)}
              className={
                p.diagramId === shown?.diagramId
                  ? 'rounded-md bg-accent-soft px-2 py-1 text-[11.5px] text-accent'
                  : 'rounded-md px-2 py-1 text-[11.5px] text-muted hover:bg-hover hover:text-text'
              }
              title={`${p.components} components · ${p.connections} connections`}
            >
              {p.name} <span className="text-faint">({p.components})</span>
            </button>
          ))}
        </div>
        <div className="min-h-0 flex-1 overflow-auto bg-panel-2 p-4">
          {shown ? <div className="[&_svg]:h-auto [&_svg]:max-w-full" dangerouslySetInnerHTML={{ __html: svg }} /> : <div className="text-[12px] text-faint">Nothing to export for this scope.</div>}
        </div>
      </div>
    </div>
  );
}
