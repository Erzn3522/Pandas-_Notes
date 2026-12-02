import { useState } from 'react';
import type { ArchNode } from '@/domain/models/types';
import { compareProfiles } from '@/domain/profiles/profiles';
import { formatDiagramPath } from '@/domain/hierarchy/hierarchy';
import { Dialog, EmptyState, Field, Select } from '@/components/ui';
import { editor, useEditor } from '@/state/store';

/** Side-by-side comparison of two implementation profiles (e.g. simulation vs. real hardware). */
export function CompareDialog() {
  const open = useEditor((s) => s.dialog === 'compare');
  const project = useEditor((s) => s.project);
  const profiles = project ? Object.values(project.profiles) : [];
  const [a, setA] = useState(profiles.find((p) => p.kind === 'simulation')?.id ?? profiles[0]?.id ?? '');
  const [b, setB] = useState(profiles.find((p) => p.kind === 'hardware')?.id ?? profiles[1]?.id ?? '');
  if (!open || !project) return null;
  if (profiles.length < 2)
    return (
      <Dialog open onClose={() => editor().setDialog(null)} title="Compare implementation profiles">
        <EmptyState title="At least two profiles are needed">Add profiles in the project settings (inspector with nothing selected).</EmptyState>
      </Dialog>
    );
  const pa = project.profiles[a] ? a : profiles[0].id;
  const pb = project.profiles[b] ? b : profiles[1].id;
  const cmp = compareProfiles(project, pa, pb);
  const list = (nodes: ArchNode[]) =>
    nodes.length ? (
      <ul className="flex flex-col gap-0.5">
        {nodes.map((n) => (
          <li key={n.id}>
            <button
              type="button"
              className="text-left text-[12px] hover:text-accent"
              onClick={() => {
                editor().setDialog(null);
                editor().navigateToNode(n.id);
              }}
            >
              {n.name}
            </button>
            <div className="truncate text-[10.5px] text-faint">{formatDiagramPath(project, n.diagramId)}</div>
          </li>
        ))}
      </ul>
    ) : (
      <div className="text-[12px] text-faint">—</div>
    );
  const nameA = project.profiles[pa].name;
  const nameB = project.profiles[pb].name;
  return (
    <Dialog open onClose={() => editor().setDialog(null)} title="Compare implementation profiles" width={980}>
      <div className="mb-4 flex items-end gap-3">
        <Field label="Profile A">
          <Select ariaLabel="Profile A" value={pa} onChange={setA} options={profiles.map((p) => ({ value: p.id, label: p.name }))} />
        </Field>
        <Field label="Profile B">
          <Select ariaLabel="Profile B" value={pb} onChange={setB} options={profiles.map((p) => ({ value: p.id, label: p.name }))} />
        </Field>
        <div className="pb-1 text-[11.5px] text-muted">{cmp.shared.length} shared components (generic architecture)</div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">Only in {nameA}</div>
          {list(cmp.onlyA)}
        </div>
        <div>
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">Only in {nameB}</div>
          {list(cmp.onlyB)}
        </div>
      </div>
      <div className="mt-5 text-[11px] font-semibold uppercase tracking-wide text-muted">Interface differences (producers → consumers)</div>
      {cmp.interfaceDifferences.length ? (
        <table className="mt-1 w-full text-[12px]">
          <thead>
            <tr className="text-left text-[11px] text-muted">
              <th className="py-1 font-medium">Interface</th>
              <th className="py-1 font-medium">{nameA}</th>
              <th className="py-1 font-medium">{nameB}</th>
            </tr>
          </thead>
          <tbody>
            {cmp.interfaceDifferences.map((d) => (
              <tr key={d.interfaceId} className="border-t border-border">
                <td className="py-1 font-mono">{d.name}</td>
                <td className={d.inA.producers === 0 && d.inA.consumers > 0 ? 'py-1 text-warn' : 'py-1'}>
                  {d.inA.producers} → {d.inA.consumers}
                </td>
                <td className={d.inB.producers === 0 && d.inB.consumers > 0 ? 'py-1 text-warn' : 'py-1'}>
                  {d.inB.producers} → {d.inB.consumers}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="mt-1 text-[12px] text-faint">Identical interface availability.</div>
      )}
      <div className="mt-5 text-[11px] font-semibold uppercase tracking-wide text-muted">Configuration differences</div>
      {cmp.parameterDifferences.length ? (
        <table className="mt-1 w-full text-[12px]">
          <thead>
            <tr className="text-left text-[11px] text-muted">
              <th className="py-1 font-medium">Parameter</th>
              <th className="py-1 font-medium">Owner</th>
              <th className="py-1 font-medium">{nameA}</th>
              <th className="py-1 font-medium">{nameB}</th>
            </tr>
          </thead>
          <tbody>
            {cmp.parameterDifferences.map((d) => (
              <tr key={d.parameter.id} className="border-t border-border">
                <td className="py-1 font-mono">{d.parameter.name}</td>
                <td className="py-1">{d.ownerName}</td>
                <td className="py-1 font-mono">{d.valueA || '—'}</td>
                <td className="py-1 font-mono">{d.valueB || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="mt-1 text-[12px] text-faint">No parameter differences.</div>
      )}
    </Dialog>
  );
}
