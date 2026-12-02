import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Printer } from 'lucide-react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import type { Id } from '@/domain/models/types';
import { getDiagramOwner, formatDiagramPath } from '@/domain/hierarchy/hierarchy';
import { buildDocument, type Block, type DocumentModel, type Section } from '@/exporters/document/documentModel';
import { Button, Checkbox, Field, Select } from '@/components/ui';
import { editor, useEditor } from '@/state/store';
import { renderMermaid } from '../export/mermaidRender';

/**
 * Print-friendly technical document (browser Print → Save as PDF). Generated from the same
 * DocumentModel as the Markdown export; diagrams are rendered to vector SVG — never shown as
 * raw Mermaid code.
 */

const inline = (s: string) => DOMPurify.sanitize(marked.parseInline(s, { async: false, gfm: true }) as string);
const block = (s: string) => DOMPurify.sanitize(marked.parse(s, { async: false, gfm: true }) as string);

const PRINT_CSS = (format: 'A4' | 'Letter', title: string) => `
@page { size: ${format}; margin: 18mm 15mm 18mm 15mm;
  @bottom-center { content: "Page " counter(page) " of " counter(pages); font: 9pt ui-sans-serif, system-ui, sans-serif; color: #555; }
  @top-right { content: "${title.replace(/"/g, "'")}"; font: 8pt ui-sans-serif, system-ui, sans-serif; color: #777; }
}
@page :first { @top-right { content: none; } @bottom-center { content: none; } }
@page landscape { size: ${format} landscape; }
@media print {
  html, body, #root { height: auto !important; background: #fff !important; }
  .no-print { display: none !important; }
  .doc-scroll { overflow: visible !important; height: auto !important; background: #fff !important; padding: 0 !important; }
  .doc-paper { box-shadow: none !important; margin: 0 !important; padding: 0 !important; width: auto !important; max-width: none !important; }
}
`;

export function DocumentView() {
  const project = useEditor((s) => s.project)!;
  const diagramId = useEditor((s) => s.currentDiagramId)!;
  const settings = project.exportSettings;
  const owner = getDiagramOwner(project, diagramId);
  const [scopeSub, setScopeSub] = useState(false);
  const [depth, setDepth] = useState('all');
  const [profileId, setProfileId] = useState<Id | null>(null);
  const [landscape, setLandscape] = useState(settings.landscapeDiagrams);
  const [registries, setRegistries] = useState(settings.includeRegistries);
  const [validation, setValidation] = useState(false);
  const [direction, setDirection] = useState<'LR' | 'TB'>(settings.mermaidDirection);
  const [pending, setPending] = useState(0);

  const doc = useMemo(
    () =>
      buildDocument(project, {
        rootDiagramId: scopeSub && owner ? diagramId : null,
        maxDepth: depth === 'all' ? Infinity : Number(depth),
        profileId,
        includeRegistries: registries,
        includeValidation: validation,
        direction,
        date: new Date().toISOString().slice(0, 10),
      }),
    [project, scopeSub, owner, diagramId, depth, profileId, registries, validation, direction],
  );

  return (
    <div className="flex h-full flex-col bg-[#e9ebee] text-black">
      <style>{PRINT_CSS(settings.pageFormat, doc.title)}</style>
      <div className="no-print flex h-11 shrink-0 items-center gap-2 border-b border-border bg-panel px-3 text-text">
        <Button variant="ghost" onClick={() => editor().setDocumentView(false)}>
          <ArrowLeft size={14} /> Back to editor
        </Button>
        <div className="mx-2 h-4 w-px bg-border" />
        <div className="text-[12.5px] font-semibold">Print document</div>
        <div className="text-[12px] text-muted">— use Print → “Save as PDF”. Enable “Background graphics” for best results.</div>
        <div className="ml-auto flex items-center gap-2">
          {pending > 0 && <span className="text-[12px] text-muted">Rendering {pending} diagram(s)…</span>}
          <Button variant="primary" disabled={pending > 0} onClick={() => window.print()}>
            <Printer size={14} /> Print / Save as PDF
          </Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <aside className="no-print flex w-[250px] shrink-0 flex-col gap-3 overflow-y-auto border-r border-border bg-panel p-4 text-text">
          <Field label="Scope">
            <Select
              ariaLabel="Scope"
              value={scopeSub ? 'sub' : 'all'}
              onChange={(v) => setScopeSub(v === 'sub')}
              options={[{ value: 'all', label: 'Complete system' }, ...(owner ? [{ value: 'sub', label: formatDiagramPath(project, diagramId) }] : [])]}
            />
          </Field>
          <Field label="Levels">
            <Select ariaLabel="Levels" value={depth} onChange={setDepth} options={[{ value: 'all', label: 'All levels' }, ...[1, 2, 3].map((n) => ({ value: String(n), label: `${n} below scope` }))]} />
          </Field>
          <Field label="Diagram orientation">
            <Select<'LR' | 'TB'> ariaLabel="Orientation" value={direction} onChange={setDirection} options={[{ value: 'LR', label: 'Horizontal' }, { value: 'TB', label: 'Vertical' }]} />
          </Field>
          {Object.keys(project.profiles).length > 0 && (
            <Field label="Profile">
              <Select ariaLabel="Profile" value={profileId ?? ''} onChange={(v) => setProfileId(v || null)} options={[{ value: '', label: 'All' }, ...Object.values(project.profiles).map((p) => ({ value: p.id, label: p.name }))]} />
            </Field>
          )}
          <Field label="Page format">
            <Select
              ariaLabel="Page format"
              value={settings.pageFormat}
              onChange={(v) =>
                editor().commit((d) => {
                  d.exportSettings.pageFormat = v as 'A4' | 'Letter';
                })
              }
              options={['A4', 'Letter']}
            />
          </Field>
          <Checkbox checked={landscape} onChange={setLandscape} label="Landscape pages for large diagrams" />
          <Checkbox checked={registries} onChange={setRegistries} label="Interface registries" />
          <Checkbox checked={validation} onChange={setValidation} label="Validation findings" />
          <div className="text-[11px] text-faint">Title, version and author come from the project settings (inspector with nothing selected).</div>
        </aside>
        <div className="doc-scroll min-w-0 flex-1 overflow-y-auto p-8">
          <article className="doc-paper mx-auto w-[210mm] max-w-full bg-white px-[16mm] py-[18mm] shadow-lg" style={{ fontFamily: 'ui-serif, Georgia, Cambria, "Times New Roman", serif' }}>
            <DocumentBody doc={doc} landscape={landscape} onPending={setPending} />
          </article>
        </div>
      </div>
    </div>
  );
}

function DocumentBody({ doc, landscape, onPending }: { doc: DocumentModel; landscape: boolean; onPending: (n: number) => void }) {
  const pendingRef = useRef(new Set<string>());
  const report = (key: string, done: boolean) => {
    if (done) pendingRef.current.delete(key);
    else pendingRef.current.add(key);
    onPending(pendingRef.current.size);
  };
  const flat: Section[] = [];
  const walk = (s: Section) => {
    flat.push(s);
    s.children.forEach(walk);
  };
  doc.sections.forEach(walk);
  const heading = (s: Section) => (s.number ? `${s.number}${s.level === 1 ? '.' : ''} ${s.title}` : s.title);
  return (
    <div className="doc text-[10.5pt] leading-[1.45]">
      <style>{DOC_CSS}</style>
      <header className="doc-title-page">
        <div className="text-[9pt] uppercase tracking-[0.18em] text-neutral-500">{doc.subtitle}</div>
        <h1 className="mt-3 text-[26pt] font-semibold leading-tight" style={{ fontFamily: 'ui-sans-serif, system-ui, sans-serif' }}>
          {doc.title}
        </h1>
        <table className="doc-meta mt-8">
          <tbody>
            <tr>
              <th>Version</th>
              <td>{doc.version}</td>
            </tr>
            <tr>
              <th>Date</th>
              <td>{doc.date}</td>
            </tr>
            {doc.author && (
              <tr>
                <th>Author</th>
                <td>{doc.author}</td>
              </tr>
            )}
            <tr>
              <th>Language</th>
              <td>{doc.language}</td>
            </tr>
          </tbody>
        </table>
        <p className="mt-10 text-[9pt] text-neutral-500">Generated from the architecture model. Edit the model, not this document.</p>
      </header>
      <nav className="doc-toc">
        <h2>Table of Contents</h2>
        <ol>
          {flat
            .filter((s) => s.level <= 2)
            .map((s) => (
              <li key={s.id} style={{ paddingLeft: (s.level - 1) * 14 }}>
                <a href={`#${s.id}`}>{heading(s)}</a>
              </li>
            ))}
        </ol>
      </nav>
      {flat.map((s) => {
        const H = `h${Math.min(s.level + 1, 6)}` as 'h2';
        return (
          <section key={s.id} id={s.id} className={s.level === 1 ? 'doc-chapter' : undefined}>
            <H>{heading(s)}</H>
            {s.blocks.map((b, i) => (
              <DocBlock key={i} block={b} landscape={landscape} report={report} k={`${s.id}-${i}`} />
            ))}
          </section>
        );
      })}
    </div>
  );
}

function DocBlock({ block: b, landscape, report, k }: { block: Block; landscape: boolean; report: (key: string, done: boolean) => void; k: string }) {
  switch (b.type) {
    case 'markdown':
      return <div className="doc-md" dangerouslySetInnerHTML={{ __html: block(b.text) }} />;
    case 'paragraph':
      return <p dangerouslySetInnerHTML={{ __html: inline(b.text) }} />;
    case 'list':
      return (
        <ul>
          {b.items.map((it, i) => (
            <li key={i} dangerouslySetInnerHTML={{ __html: inline(it) }} />
          ))}
        </ul>
      );
    case 'kv':
      return (
        <table className="doc-kv">
          <tbody>
            {b.rows.map(([key, v], i) => (
              <tr key={i}>
                <th>{key}</th>
                <td dangerouslySetInnerHTML={{ __html: inline(v) }} />
              </tr>
            ))}
          </tbody>
        </table>
      );
    case 'table':
      return (
        <table className="doc-table">
          <thead>
            <tr>
              {b.headers.map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {b.rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j} dangerouslySetInnerHTML={{ __html: inline(c) }} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    case 'callout':
      return (
        <div className={b.tone === 'warning' ? 'doc-callout warn' : 'doc-callout'}>
          <strong>{b.title}.</strong> <span dangerouslySetInnerHTML={{ __html: inline(b.text) }} />
        </div>
      );
    case 'mermaid':
      return <DocDiagram code={b.code} caption={b.caption} landscape={landscape && b.large} report={report} k={k} />;
  }
}

function DocDiagram({ code, caption, landscape, report, k }: { code: string; caption: string; landscape: boolean; report: (key: string, done: boolean) => void; k: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    report(k, false);
    void renderMermaid(code, 'neutral').then((r) => {
      if (!alive) return;
      if ('svg' in r) setSvg(r.svg);
      else setError(r.error);
      report(k, true);
    });
    return () => {
      alive = false;
      report(k, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, k]);
  return (
    <figure className={landscape ? 'doc-figure doc-landscape' : 'doc-figure'}>
      {svg ? <div className="doc-svg" dangerouslySetInnerHTML={{ __html: svg }} /> : error ? <div className="text-[9pt] text-red-700">Diagram could not be rendered: {error}</div> : <div className="text-[9pt] text-neutral-400">Rendering diagram…</div>}
      <figcaption>Figure: {caption}</figcaption>
    </figure>
  );
}

const DOC_CSS = `
.doc h2, .doc h3, .doc h4, .doc h5, .doc h6 { font-family: ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif; color: #111; break-after: avoid; page-break-after: avoid; }
.doc h2 { font-size: 16pt; font-weight: 650; margin: 0 0 8pt; padding-bottom: 4pt; border-bottom: 1.2pt solid #222; }
.doc h3 { font-size: 13pt; font-weight: 650; margin: 16pt 0 6pt; }
.doc h4 { font-size: 11.5pt; font-weight: 650; margin: 14pt 0 5pt; }
.doc h5, .doc h6 { font-size: 10.5pt; font-weight: 650; margin: 12pt 0 4pt; }
.doc p { margin: 0 0 6pt; }
.doc ul { margin: 0 0 8pt; padding-left: 16pt; list-style: disc; }
.doc code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 8.6pt; background: #f1f1f1; padding: 0 2pt; border-radius: 2pt; }
.doc-md blockquote { border-left: 2pt solid #999; margin: 0 0 8pt; padding-left: 8pt; color: #333; }
.doc-md ul, .doc-md ol { padding-left: 16pt; margin: 0 0 8pt; }
.doc-title-page { min-height: 230mm; display: flex; flex-direction: column; justify-content: center; break-after: page; page-break-after: always; }
.doc-meta th { text-align: left; font-weight: 600; padding: 2pt 14pt 2pt 0; font-family: ui-sans-serif, system-ui, sans-serif; font-size: 9.5pt; color: #444; }
.doc-meta td { font-size: 10.5pt; }
.doc-toc { break-after: page; page-break-after: always; }
.doc-toc ol { list-style: none; padding: 0; margin: 0; columns: 1; }
.doc-toc li { padding: 1.5pt 0; font-size: 10pt; }
.doc-toc a { color: #111; text-decoration: none; }
.doc-chapter { break-before: page; page-break-before: always; }
.doc-table, .doc-kv { width: 100%; border-collapse: collapse; margin: 4pt 0 10pt; font-family: ui-sans-serif, system-ui, sans-serif; font-size: 8.4pt; line-height: 1.35; }
.doc-table th { text-align: left; background: #ececec; border: 0.6pt solid #b9b9b9; padding: 3pt 4pt; font-weight: 600; }
.doc-table td { border: 0.6pt solid #cfcfcf; padding: 3pt 4pt; vertical-align: top; overflow-wrap: anywhere; }
.doc-table thead { display: table-header-group; }
.doc-table tr, .doc-kv tr { break-inside: avoid; page-break-inside: avoid; }
.doc-kv th { width: 32%; text-align: left; font-weight: 600; color: #333; padding: 2pt 6pt 2pt 0; vertical-align: top; border-bottom: 0.5pt solid #e2e2e2; }
.doc-kv td { padding: 2pt 0; border-bottom: 0.5pt solid #e2e2e2; overflow-wrap: anywhere; }
.doc-callout { border: 0.8pt solid #9a9a9a; border-left-width: 3pt; padding: 5pt 8pt; margin: 4pt 0 10pt; font-size: 9.5pt; break-inside: avoid; }
.doc-callout.warn { border-color: #333; background: #f6f6f6; }
.doc-figure { margin: 6pt 0 12pt; break-inside: avoid; page-break-inside: avoid; text-align: center; }
.doc-figure figcaption { font-size: 8.5pt; color: #555; margin-top: 4pt; font-style: italic; }
.doc-svg svg { max-width: 100%; height: auto; max-height: 230mm; }
.doc-landscape { page: landscape; break-before: page; }
.doc-landscape .doc-svg svg { max-height: 165mm; }
`;
