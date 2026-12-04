import { memo } from 'react';
import { Handle, NodeResizer, NodeToolbar, Position, type NodeProps } from '@xyflow/react';
import { AlertTriangle, ArrowDownToLine, ArrowUpFromLine, Copy, Layers, SquareArrowOutUpRight, Trash2 } from 'lucide-react';
import { accentVar, TypeIcon } from '@/components/Icon';
import { cx, Markdown } from '@/components/ui';
import { NODE_HEADER_HEIGHT, PORT_ROW_HEIGHT } from '@/domain/graph/layout';
import { portOffsetY } from '@/domain/graph/geometry';
import { addPortToNode, deleteSelection, duplicateSelection, openOrCreateInternalDiagram } from '@/state/commands';
import type { ArchFlowNode, PortView } from '../flowModel';
import { FLUSH_GEOMETRY_EVENT } from '../canvasEvents';

const KIND_TAG: Record<string, string> = { service: 'srv', action: 'act', tf: 'tf', hardware: 'hw', safety: 'safety', config: 'cfg' };

function PortRow({ port, index, nodeWidth }: { port: PortView; index: number; nodeWidth: number }) {
  const left = port.side === 'left';
  const top = portOffsetY(index);
  const title = [
    `${port.name} (${port.direction})`,
    port.ifaceName ? `Interface: ${port.ifaceName}` : 'No interface assigned',
    port.ifaceKind ? `Kind: ${port.ifaceKind}` : '',
    port.dataType ? `Type: ${port.dataType}` : '',
    port.unresolved ? '⚠ Not bound to any internal component' : '',
  ]
    .filter(Boolean)
    .join('\n');
  return (
    <>
      <Handle
        id={port.id}
        type={port.direction === 'in' ? 'target' : 'source'}
        position={left ? Position.Left : Position.Right}
        style={{ top, borderColor: port.ifaceKind ? accentVar(port.accent) : undefined, borderStyle: port.ifaceKind ? 'solid' : 'dashed' }}
        title={title}
      />
      <div
        className={cx('pointer-events-none absolute flex items-center gap-1 font-mono text-[10.5px] leading-none text-muted', left ? 'justify-start' : 'justify-end')}
        style={{ top: top - PORT_ROW_HEIGHT / 2, height: PORT_ROW_HEIGHT, [left ? 'left' : 'right']: 9, maxWidth: nodeWidth / 2 - 14 }}
      >
        {!left && port.unresolved && <AlertTriangle size={10} className="shrink-0 text-warn" />}
        {!left && port.ifaceKind && KIND_TAG[port.ifaceKind] && <span className="shrink-0 text-[9px] uppercase text-faint">{KIND_TAG[port.ifaceKind]}</span>}
        <span className="truncate">{port.name}</span>
        {left && port.ifaceKind && KIND_TAG[port.ifaceKind] && <span className="shrink-0 text-[9px] uppercase text-faint">{KIND_TAG[port.ifaceKind]}</span>}
        {left && port.unresolved && <AlertTriangle size={10} className="shrink-0 text-warn" />}
      </div>
    </>
  );
}

function ArchNodeViewImpl({ id, data, selected, width = 200, height = 72 }: NodeProps<ArchFlowNode>) {
  const { node, def, ports, childCount, hasChildDiagram, issue, profileNames } = data;
  const accent = accentVar(node.style.color ?? def.accent);
  const isSafety = node.tags.some((t) => t.toLowerCase() === 'safety');
  const leftPorts = ports.filter((p) => p.side === 'left');
  const rightPorts = ports.filter((p) => p.side === 'right');
  const minHeight = def.showsPorts ? NODE_HEADER_HEIGHT + Math.max(leftPorts.length, rightPorts.length) * PORT_ROW_HEIGHT + 10 : 40;

  const resizer = (
    <NodeResizer
      isVisible={selected}
      minWidth={120}
      minHeight={Math.max(40, minHeight)}
      onResizeEnd={() => window.dispatchEvent(new Event(FLUSH_GEOMETRY_EVENT))}
      lineStyle={{ borderColor: 'transparent' }}
    />
  );

  if (def.shape === 'group') {
    return (
      <>
        {resizer}
        <div className={cx('h-full w-full rounded-xl border-[1.5px] border-dashed', selected ? 'border-accent' : 'border-border-strong')} style={{ background: 'color-mix(in srgb, var(--panel-2) 45%, transparent)' }}>
          <div className="px-3 pt-2 text-[11.5px] font-semibold uppercase tracking-wide text-muted">{node.name}</div>
        </div>
      </>
    );
  }

  if (def.shape === 'note') {
    return (
      <>
        {resizer}
        <div
          className={cx('h-full w-full overflow-hidden rounded-sm border px-3 py-2 shadow-sm', selected ? 'border-accent' : 'border-transparent')}
          style={{ background: 'color-mix(in srgb, var(--c-yellow) 14%, var(--node))' }}
        >
          <div className="mb-1 text-[12px] font-semibold">{node.name}</div>
          <Markdown text={node.description || node.shortDescription || '*Empty note*'} className="text-[11.5px] text-muted" />
        </div>
      </>
    );
  }

  const shapeCls =
    def.shape === 'pill' ? 'rounded-[28px]' : def.shape === 'rounded' ? 'rounded-xl' : def.shape === 'cylinder' ? 'rounded-[14px_14px_10px_10px]' : 'rounded-md';
  const diamond = def.shape === 'diamond';

  return (
    <>
      {resizer}
      <NodeToolbar isVisible={selected && data.singleSelected} position={Position.Top} offset={8}>
        <div className="flex items-center gap-0.5 rounded-md border border-border bg-panel p-0.5 shadow-md">
          {def.canContainDiagram && (
            <ToolbarBtn label={hasChildDiagram ? 'Open internal architecture (Enter)' : 'Create internal architecture'} onClick={() => openOrCreateInternalDiagram(id)}>
              {hasChildDiagram ? <SquareArrowOutUpRight size={13} /> : <Layers size={13} />}
            </ToolbarBtn>
          )}
          {def.showsPorts && (
            <>
              <ToolbarBtn label="Add input port" onClick={() => addPortToNode(id, 'in')}>
                <ArrowDownToLine size={13} className="-rotate-90" />
              </ToolbarBtn>
              <ToolbarBtn label="Add output port" onClick={() => addPortToNode(id, 'out')}>
                <ArrowUpFromLine size={13} className="rotate-90" />
              </ToolbarBtn>
            </>
          )}
          <ToolbarBtn label="Duplicate (Ctrl/⌘+D)" onClick={duplicateSelection}>
            <Copy size={13} />
          </ToolbarBtn>
          <ToolbarBtn label="Delete (Del)" onClick={deleteSelection}>
            <Trash2 size={13} />
          </ToolbarBtn>
        </div>
      </NodeToolbar>
      <div
        className={cx(
          'relative h-full w-full transition-shadow',
          !diamond && shapeCls,
          !diamond && 'border bg-node',
          !diamond && (selected ? 'border-accent ring-2 ring-accent/25' : isSafety ? 'border-[var(--c-red)]' : 'border-border-strong'),
          !diamond && def.id === 'external' && 'border-dashed',
          !diamond && isSafety && 'border-[1.5px]',
        )}
        style={{ boxShadow: !diamond ? (hasChildDiagram ? `var(--shadow), 3px 3px 0 -1px var(--node), 3px 3px 0 0 var(--border-strong)` : 'var(--shadow)') : undefined }}
      >
        {diamond && (
          <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden>
            <path d={`M ${width / 2} 1 L ${width - 1} ${height / 2} L ${width / 2} ${height - 1} L 1 ${height / 2} Z`} fill="var(--node)" stroke={selected ? 'var(--accent)' : accent} strokeWidth={1.5} />
          </svg>
        )}
        {!diamond && def.shape !== 'pill' && <div className="absolute bottom-2 left-0 top-2 w-[3px] rounded-r" style={{ background: accent }} />}
        <div className={cx('relative flex items-start gap-1.5 px-3 pt-2', diamond && 'h-full flex-col items-center justify-center px-6 pt-0 text-center')} style={{ height: diamond ? undefined : NODE_HEADER_HEIGHT - 4 }}>
          {!diamond && <TypeIcon name={node.style.icon ?? def.icon} size={14} className="mt-[1px] shrink-0" style={{ color: accent }} />}
          <div className="min-w-0 flex-1">
            <div className={cx('truncate text-[12.5px] font-semibold leading-tight text-text', diamond && 'whitespace-normal')} title={node.name}>
              {node.name}
            </div>
            <div className="mt-0.5 flex items-center gap-1 truncate text-[10.5px] leading-tight text-muted">
              <span className="truncate">{node.technicalName ? <span className="font-mono">{node.technicalName}</span> : def.label}</span>
              {profileNames.map((n) => (
                <span key={n} className="shrink-0 rounded bg-panel-2 px-1 text-[9.5px] text-faint">
                  {n}
                </span>
              ))}
            </div>
          </div>
          {!diamond && issue && (
            <span title={issue === 'error' ? 'Validation errors' : 'Validation warnings'} className={issue === 'error' ? 'text-danger' : 'text-warn'}>
              <AlertTriangle size={13} />
            </span>
          )}
          {!diamond && hasChildDiagram && (
            <button
              type="button"
              className="nodrag flex h-[18px] shrink-0 items-center gap-0.5 rounded border border-border bg-panel-2 px-1 text-[10px] font-medium text-muted hover:border-accent hover:text-accent"
              title={`Open internal architecture (${childCount} component${childCount === 1 ? '' : 's'}) — or double-click`}
              onClick={(e) => {
                e.stopPropagation();
                openOrCreateInternalDiagram(id);
              }}
            >
              <Layers size={11} />
              {childCount}
            </button>
          )}
        </div>
        {def.showsPorts && (
          <>
            {/* Anchors for bundled lines (one line per component pair); not user-connectable. */}
            <Handle id="bundle-l" type="target" position={Position.Left} isConnectable={false} style={{ top: '50%', opacity: 0, pointerEvents: 'none' }} />
            <Handle id="bundle-r" type="source" position={Position.Right} isConnectable={false} style={{ top: '50%', opacity: 0, pointerEvents: 'none' }} />
            {leftPorts.map((p, i) => (
              <PortRow key={p.id} port={p} index={i} nodeWidth={width} />
            ))}
            {rightPorts.map((p, i) => (
              <PortRow key={p.id} port={p} index={i} nodeWidth={width} />
            ))}
          </>
        )}
      </div>
    </>
  );
}

function ToolbarBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" title={label} aria-label={label} className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-hover hover:text-text" onClick={onClick}>
      {children}
    </button>
  );
}

export const ArchNodeView = memo(ArchNodeViewImpl);
