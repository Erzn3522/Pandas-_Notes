import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { apply, emptyProject } from '@/tests/fixtures';
import {
  addNode,
  addPort,
  bindBoundaryPort,
  connectPorts,
  createInterface,
  deleteNodes,
  deletePort,
  DomainError,
  duplicateNodes,
  ensureChildDiagram,
  extractFragment,
  insertFragment,
  mergeInterfaces,
  moveNodeToDiagram,
  renameInterface,
} from './operations/operations';
import {
  buildTree,
  canMoveNodeToDiagram,
  findHierarchyCycles,
  formatDiagramPath,
  getDescendantDiagramIds,
  getDiagramDepth,
  getDiagramPath,
} from './hierarchy/hierarchy';
import { externalPeersOfPort, getInterfaceUsage, resolveDown, resolveUp, unresolvedBoundaryPorts } from './interfaces/resolution';
import { checkInvariants } from './graph/invariants';
import { validateProject } from './validation/validation';
import type { ArchitectureProject, Id } from './models/types';
import { buildOrchardRobotExample } from '@/templates/ros2/exampleOrchardRobot';

/** Build: root[SensorFusion → Navigation], SensorFusion internals [ekf], Navigation internals [controller]. */
function twoLevel() {
  return apply(emptyProject(), (d) => {
    const root = d.rootDiagramId;
    const sf = addNode(d, { diagramId: root, type: 'subsystem', name: 'Sensor Fusion', position: { x: 0, y: 0 } });
    const nav = addNode(d, { diagramId: root, type: 'subsystem', name: 'Navigation', position: { x: 400, y: 0 } });
    const sfOut = addPort(d, sf, { name: 'odometry_local', direction: 'out' });
    const navIn = addPort(d, nav, { name: 'odom', direction: 'in' });
    const topConn = connectPorts(d, { diagramId: root, sourcePortId: sfOut, targetPortId: navIn, defaultKind: 'topic' });
    const sfDia = ensureChildDiagram(d, sf);
    const navDia = ensureChildDiagram(d, nav);
    const ekf = addNode(d, { diagramId: sfDia, type: 'ros2.node', name: 'local_sensor_fusion', position: { x: 0, y: 0 } });
    const ekfOut = addPort(d, ekf, { name: 'filtered_odometry', direction: 'out' });
    const ctrl = addNode(d, { diagramId: navDia, type: 'ros2.node', name: 'controller_server', position: { x: 0, y: 0 } });
    const ctrlIn = addPort(d, ctrl, { name: 'odom', direction: 'in' });
    const b1 = bindBoundaryPort(d, { diagramId: sfDia, boundaryPortId: sfOut, innerPortId: ekfOut });
    const b2 = bindBoundaryPort(d, { diagramId: navDia, boundaryPortId: navIn, innerPortId: ctrlIn });
    return { root, sf, nav, sfOut, navIn, topConn, sfDia, navDia, ekf, ekfOut, ctrl, ctrlIn, b1, b2 };
  });
}

describe('nodes and hierarchy', () => {
  it('creates nodes with layout and default fields', () => {
    const { project: p, result: id } = apply(emptyProject(), (d) => addNode(d, { diagramId: d.rootDiagramId, type: 'subsystem', name: 'A', position: { x: 5, y: 6 } }));
    expect(p.nodes[id].name).toBe('A');
    expect(p.nodes[id].diagramId).toBe(p.rootDiagramId);
    expect(p.diagrams[p.rootDiagramId].layout[id]).toMatchObject({ x: 5, y: 6 });
    expect(checkInvariants(p)).toEqual([]);
  });

  it('creates internal diagrams on demand and supports arbitrary depth', () => {
    let p = emptyProject();
    let diagram = p.rootDiagramId;
    const names: string[] = [];
    for (let level = 0; level < 7; level++) {
      const r = apply(p, (d) => {
        const n = addNode(d, { diagramId: diagram, type: 'subsystem', name: `L${level}`, position: { x: 0, y: 0 } });
        return { n, child: ensureChildDiagram(d, n) };
      }, `l${level}`);
      p = r.project;
      diagram = r.result.child;
      names.push(`L${level}`);
    }
    expect(getDiagramDepth(p, diagram)).toBe(7);
    expect(getDiagramPath(p, diagram).map((e) => e.node?.name ?? 'root')).toEqual(['root', ...names]);
    expect(formatDiagramPath(p, diagram, 'Robot')).toBe(['Robot', ...names].join(' / '));
    expect(getDescendantDiagramIds(p, p.rootDiagramId)).toHaveLength(8);
    expect(buildTree(p)[0].children[0].node.name).toBe('L1');
    expect(checkInvariants(p)).toEqual([]);
  });

  it('ensureChildDiagram is idempotent and rejected for note/decision types', () => {
    const { project: p, result } = apply(emptyProject(), (d) => {
      const a = addNode(d, { diagramId: d.rootDiagramId, type: 'software', position: { x: 0, y: 0 } });
      return { a, d1: ensureChildDiagram(d, a), d2: ensureChildDiagram(d, a) };
    });
    expect(result.d1).toBe(result.d2);
    expect(p.diagrams[result.d1].ownerNodeId).toBe(result.a);
    expect(() =>
      apply(p, (d) => {
        const n = addNode(d, { diagramId: d.rootDiagramId, type: 'note', position: { x: 0, y: 0 } });
        ensureChildDiagram(d, n);
      }),
    ).toThrow(DomainError);
  });

  it('prevents cyclic hierarchy when moving a node into its own subtree', () => {
    const { project: p, result } = apply(emptyProject(), (d) => {
      const a = addNode(d, { diagramId: d.rootDiagramId, type: 'subsystem', name: 'A', position: { x: 0, y: 0 } });
      const aDia = ensureChildDiagram(d, a);
      const b = addNode(d, { diagramId: aDia, type: 'subsystem', name: 'B', position: { x: 0, y: 0 } });
      const bDia = ensureChildDiagram(d, b);
      return { a, aDia, b, bDia };
    });
    expect(canMoveNodeToDiagram(p, result.a, result.bDia)).toBe(false);
    expect(canMoveNodeToDiagram(p, result.a, result.aDia)).toBe(false);
    expect(() => apply(p, (d) => moveNodeToDiagram(d, result.a, result.bDia, { x: 0, y: 0 }))).toThrow(/cyclic/);
    // Moving B up to the root is fine.
    const moved = apply(p, (d) => moveNodeToDiagram(d, result.b, d.rootDiagramId, { x: 10, y: 10 })).project;
    expect(moved.nodes[result.b].diagramId).toBe(moved.rootDiagramId);
    expect(checkInvariants(moved)).toEqual([]);
  });

  it('detects cycles in corrupted data without hanging', () => {
    const { project: p, result } = apply(emptyProject(), (d) => {
      const a = addNode(d, { diagramId: d.rootDiagramId, type: 'subsystem', name: 'A', position: { x: 0, y: 0 } });
      const aDia = ensureChildDiagram(d, a);
      return { a, aDia };
    });
    const corrupted = produce(p, (d) => {
      d.nodes[result.a].diagramId = result.aDia; // A placed inside itself
    });
    expect(findHierarchyCycles(corrupted)).toContain(result.aDia);
    expect(checkInvariants(corrupted).some((i) => i.code === 'hierarchy.cycle' && i.fatal)).toBe(true);
    expect(getDiagramPath(corrupted, result.aDia).length).toBeGreaterThan(0);
  });

  it('deletes a subtree without leaving broken references', () => {
    const { project: p, result: r } = twoLevel();
    const after = apply(p, (d) => deleteNodes(d, [r.sf])).project;
    expect(after.nodes[r.sf]).toBeUndefined();
    expect(after.nodes[r.ekf]).toBeUndefined();
    expect(after.diagrams[r.sfDia]).toBeUndefined();
    expect(after.ports[r.sfOut]).toBeUndefined();
    expect(after.ports[r.ekfOut]).toBeUndefined();
    expect(after.connections[r.topConn]).toBeUndefined();
    expect(after.boundaryBindings[r.b1]).toBeUndefined();
    expect(after.diagrams[after.rootDiagramId].layout[r.sf]).toBeUndefined();
    expect(checkInvariants(after)).toEqual([]);
    // Navigation side is intact.
    expect(after.boundaryBindings[r.b2]).toBeDefined();
  });

  it('deleting a port removes its connections and bindings', () => {
    const { project: p, result: r } = twoLevel();
    const after = apply(p, (d) => deletePort(d, r.sfOut)).project;
    expect(after.connections[r.topConn]).toBeUndefined();
    expect(after.boundaryBindings[r.b1]).toBeUndefined();
    expect(checkInvariants(after)).toEqual([]);
  });
});

describe('ports, connections and interfaces', () => {
  it('connecting ports creates one canonical interface shared by both ports', () => {
    const { project: p, result: r } = twoLevel();
    const c = p.connections[r.topConn];
    expect(c.interfaceId).toBeTruthy();
    expect(p.ports[r.sfOut].interfaceId).toBe(c.interfaceId);
    expect(p.ports[r.navIn].interfaceId).toBe(c.interfaceId);
    expect(p.interfaces[c.interfaceId!].kind).toBe('topic');
    expect(Object.keys(p.interfaces)).toHaveLength(1);
  });

  it('normalises direction (input → output becomes output → input)', () => {
    const { project: p, result } = apply(emptyProject(), (d) => {
      const a = addNode(d, { diagramId: d.rootDiagramId, type: 'software', position: { x: 0, y: 0 } });
      const b = addNode(d, { diagramId: d.rootDiagramId, type: 'software', position: { x: 0, y: 0 } });
      const out = addPort(d, a, { name: 'x', direction: 'out' });
      const inp = addPort(d, b, { name: 'x', direction: 'in' });
      return { out, inp, c: connectPorts(d, { diagramId: d.rootDiagramId, sourcePortId: inp, targetPortId: out }) };
    });
    expect(p.connections[result.c].sourcePortId).toBe(result.out);
  });

  it('rejects connections across diagrams and to the same node', () => {
    const { project: p, result: r } = twoLevel();
    expect(() => apply(p, (d) => connectPorts(d, { diagramId: r.root, sourcePortId: r.ekfOut, targetPortId: r.navIn }))).toThrow(/same diagram/);
    const { project: p2, result: r2 } = apply(p, (d) => {
      const x = addPort(d, r.sf, { name: 'y', direction: 'in' });
      return x;
    });
    expect(() => apply(p2, (d) => connectPorts(d, { diagramId: r.root, sourcePortId: r.sfOut, targetPortId: r2 }))).toThrow(/same component/);
  });

  it('supports fan-out from one output to multiple inputs', () => {
    const { project: p, result: r } = twoLevel();
    const { project: p2 } = apply(p, (d) => {
      const mon = addNode(d, { diagramId: r.root, type: 'subsystem', name: 'Monitoring', position: { x: 0, y: 300 } });
      const monIn = addPort(d, mon, { name: 'odom', direction: 'in' });
      connectPorts(d, { diagramId: r.root, sourcePortId: r.sfOut, targetPortId: monIn });
    });
    const usage = getInterfaceUsage(p2, p2.ports[r.sfOut].interfaceId!)!;
    expect(usage.connections).toHaveLength(2);
    expect(usage.consumers.map((x) => p2.nodes[x.nodeId].name).sort()).toEqual(['controller_server', 'Monitoring'].sort());
  });

  it('flags (does not discard) connections between different interfaces', () => {
    const { project: p } = apply(emptyProject(), (d) => {
      const i1 = createInterface(d, { name: '/a', kind: 'topic', dataType: 'std_msgs/msg/String' });
      const i2 = createInterface(d, { name: '/b', kind: 'topic', dataType: 'std_msgs/msg/String' });
      const a = addNode(d, { diagramId: d.rootDiagramId, type: 'ros2.node', name: 'a', position: { x: 0, y: 0 } });
      const b = addNode(d, { diagramId: d.rootDiagramId, type: 'ros2.node', name: 'b', position: { x: 0, y: 0 } });
      const pa = addPort(d, a, { name: 'a', direction: 'out', interfaceId: i1 });
      const pb = addPort(d, b, { name: 'b', direction: 'in', interfaceId: i2 });
      connectPorts(d, { diagramId: d.rootDiagramId, sourcePortId: pa, targetPortId: pb });
    });
    expect(Object.keys(p.connections)).toHaveLength(1);
    expect(validateProject(p).some((i) => i.severity === 'error' && /Incompatible interfaces/.test(i.message))).toBe(true);
  });

  it('prevents duplicate interface definitions and supports merge', () => {
    const { project: p, result } = apply(emptyProject(), (d) => {
      const a = createInterface(d, { name: '/odom', kind: 'topic' });
      const b = createInterface(d, { name: '/odom2', kind: 'topic' });
      return { a, b };
    });
    expect(() => apply(p, (d) => createInterface(d, { name: '/odom', kind: 'topic' }))).toThrow(/already exists/);
    expect(() => apply(p, (d) => renameInterface(d, result.b, '/odom'))).toThrow(/already exists/);
    const merged = apply(p, (d) => mergeInterfaces(d, result.a, result.b)).project;
    expect(merged.interfaces[result.b]).toBeUndefined();
  });
});

describe('cross-hierarchy interfaces', () => {
  it('binds boundary ports and resolves real producer/consumer endpoints', () => {
    const { project: p, result: r } = twoLevel();
    const ifId = p.ports[r.sfOut].interfaceId!;
    // Binding propagated the canonical interface to inner ports.
    expect(p.ports[r.ekfOut].interfaceId).toBe(ifId);
    expect(p.ports[r.ctrlIn].interfaceId).toBe(ifId);
    expect(resolveDown(p, r.sfOut).map((x) => x.id)).toEqual([r.ekfOut]);
    expect(resolveDown(p, r.navIn).map((x) => x.id)).toEqual([r.ctrlIn]);
    expect(resolveUp(p, r.ekfOut).map((x) => x.id)).toEqual([r.sfOut]);
    const usage = getInterfaceUsage(p, ifId)!;
    expect(usage.producers.map((x) => p.nodes[x.nodeId].name)).toEqual(['local_sensor_fusion']);
    expect(usage.consumers.map((x) => p.nodes[x.nodeId].name)).toEqual(['controller_server']);
    expect(usage.boundaryPorts.map((x) => x.id).sort()).toEqual([r.navIn, r.sfOut].sort());
    expect(usage.diagramIds.sort()).toEqual([r.root, r.sfDia, r.navDia].sort());
    // Boundary block of Navigation knows its external source.
    const peers = externalPeersOfPort(p, r.navIn);
    expect(peers[0].peerPort.id).toBe(r.sfOut);
    expect(peers[0].resolved.map((x) => x.id)).toEqual([r.ekfOut]);
  });

  it('renaming the canonical interface updates every representation', () => {
    const { project: p, result: r } = twoLevel();
    const ifId = p.ports[r.sfOut].interfaceId!;
    const renamed = apply(p, (d) => renameInterface(d, ifId, '/odometry/local')).project;
    for (const portId of [r.sfOut, r.navIn, r.ekfOut, r.ctrlIn]) expect(renamed.interfaces[renamed.ports[portId].interfaceId!].name).toBe('/odometry/local');
    expect(renamed.connections[r.topConn].interfaceId).toBe(ifId);
  });

  it('rejects invalid bindings', () => {
    const { project: p, result: r } = twoLevel();
    // Inner port outside the diagram
    expect(() => apply(p, (d) => bindBoundaryPort(d, { diagramId: r.sfDia, boundaryPortId: r.sfOut, innerPortId: r.ctrlIn }))).toThrow(/inside this diagram/);
    // Port of another node used as boundary
    expect(() => apply(p, (d) => bindBoundaryPort(d, { diagramId: r.sfDia, boundaryPortId: r.navIn, innerPortId: r.ekfOut }))).toThrow(/owns this diagram/);
    // Direction mismatch
    const { project: p2, result: inPort } = apply(p, (d) => addPort(d, r.ekf, { name: 'imu', direction: 'in' }));
    expect(() => apply(p2, (d) => bindBoundaryPort(d, { diagramId: r.sfDia, boundaryPortId: r.sfOut, innerPortId: inPort }))).toThrow(/output/);
  });

  it('detects unresolved boundary ports', () => {
    const { project: p, result: r } = twoLevel();
    const { project: p2, result: extra } = apply(p, (d) => addPort(d, r.sf, { name: 'odometry_global', direction: 'out' }));
    expect(unresolvedBoundaryPorts(p2, r.sf).map((x) => x.id)).toEqual([extra]);
    expect(validateProject(p2).some((i) => /Unresolved boundary port/.test(i.message))).toBe(true);
  });

  it('resolves through multiple nested levels', () => {
    const { project: p, result: r } = twoLevel();
    // Put the real producer one level deeper inside local_sensor_fusion.
    const { project: p2, result: deep } = apply(p, (d) => {
      const dia = ensureChildDiagram(d, r.ekf);
      const filt = addNode(d, { diagramId: dia, type: 'algorithm', name: 'EKF Core', position: { x: 0, y: 0 } });
      const out = addPort(d, filt, { name: 'state', direction: 'out' });
      bindBoundaryPort(d, { diagramId: dia, boundaryPortId: r.ekfOut, innerPortId: out });
      return out;
    });
    expect(resolveDown(p2, r.sfOut).map((x) => x.id)).toEqual([deep]);
    expect(resolveUp(p2, deep).map((x) => x.id)).toEqual([r.ekfOut, r.sfOut]);
    const usage = getInterfaceUsage(p2, p2.ports[r.sfOut].interfaceId!)!;
    expect(usage.producers.map((x) => p2.nodes[x.nodeId].name)).toEqual(['EKF Core']);
  });
});

describe('copy / paste / duplicate', () => {
  it('duplicates a subsystem with its internal diagram and remaps ids', () => {
    const { project: p, result: r } = twoLevel();
    const { project: p2, result: copies } = apply(p, (d) => duplicateNodes(d, [r.sf]), 'dup');
    const copy = p2.nodes[copies[0]];
    expect(copy.id).not.toBe(r.sf);
    expect(copy.childDiagramId).not.toBe(r.sfDia);
    expect(p2.diagrams[copy.childDiagramId!].ownerNodeId).toBe(copy.id);
    const innerCopy = Object.values(p2.nodes).filter((n) => n.diagramId === copy.childDiagramId);
    expect(innerCopy.map((n) => n.name)).toEqual(['local_sensor_fusion']);
    expect(Object.values(p2.boundaryBindings).filter((b) => b.diagramId === copy.childDiagramId)).toHaveLength(1);
    expect(checkInvariants(p2)).toEqual([]);
  });

  it('pastes a fragment into another project, recreating interfaces by name', () => {
    const { project: p, result: r } = twoLevel();
    const frag = JSON.parse(JSON.stringify(extractFragment(p, [r.sf, r.nav])));
    const target = emptyProject('Other');
    const { project: t2 } = apply(target, (d) => insertFragment(d, frag, d.rootDiagramId, { x: 0, y: 0 }), 'paste');
    expect(Object.values(t2.connections).filter((c) => c.diagramId === t2.rootDiagramId)).toHaveLength(1);
    expect(Object.keys(t2.interfaces)).toHaveLength(1);
    expect(checkInvariants(t2)).toEqual([]);
  });
});

describe('example project', () => {
  const ex: ArchitectureProject = buildOrchardRobotExample();

  it('is structurally valid and deterministic', () => {
    expect(checkInvariants(ex)).toEqual([]);
    expect(JSON.stringify(buildOrchardRobotExample())).toBe(JSON.stringify(ex));
  });

  it('contains the eight root subsystems and five nested levels', () => {
    const rootNames = Object.values(ex.nodes)
      .filter((n) => n.diagramId === ex.rootDiagramId && n.type === 'subsystem')
      .map((n) => n.name)
      .sort();
    expect(rootNames).toEqual(
      [
        'Hardware Interface',
        'Sensor Processing',
        'Sensor Fusion & Localization',
        'Perception & Mapping',
        'Mission & Navigation',
        'Motion Control',
        'Monitoring & Diagnostics',
        'Independent Safety System',
      ].sort(),
    );
    const depths = Object.keys(ex.diagrams).map((d) => getDiagramDepth(ex, d));
    expect(Math.max(...depths)).toBeGreaterThanOrEqual(4); // root=0 … Measurement Update=4 → 5 levels
  });

  it('resolves /odometry/local from the root connection down to the EKF internals', () => {
    const iface = Object.values(ex.interfaces).find((i) => i.name === '/odometry/local')!;
    const usage = getInterfaceUsage(ex, iface.id)!;
    expect(usage.producers.map((x) => ex.nodes[x.nodeId].name)).toEqual(['Odometry Output']);
    const consumers = usage.consumers.map((x) => ex.nodes[x.nodeId].name);
    expect(consumers).toEqual(expect.arrayContaining(['Nav2 Controller', 'Velocity Smoothing', 'Local Costmap', 'PlotJuggler']));
    const rootConn = usage.connections.filter((c) => c.diagramId === ex.rootDiagramId);
    expect(rootConn.length).toBeGreaterThanOrEqual(4);
  });

  it('has no validation errors (warnings allowed for unfinished design)', () => {
    const errors = validateProject(ex).filter((i) => i.severity === 'error');
    expect(errors).toEqual([]);
  });

  it('every boundary port of a decomposed subsystem is bound', () => {
    const unresolved: Id[] = [];
    for (const n of Object.values(ex.nodes)) unresolved.push(...unresolvedBoundaryPorts(ex, n.id).map((x) => `${n.name}.${x.name}`));
    expect(unresolved).toEqual([]);
  });
});
