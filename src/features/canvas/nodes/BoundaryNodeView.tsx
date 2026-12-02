import { memo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { AlertTriangle, CornerLeftUp } from 'lucide-react';
import { accentVar } from '@/components/Icon';
import { cx } from '@/components/ui';
import { getInterfaceKind } from '@/domain/registry/registry';
import { editor } from '@/state/store';
import { BOUNDARY_HANDLE, type BoundaryFlowNode } from '../flowModel';

/**
 * A public port of the subsystem, shown inside its internal diagram. Inputs sit on the
 * left and feed inward; outputs sit on the right. Shows where the interface comes from /
 * goes to outside the subsystem, with one-click navigation to that external component.
 */
function BoundaryNodeViewImpl({ data, selected }: NodeProps<BoundaryFlowNode>) {
  const isIn = data.direction === 'in';
  const accent = data.ifaceKind ? accentVar(getInterfaceKind(data.ifaceKind).edge.accent) : 'var(--muted)';
  const gotoPeer = (nodeId: string) => editor().navigateToNode(nodeId);
  return (
    <div
      className={cx(
        'relative flex h-full w-full flex-col justify-center rounded-full border-[1.5px] border-dashed bg-panel px-5 text-left',
        selected ? 'border-accent ring-2 ring-accent/25' : 'border-border-strong',
      )}
      title={`${isIn ? 'Public input' : 'Public output'} of the subsystem${data.boundCount ? '' : ' — not bound to any internal component'}`}
    >
      <Handle id={BOUNDARY_HANDLE} type={isIn ? 'source' : 'target'} position={isIn ? Position.Right : Position.Left} style={{ borderColor: accent }} />
      <div className="flex items-center gap-1 text-[9.5px] font-semibold uppercase tracking-wide text-faint">
        <span>{isIn ? 'Public input' : 'Public output'}</span>
        {data.peers.length > 0 && (
          <span className="flex min-w-0 items-center gap-0.5 normal-case tracking-normal">
            · {isIn ? 'from' : 'to'}
            {data.peers.slice(0, 2).map((p) => (
              <button
                key={p.nodeId}
                type="button"
                className="nodrag truncate font-medium text-muted underline decoration-dotted underline-offset-2 hover:text-accent"
                title={`Go to ${p.name} (one level up)`}
                onClick={(e) => {
                  e.stopPropagation();
                  gotoPeer(p.nodeId);
                }}
              >
                {p.name}
              </button>
            ))}
            {data.peers.length > 2 && <span>+{data.peers.length - 2}</span>}
            <CornerLeftUp size={10} />
          </span>
        )}
        {data.boundCount === 0 && <AlertTriangle size={11} className="ml-auto text-warn" aria-label="Unbound" />}
      </div>
      <div className="truncate font-mono text-[12px] font-medium text-text" style={{ color: data.ifaceName ? undefined : 'var(--faint)' }}>
        {data.ifaceName ?? data.name}
      </div>
      {data.dataType && <div className="truncate font-mono text-[10px] text-muted">{data.dataType}</div>}
    </div>
  );
}

export const BoundaryNodeView = memo(BoundaryNodeViewImpl);
