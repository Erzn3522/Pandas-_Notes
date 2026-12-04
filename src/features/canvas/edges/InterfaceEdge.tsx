import { memo, useMemo } from 'react';
import { BaseEdge, EdgeLabelRenderer, useStore, type Edge, type EdgeProps } from '@xyflow/react';
import { AltBendHitPath, edgePath, RouteHandles } from './routeEditing';
import { AlertTriangle } from 'lucide-react';
import { accentVar } from '@/components/Icon';
import { cx } from '@/components/ui';
import { getInterfaceKind } from '@/domain/registry/registry';
import { editor, EMPTY_SELECTION } from '@/state/store';
import type { BindingEdgeData, InterfaceEdgeData } from '../flowModel';

/**
 * Interface connections are styled per interface kind using dash pattern, width and
 * markers (not color alone), so they remain distinguishable in monochrome print.
 */
const KIND_PREFIX: Record<string, string> = { service: 'srv', action: 'act', tf: 'tf', hardware: 'hw', safety: '⚠', config: 'cfg' };

function InterfaceEdgeImpl(props: EdgeProps<Edge<InterfaceEdgeData>>) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, selected } = props;
  const route = data?.route ?? null;
  const { d: path, mid } = useMemo(
    () => edgePath(sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, route),
    [sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, route],
  );
  const [labelX, labelY] = [mid.x, mid.y];
  const kind = getInterfaceKind(data?.kind ?? 'data');
  const color = data?.issue === 'error' ? 'var(--danger)' : selected ? 'var(--accent)' : accentVar(kind.edge.accent);
  const markerColor = data?.issue === 'error' ? 'danger' : selected ? 'accent' : kind.edge.accent;
  // In "auto" mode labels appear once zoomed in enough to read them (always when selected or invalid).
  const zoomedIn = useStore((st) => st.transform[2] >= 0.8);
  const showLabel = data?.labelMode === 'always' || (data?.labelMode === 'auto' && (zoomedIn || selected || !!data.issue));
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        interactionWidth={14}
        markerEnd={kind.edge.markerEnd !== 'none' ? `url(#hae-${kind.edge.markerEnd}-${markerColor})` : undefined}
        markerStart={kind.edge.markerStart !== 'none' ? `url(#hae-${kind.edge.markerStart}-${markerColor})` : undefined}
        style={{
          stroke: color,
          strokeWidth: kind.edge.width + (selected ? 0.6 : 0) + (data?.members ? 1.2 : 0),
          strokeDasharray: kind.edge.dash ?? undefined,
          opacity: data?.dimmed ? 0.2 : 1,
        }}
      />
      {data && (
        <AltBendHitPath d={path} diagramId={data.diagramId} edgeId={data.connectionId} selectIds={data.members} route={data.route} source={{ x: sourceX, y: sourceY }} target={{ x: targetX, y: targetY }} />
      )}
      {selected && data && (
        <RouteHandles diagramId={data.diagramId} edgeId={data.connectionId} route={data.route} source={{ x: sourceX, y: sourceY }} target={{ x: targetX, y: targetY }} />
      )}
      {showLabel && data?.label && (
        <EdgeLabelRenderer>
          <button
            type="button"
            className={cx(
              'nodrag nopan absolute flex max-w-[220px] items-center gap-1 rounded border bg-panel px-1.5 py-[1px] font-mono text-[10.5px] leading-[15px] shadow-sm',
              selected ? 'border-accent text-accent' : data.issue === 'error' ? 'border-danger text-danger' : 'border-border text-text hover:border-border-strong',
            )}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`, pointerEvents: 'all', opacity: data.dimmed ? 0.25 : 1 }}
            title={data.members ? `${data.label}:\n${data.tooltip ?? ''}` : `${kind.label}: ${data.label}`}
            onClick={(e) => {
              e.stopPropagation();
              editor().setSelection({ ...EMPTY_SELECTION, edgeIds: data.members ?? [data.connectionId] });
            }}
          >
            {data.issue && <AlertTriangle size={10} className={data.issue === 'error' ? 'text-danger' : 'text-warn'} />}
            {KIND_PREFIX[kind.id] && <span className="text-[9px] uppercase text-faint">{KIND_PREFIX[kind.id]}</span>}
            <span className="truncate">{data.label}</span>
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

function BindingEdgeImpl(props: EdgeProps<Edge<BindingEdgeData>>) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected, data } = props;
  const route = data?.route ?? null;
  const { d: path } = useMemo(
    () => edgePath(sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, route),
    [sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, route],
  );
  const color = data?.issue === 'error' ? 'var(--danger)' : selected ? 'var(--accent)' : 'var(--faint)';
  return (
    <>
    <BaseEdge
      id={id}
      path={path}
      interactionWidth={12}
      markerEnd={`url(#hae-arrow-${data?.issue === 'error' ? 'danger' : selected ? 'accent' : 'faint'})`}
      style={{ stroke: color, strokeWidth: selected ? 1.8 : 1.3, strokeDasharray: '4 3', opacity: data?.dimmed ? 0.2 : 1 }}
    />
    {/* After BaseEdge so the Alt+drag hit path is on top of React Flow's interaction path. */}
    {data && <AltBendHitPath binding d={path} diagramId={data.diagramId} edgeId={data.bindingId} route={data.route} source={{ x: sourceX, y: sourceY }} target={{ x: targetX, y: targetY }} />}
    {selected && data && <RouteHandles diagramId={data.diagramId} edgeId={data.bindingId} route={data.route} source={{ x: sourceX, y: sourceY }} target={{ x: targetX, y: targetY }} />}
    </>
  );
}

export const InterfaceEdge = memo(InterfaceEdgeImpl);
export const BindingEdge = memo(BindingEdgeImpl);

const MARKER_COLORS = ['indigo', 'blue', 'amber', 'violet', 'teal', 'cyan', 'slate', 'emerald', 'sky', 'orange', 'pink', 'yellow', 'red'];

/** SVG marker definitions (arrow/circle per accent), referenced by edges via url(#…). */
export function EdgeMarkerDefs() {
  const all: Array<[string, string]> = [...MARKER_COLORS.map((c) => [c, `var(--c-${c})`] as [string, string]), ['danger', 'var(--danger)'], ['accent', 'var(--accent)'], ['faint', 'var(--faint)']];
  return (
    <svg style={{ position: 'absolute', width: 0, height: 0 }} aria-hidden>
      <defs>
        {all.map(([name, color]) => (
          <g key={name}>
            <marker id={`hae-arrow-${name}`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
              <path d="M0,0.5 L10,5 L0,9.5 z" style={{ fill: color }} />
            </marker>
            <marker id={`hae-circle-${name}`} viewBox="0 0 10 10" refX="5" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto">
              <circle cx="5" cy="5" r="3.6" style={{ fill: 'var(--canvas)', stroke: color, strokeWidth: 1.6 }} />
            </marker>
          </g>
        ))}
      </defs>
    </svg>
  );
}
