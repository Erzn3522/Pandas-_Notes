import type { ArchitectureProject } from '@/domain/models/types';
import { buildDocument, type Block, type DocumentModel, type DocumentOptions, type Section } from '../document/documentModel';

/**
 * Deterministic Markdown renderer for the document model (GitHub-flavoured Markdown with
 * fenced Mermaid blocks). Same input → byte-identical output, so docs can live in Git.
 */

/** GitHub-compatible heading slug. */
export function githubSlug(text: string, used: Map<string, number>): string {
  const base = text
    .trim()
    .toLowerCase()
    .replace(/<[^>]*>/g, '')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
  const n = used.get(base) ?? 0;
  used.set(base, n + 1);
  return n ? `${base}-${n}` : base;
}

export function escapeTableCell(s: string): string {
  return s.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>').trim() || '—';
}

function renderBlock(b: Block): string {
  switch (b.type) {
    case 'markdown':
      return b.text.trim();
    case 'paragraph':
      return b.text.trim();
    case 'list':
      return b.items.map((i) => `- ${i}`).join('\n');
    case 'kv':
      return ['| Property | Value |', '|---|---|', ...b.rows.map(([k, v]) => `| ${escapeTableCell(k)} | ${escapeTableCell(v)} |`)].join('\n');
    case 'table':
      return [
        `| ${b.headers.map(escapeTableCell).join(' | ')} |`,
        `|${b.headers.map(() => '---').join('|')}|`,
        ...b.rows.map((r) => `| ${r.map(escapeTableCell).join(' | ')} |`),
      ].join('\n');
    case 'mermaid':
      return ['```mermaid', b.code.trimEnd(), '```', '', `*Figure: ${b.caption}*`].join('\n');
    case 'callout':
      return b.text
        .trim()
        .split('\n')
        .map((l, i) => (i === 0 ? `> **${b.title}${b.tone === 'warning' ? ' ⚠' : ''}:** ${l}` : `> ${l}`))
        .join('\n');
  }
}

export function renderMarkdown(doc: DocumentModel, opts: { toc?: boolean } = {}): string {
  const used = new Map<string, number>();
  const heading = (s: Section) => (s.number ? `${s.number}${s.level === 1 ? '.' : ''} ${s.title}` : s.title);
  const slugs = new Map<Section, string>();
  const assign = (s: Section) => {
    slugs.set(s, githubSlug(heading(s), used));
    s.children.forEach(assign);
  };
  // Reserve the title slug first, as GitHub does.
  githubSlug(doc.title, used);
  doc.sections.forEach(assign);

  const out: string[] = [`# ${doc.title}`, ''];
  out.push(`**${doc.subtitle}**`, '');
  const meta = [`Version: ${doc.version}`, `Date: ${doc.date}`, doc.author ? `Author: ${doc.author}` : '', `Language: ${doc.language}`].filter(Boolean);
  out.push(meta.join(' · '), '');
  out.push('> Generated from the architecture model. Do not edit by hand — edit the model and re-export.', '');

  if (opts.toc !== false) {
    out.push('## Table of Contents', '');
    const toc = (s: Section, depth: number) => {
      if (depth > 2) return;
      out.push(`${'  '.repeat(depth)}- [${heading(s)}](#${slugs.get(s)})`);
      s.children.forEach((c) => toc(c, depth + 1));
    };
    doc.sections.forEach((s) => toc(s, 0));
    out.push('');
  }

  const render = (s: Section) => {
    // Level 1 sections are rendered as "##" (the document title is "#").
    out.push(`${'#'.repeat(Math.min(s.level + 1, 6))} ${heading(s)}`, '');
    for (const b of s.blocks) out.push(renderBlock(b), '');
    s.children.forEach(render);
  };
  doc.sections.forEach(render);
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

export function exportMarkdown(p: ArchitectureProject, options: Partial<DocumentOptions> = {}): string {
  return renderMarkdown(buildDocument(p, options));
}
