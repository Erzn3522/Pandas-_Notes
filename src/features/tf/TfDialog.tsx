import { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { addTfRelation, deleteTfRelation, updateTfRelation } from '@/domain/operations/operations';
import { tfToMermaid } from '@/exporters/document/documentModel';
import { Button, Checkbox, Dialog, IconButton, Select, TextInput } from '@/components/ui';
import { editor, useEditor } from '@/state/store';
import { useValidation } from '@/state/useDerived';
import { isDarkTheme, renderMermaid } from '../export/mermaidRender';

/** Dedicated TF (coordinate frame) view: tree visualization + editable relation table. */
export function TfDialog() {
  const open = useEditor((s) => s.dialog === 'tf');
  const project = useEditor((s) => s.project);
  const issues = useValidation().filter((i) => i.rule === 'ros2.tf');
  const [svg, setSvg] = useState('');
  const code = useMemo(() => (project ? tfToMermaid(project) : ''), [project]);
  useEffect(() => {
    if (!open || !code) return;
    let alive = true;
    void renderMermaid(code, isDarkTheme() ? 'dark' : 'default').then((r) => alive && setSvg('svg' in r ? r.svg : ''));
    return () => {
      alive = false;
    };
  }, [open, code]);
  if (!open || !project) return null;
  const rels = Object.values(project.tfRelations).sort((a, b) => a.parentFrame.localeCompare(b.parentFrame) || a.childFrame.localeCompare(b.childFrame));
  const nodes = Object.values(project.nodes).sort((a, b) => a.name.localeCompare(b.name));
  const up = (id: string, patch: Parameters<typeof updateTfRelation>[2]) => editor().commit((d) => updateTfRelation(d, id, patch));
  return (
    <Dialog open onClose={() => editor().setDialog(null)} title="Coordinate frames (TF)" width={1100}>
      <div className="flex gap-4">
        <div className="w-[360px] shrink-0">
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">TF tree</div>
          <div className="rounded-md border border-border bg-panel p-2 [&_svg]:h-auto [&_svg]:max-w-full">
            {rels.length ? <div dangerouslySetInnerHTML={{ __html: svg }} /> : <div className="p-4 text-center text-[12px] text-faint">No transforms defined.</div>}
          </div>
          <div className="mt-1 text-[11px] text-faint">Solid: static · dotted: dynamic (label = publisher)</div>
          {issues.length > 0 && (
            <ul className="mt-3 flex flex-col gap-1">
              {issues.map((i) => (
                <li key={i.key} className={i.severity === 'error' ? 'text-[12px] text-danger' : 'text-[12px] text-warn'}>
                  {i.message}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <table className="w-full text-[12px]">
            <thead>
              <tr className="text-left text-[11px] text-muted">
                <th className="pb-1 font-medium">Parent</th>
                <th className="pb-1 font-medium">Child</th>
                <th className="pb-1 font-medium">Static</th>
                <th className="pb-1 font-medium">Publisher</th>
                <th className="pb-1 font-medium">Translation</th>
                <th className="pb-1 font-medium">Rotation</th>
                <th className="pb-1 font-medium">Calibration / notes</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rels.map((t) => (
                <tr key={t.id} className="border-t border-border align-top">
                  <td className="py-1 pr-1">
                    <TextInput value={t.parentFrame} mono onCommit={(v) => up(t.id, { parentFrame: v.trim() })} ariaLabel="Parent frame" />
                  </td>
                  <td className="py-1 pr-1">
                    <TextInput value={t.childFrame} mono onCommit={(v) => up(t.id, { childFrame: v.trim() })} ariaLabel="Child frame" />
                  </td>
                  <td className="py-1 pr-1 pt-2">
                    <Checkbox checked={t.isStatic} onChange={(v) => up(t.id, { isStatic: v })} label="" />
                  </td>
                  <td className="py-1 pr-1">
                    <Select
                      ariaLabel="Publisher"
                      className="w-[150px]"
                      value={t.publisherNodeId ?? ''}
                      onChange={(v) => up(t.id, { publisherNodeId: v || null })}
                      options={[{ value: '', label: '—' }, ...nodes.map((n) => ({ value: n.id, label: n.technicalName || n.name }))]}
                    />
                  </td>
                  <td className="py-1 pr-1">
                    <TextInput value={t.translation} mono onCommit={(v) => up(t.id, { translation: v })} placeholder="[x, y, z] m" ariaLabel="Translation" />
                  </td>
                  <td className="py-1 pr-1">
                    <TextInput value={t.rotation} mono onCommit={(v) => up(t.id, { rotation: v })} placeholder="[r, p, y] rad" ariaLabel="Rotation" />
                  </td>
                  <td className="py-1 pr-1">
                    <TextInput value={t.calibrationRef || t.description} onCommit={(v) => up(t.id, { calibrationRef: v })} ariaLabel="Calibration" />
                  </td>
                  <td className="py-1">
                    <IconButton label="Delete transform" onClick={() => editor().commit((d) => deleteTfRelation(d, t.id))}>
                      <Trash2 size={13} />
                    </IconButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Button size="sm" className="mt-2" onClick={() => editor().commit((d) => addTfRelation(d, { parentFrame: 'base_link', childFrame: `frame_${rels.length + 1}` }))}>
            <Plus size={12} /> Add transform
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
