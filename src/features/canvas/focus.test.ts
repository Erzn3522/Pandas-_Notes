import { describe, expect, it } from 'vitest';
import { buildOrchardRobotExample } from '@/templates/ros2/exampleOrchardRobot';
import { EMPTY_SELECTION } from '@/state/store';
import { bindingEdgeId, buildFlow, computeFocus, indexIssues } from './flowModel';

const p = buildOrchardRobotExample();
const root = p.rootDiagramId;
const byName = (n: string) => Object.values(p.nodes).find((x) => x.name === n)!;

describe('connection focus highlighting', () => {
  it('is off when nothing is selected', () => {
    expect(computeFocus(p, root, EMPTY_SELECTION)).toBeNull();
  });

  it('keeps a selected component, its direct neighbours and their connections', () => {
    const ss = byName('Independent Safety System');
    const f = computeFocus(p, root, { ...EMPTY_SELECTION, nodeIds: [ss.id] })!;
    const names = [...f.nodes].map((id) => p.nodes[id]?.name).sort();
    expect(names).toEqual(['Hardware Interface', 'Independent Safety System', 'Motion Control'].sort());
    expect([...f.edges].every((id) => p.connections[id].sourceNodeId === ss.id || p.connections[id].targetNodeId === ss.id)).toBe(true);
    const flow = buildFlow(p, root, { ...EMPTY_SELECTION, nodeIds: [ss.id] }, null, indexIssues(p, []), { edgeLabels: 'auto' });
    expect(flow.nodes.find((n) => n.id === byName('Sensor Processing').id)?.className).toBe('dimmed');
    expect(flow.nodes.find((n) => n.id === ss.id)?.className).toBeUndefined();
    expect(flow.edges.filter((e) => !e.data?.dimmed)).toHaveLength(f.edges.size);
  });

  it('a selected connection highlights only itself and its two endpoints', () => {
    const c = Object.values(p.connections).find((x) => x.diagramId === root)!;
    const f = computeFocus(p, root, { ...EMPTY_SELECTION, edgeIds: [c.id] })!;
    expect([...f.edges]).toEqual([c.id]);
    expect([...f.nodes].sort()).toEqual([c.sourceNodeId, c.targetNodeId].sort());
  });

  it('includes boundary blocks and bindings inside a subsystem', () => {
    const sf = byName('Sensor Fusion & Localization');
    const ekf = byName('Local EKF');
    const f = computeFocus(p, sf.childDiagramId!, { ...EMPTY_SELECTION, nodeIds: [ekf.id] })!;
    expect([...f.nodes].some((id) => id.startsWith('boundary:'))).toBe(true);
    expect([...f.edges].some((id) => id.startsWith('bind:'))).toBe(true);
    const b = Object.values(p.boundaryBindings).find((x) => x.diagramId === sf.childDiagramId)!;
    expect(computeFocus(p, sf.childDiagramId!, { ...EMPTY_SELECTION, bindingIds: [b.id] })!.edges).toEqual(new Set([bindingEdgeId(b.id)]));
  });
});
