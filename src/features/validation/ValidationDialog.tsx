import { useState } from 'react';
import { AlertCircle, AlertTriangle, Info } from 'lucide-react';
import type { ArchitectureProject } from '@/domain/models/types';
import type { Severity, ValidationIssue } from '@/domain/validation/validation';
import { formatDiagramPath } from '@/domain/hierarchy/hierarchy';
import { Checkbox, cx, Dialog, EmptyState } from '@/components/ui';
import { editor, EMPTY_SELECTION, useEditor } from '@/state/store';
import { useValidation } from '@/state/useDerived';

/** Navigate from a validation finding to the affected entity. */
export function goToIssue(p: ArchitectureProject, issue: ValidationIssue): void {
  const s = editor();
  const { kind, id } = issue.target;
  if (kind === 'node' && p.nodes[id]) s.navigateToNode(id);
  else if (kind === 'port' && p.ports[id]) s.navigateToNode(p.ports[id].nodeId);
  else if (kind === 'connection' && p.connections[id]) {
    s.openDiagram(p.connections[id].diagramId);
    s.setSelection({ ...EMPTY_SELECTION, edgeIds: [id] });
    s.requestFocus([p.connections[id].sourceNodeId, p.connections[id].targetNodeId]);
  } else if (kind === 'binding' && p.boundaryBindings[id]) {
    s.openDiagram(p.boundaryBindings[id].diagramId);
    s.setSelection({ ...EMPTY_SELECTION, bindingIds: [id] });
  } else if (kind === 'interface' && p.interfaces[id]) s.navigateToInterface(id);
  else if (kind === 'parameter' && p.parameters[id]) s.navigateToNode(p.parameters[id].ownerNodeId);
  else if (kind === 'tf') s.setDialog('tf');
  else if (kind === 'diagram' && p.diagrams[id]) s.openDiagram(id);
}

export function ValidationDialog() {
  const open = useEditor((s) => s.dialog === 'validation');
  const project = useEditor((s) => s.project);
  const issues = useValidation();
  const [show, setShow] = useState<Record<Severity, boolean>>({ error: true, warning: true, info: false });
  if (!open || !project) return null;
  const counts = { error: 0, warning: 0, info: 0 };
  issues.forEach((i) => counts[i.severity]++);
  const visible = issues.filter((i) => show[i.severity]);
  const where = (i: ValidationIssue) => {
    const { kind, id } = i.target;
    if (kind === 'node' && project.nodes[id]) return formatDiagramPath(project, project.nodes[id].diagramId);
    if (kind === 'port' && project.ports[id]) return formatDiagramPath(project, project.nodes[project.ports[id].nodeId]?.diagramId ?? '');
    if (kind === 'connection' && project.connections[id]) return formatDiagramPath(project, project.connections[id].diagramId);
    if (kind === 'binding' && project.boundaryBindings[id]) return formatDiagramPath(project, project.boundaryBindings[id].diagramId);
    if (kind === 'interface') return 'Interface registry';
    if (kind === 'tf') return 'TF tree';
    return '';
  };
  return (
    <Dialog open onClose={() => editor().setDialog(null)} title="Architecture validation" width={820}>
      <div className="mb-3 flex items-center gap-4">
        <Checkbox checked={show.error} onChange={(v) => setShow({ ...show, error: v })} label={<span className="text-danger">{counts.error} errors</span>} />
        <Checkbox checked={show.warning} onChange={(v) => setShow({ ...show, warning: v })} label={<span className="text-warn">{counts.warning} warnings</span>} />
        <Checkbox checked={show.info} onChange={(v) => setShow({ ...show, info: v })} label={<span className="text-muted">{counts.info} info</span>} />
        <span className="ml-auto text-[11px] text-faint">Validation never blocks editing. Tag items “TBD” or “external” to mark intentionally open ends.</span>
      </div>
      {visible.length === 0 ? (
        <EmptyState title="No findings">Nothing to report for the selected severities.</EmptyState>
      ) : (
        <ul className="flex flex-col">
          {visible.map((i) => (
            <li key={i.key}>
              <button
                type="button"
                className="flex w-full items-start gap-2 rounded px-2 py-1.5 text-left hover:bg-hover"
                onClick={() => {
                  editor().setDialog(null);
                  goToIssue(project, i);
                }}
              >
                <span className={cx('mt-[1px] shrink-0', i.severity === 'error' ? 'text-danger' : i.severity === 'warning' ? 'text-warn' : 'text-muted')}>
                  {i.severity === 'error' ? <AlertCircle size={14} /> : i.severity === 'warning' ? <AlertTriangle size={14} /> : <Info size={14} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[12.5px]">{i.message}</span>
                  <span className="block truncate text-[11px] text-faint">
                    {where(i)} · {i.rule}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
