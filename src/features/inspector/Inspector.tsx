import { useEditor } from '@/state/store';
import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalSpaceAround, AlignStartHorizontal, AlignStartVertical, AlignVerticalSpaceAround } from 'lucide-react';
import { IconButton } from '@/components/ui';
import { alignSelection, deleteSelection, type AlignMode } from '@/state/commands';
import { NodeInspector } from './NodeInspector';
import { InterfaceInspector } from './InterfaceInspector';
import { BindingInspector, BoundaryPortInspector, ConnectionInspector } from './ConnectionInspector';
import { ProjectInspector } from './ProjectInspector';
import { InspectorHeader } from './shared';
import type { RouteStyle } from '@/domain/models/types';
import { setEdgeRoute } from '@/domain/operations/operations';
import { Button, Select } from '@/components/ui';
import { editor, EMPTY_SELECTION } from '@/state/store';

const ALIGN: Array<[AlignMode, string, React.ReactNode]> = [
  ['left', 'Align left', <AlignStartVertical key="l" size={14} />],
  ['hcenter', 'Align horizontal centers', <AlignCenterVertical key="hc" size={14} />],
  ['right', 'Align right', <AlignEndVertical key="r" size={14} />],
  ['top', 'Align top', <AlignStartHorizontal key="t" size={14} />],
  ['vcenter', 'Align vertical centers', <AlignCenterHorizontal key="vc" size={14} />],
  ['bottom', 'Align bottom', <AlignEndHorizontal key="b" size={14} />],
  ['hdistribute', 'Distribute horizontally', <AlignHorizontalSpaceAround key="hd" size={14} />],
  ['vdistribute', 'Distribute vertically', <AlignVerticalSpaceAround key="vd" size={14} />],
];

export function Inspector() {
  const sel = useEditor((s) => s.selection);
  const hasProject = useEditor((s) => !!s.project);
  if (!hasProject) return null;
  let body: React.ReactNode;
  if (sel.interfaceId) body = <InterfaceInspector interfaceId={sel.interfaceId} />;
  else if (sel.nodeIds.length === 1 && !sel.edgeIds.length) body = <NodeInspector nodeId={sel.nodeIds[0]} />;
  else if (sel.edgeIds.length + sel.bindingIds.length > 1 && sel.nodeIds.length === 0) body = <MultiEdgeInspector />;
  else if (sel.nodeIds.length > 1)
    body = (
      <div>
        <InspectorHeader title={`${sel.nodeIds.length} components selected`} subtitle={sel.edgeIds.length ? `${sel.edgeIds.length} connection(s)` : undefined} />
        <div className="flex flex-col gap-2 p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">Arrange</div>
          <div className="flex flex-wrap gap-0.5">
            {ALIGN.map(([mode, label, icon]) => (
              <IconButton key={mode} label={label} onClick={() => alignSelection(mode)}>
                {icon}
              </IconButton>
            ))}
          </div>
          {sel.edgeIds.length + sel.bindingIds.length > 0 && <BulkRoute />}
          <button type="button" className="self-start text-[12px] text-danger hover:underline" onClick={deleteSelection}>
            Delete selection
          </button>
        </div>
      </div>
    );
  else if (sel.edgeIds.length === 1) body = <ConnectionInspector connectionId={sel.edgeIds[0]} />;
  else if (sel.bindingIds.length === 1) body = <BindingInspector bindingId={sel.bindingIds[0]} />;
  else if (sel.boundaryPortId) body = <BoundaryPortInspector portId={sel.boundaryPortId} />;
  else body = <ProjectInspector />;
  return <div className="h-full overflow-y-auto">{body}</div>;
}

/** Apply one route style to every selected connection/binding in the current diagram. */
function BulkRoute() {
  const sel = useEditor((s) => s.selection);
  const diagramId = useEditor((s) => s.currentDiagramId)!;
  const routes = useEditor((s) => s.project!.diagrams[diagramId]?.edgeRoutes ?? {});
  const ids = [...sel.edgeIds, ...sel.bindingIds];
  const styles = new Set(ids.map((id) => routes[id]?.style ?? 'bezier'));
  const current = styles.size === 1 ? [...styles][0] : '';
  const apply = (style: RouteStyle) =>
    editor().commit((d) => {
      for (const id of ids) setEdgeRoute(d, diagramId, id, { style, points: d.diagrams[diagramId].edgeRoutes?.[id]?.points ?? [] });
    });
  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">Route style ({ids.length} connections)</div>
      <Select<string>
        ariaLabel="Route style for selected connections"
        value={current}
        onChange={(v) => v && apply(v as RouteStyle)}
        options={[
          ...(current ? [] : [{ value: '', label: 'Mixed…' }]),
          { value: 'bezier', label: 'Curved' },
          { value: 'orthogonal', label: 'Orthogonal' },
          { value: 'straight', label: 'Straight' },
        ]}
      />
      <Button
        size="sm"
        onClick={() =>
          editor().commit((d) => {
            for (const id of ids) setEdgeRoute(d, diagramId, id, null);
          })
        }
      >
        Reset routes (remove bend points)
      </Button>
    </div>
  );
}

function MultiEdgeInspector() {
  const sel = useEditor((s) => s.selection);
  return (
    <div>
      <InspectorHeader title={`${sel.edgeIds.length + sel.bindingIds.length} connections selected`} />
      <div className="flex flex-col gap-3 p-3">
        <BulkRoute />
        <button type="button" className="self-start text-[12px] text-danger hover:underline" onClick={deleteSelection}>
          Delete selection
        </button>
      </div>
    </div>
  );
}

/** Select every connection and binding at the current level (for bulk route changes). */
export function selectAllConnections() {
  const s = editor();
  const p = s.project;
  const dia = s.currentDiagramId;
  if (!p || !dia) return;
  s.setSelection({
    ...EMPTY_SELECTION,
    edgeIds: Object.values(p.connections).filter((c) => c.diagramId === dia).map((c) => c.id),
    bindingIds: Object.values(p.boundaryBindings).filter((b) => b.diagramId === dia).map((b) => b.id),
  });
}
