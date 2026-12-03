import { describe, expect, it } from 'vitest';
import { freeze, produce } from 'immer';
import { buildOrchardRobotExample } from '@/tests/orchardRobotFixture';
import { projectIndex } from './projectIndex';
import { getNodesInDiagram, getPortsOfNode } from '../hierarchy/hierarchy';
import { portRowIndex, portSide } from './geometry';
import { requiredNodeHeight } from './layout';
import { bindingsOfBoundaryPort, bindingsOfInnerPort, externalPeersOfPort, getInterfaceUsage, isDelegatingPort } from '../interfaces/resolution';
import { buildFlow, computeFocus, indexIssues } from '@/features/canvas/flowModel';
import { EMPTY_SELECTION } from '@/state/store';
import { setPortSide } from '../operations/operations';
import type { ArchitectureProject } from '../models/types';

const ids = (xs: Array<{ id: string }>) => xs.map((x) => x.id);

function snapshot(p: ArchitectureProject) {
  const out: Record<string, unknown> = {};
  for (const d of Object.keys(p.diagrams)) {
    out[`nodes:${d}`] = ids(getNodesInDiagram(p, d));
    const flow = buildFlow(p, d, EMPTY_SELECTION, null, indexIssues(p, []), { edgeLabels: 'auto' });
    out[`flow:${d}`] = JSON.stringify(flow);
    const first = getNodesInDiagram(p, d)[0];
    if (first) out[`focus:${d}`] = JSON.stringify([...(computeFocus(p, d, { ...EMPTY_SELECTION, nodeIds: [first.id] })?.edges ?? [])].sort());
  }
  for (const n of Object.keys(p.nodes)) {
    out[`ports:${n}`] = ids(getPortsOfNode(p, n));
    out[`height:${n}`] = requiredNodeHeight(p, n);
  }
  for (const port of Object.values(p.ports)) {
    out[`side:${port.id}`] = portSide(p, port);
    out[`row:${port.id}`] = portRowIndex(p, port);
    out[`deleg:${port.id}`] = isDelegatingPort(p, port.id);
    out[`bb:${port.id}`] = ids(bindingsOfBoundaryPort(p, port.id));
    out[`bi:${port.id}`] = ids(bindingsOfInnerPort(p, port.id));
    out[`peers:${port.id}`] = externalPeersOfPort(p, port.id).map((x) => [x.connection.id, x.peerPort.id, ids(x.resolved)]);
  }
  for (const i of Object.keys(p.interfaces)) out[`usage:${i}`] = JSON.stringify(getInterfaceUsage(p, i));
  return out;
}

describe('project index', () => {
  it('is only used for frozen, non-draft projects', () => {
    const mutable = buildOrchardRobotExample();
    expect(projectIndex(mutable)).toBeNull();
    const frozen = freeze(buildOrchardRobotExample(), true);
    expect(projectIndex(frozen)).not.toBeNull();
    expect(projectIndex(frozen)).toBe(projectIndex(frozen)); // cached
    produce(frozen, (d) => {
      expect(projectIndex(d as ArchitectureProject)).toBeNull(); // drafts never use the cache
    });
  });

  it('gives exactly the same answers as scanning, for every query', () => {
    const scanned = snapshot(buildOrchardRobotExample());
    const indexed = snapshot(freeze(buildOrchardRobotExample(), true));
    expect(Object.keys(indexed).length).toBeGreaterThan(500);
    expect(indexed).toEqual(scanned);
  });

  it('is rebuilt for every new project version (no stale data)', () => {
    const p1 = freeze(buildOrchardRobotExample(), true);
    const port = Object.values(p1.ports).find((x) => x.direction === 'out')!;
    expect(portSide(p1, port)).toBe('right');
    const p2 = produce(p1, (d) => setPortSide(d as ArchitectureProject, port.id, 'left'));
    expect(portSide(p2, p2.ports[port.id])).toBe('left');
    expect(portSide(p1, port)).toBe('right');
  });
});
