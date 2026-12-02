import { useEditor } from '@/state/store';
import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalSpaceAround, AlignStartHorizontal, AlignStartVertical, AlignVerticalSpaceAround } from 'lucide-react';
import { IconButton } from '@/components/ui';
import { alignSelection, deleteSelection, type AlignMode } from '@/state/commands';
import { NodeInspector } from './NodeInspector';
import { InterfaceInspector } from './InterfaceInspector';
import { BindingInspector, BoundaryPortInspector, ConnectionInspector } from './ConnectionInspector';
import { ProjectInspector } from './ProjectInspector';
import { InspectorHeader } from './shared';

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
