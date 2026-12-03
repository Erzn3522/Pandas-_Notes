import { describe, expect, it } from 'vitest';
import { apply, emptyProject } from '@/tests/fixtures';
import { addNode, addPort, connectPorts, deleteConnections, deletePort, setEdgeRoute, setPortSide } from './operations/operations';
import { portAnchor, portSide, routePath } from './graph/geometry';
import { requiredNodeHeight } from './graph/layout';
import { loadProject } from './schemas/migrations';
import { exportProjectJson } from '@/exporters/json/json';
import { diagramToSvg } from '@/exporters/svg/svg';

function pair() {
  return apply(emptyProject(), (d) => {
    const root = d.rootDiagramId;
    const a = addNode(d, { diagramId: root, type: 'software', name: 'A', position: { x: 400, y: 0 } });
    const b = addNode(d, { diagramId: root, type: 'software', name: 'B', position: { x: 0, y: 0 } });
    const out = addPort(d, a, { name: 'o', direction: 'out' });
    const inp = addPort(d, b, { name: 'i', direction: 'in' });
    const c = connectPorts(d, { diagramId: root, sourcePortId: out, targetPortId: inp });
    return { root, a, b, out, inp, c };
  });
}

describe('port sides and edge routes', () => {
  it('flips a port to the other edge and moves its anchor', () => {
    const { project: p, result: r } = pair();
    expect(portAnchor(p, r.root, r.out)!.side).toBe('right');
    const p2 = apply(p, (d) => setPortSide(d, r.out, 'left')).project;
    expect(portSide(p2, p2.ports[r.out])).toBe('left');
    expect(portAnchor(p2, r.root, r.out)).toMatchObject({ x: 400, side: 'left' });
    // Setting the default side removes the override.
    const p3 = apply(p2, (d) => setPortSide(d, r.out, 'right')).project;
    expect(p3.diagrams[r.root].portSides[r.out]).toBeUndefined();
    expect(requiredNodeHeight(p2, r.a)).toBeGreaterThan(0);
  });

  it('stores routes with waypoints and cleans them up with the connection', () => {
    const { project: p, result: r } = pair();
    const p2 = apply(p, (d) => setEdgeRoute(d, r.root, r.c, { style: 'orthogonal', points: [{ x: 300.4, y: 120 }] })).project;
    expect(p2.diagrams[r.root].edgeRoutes[r.c]).toEqual({ style: 'orthogonal', points: [{ x: 300, y: 120 }] });
    expect(apply(p2, (d) => deleteConnections(d, [r.c])).project.diagrams[r.root].edgeRoutes[r.c]).toBeUndefined();
    const afterPort = apply(apply(p2, (d) => setPortSide(d, r.out, 'left')).project, (d) => deletePort(d, r.out)).project;
    expect(afterPort.diagrams[r.root].edgeRoutes[r.c]).toBeUndefined();
    expect(afterPort.diagrams[r.root].portSides[r.out]).toBeUndefined();
  });

  it('orthogonal routes only have horizontal/vertical segments', () => {
    const { d } = routePath({ x: 0, y: 0, side: 'right' }, { x: 200, y: 100, side: 'left' }, { style: 'orthogonal', points: [{ x: 100, y: 50 }] });
    const coords = [...d.matchAll(/L (-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    for (let i = 1; i < coords.length; i++) {
      const [x0, y0] = coords[i - 1];
      const [x1, y1] = coords[i];
      expect(Math.abs(x1 - x0) < 9 || Math.abs(y1 - y0) < 9).toBe(true);
    }
  });

  it('round-trips through JSON, loads older files without the new fields, and reaches SVG export', () => {
    const { project: p, result: r } = pair();
    const p2 = apply(p, (d) => setEdgeRoute(d, r.root, r.c, { style: 'straight', points: [{ x: 200, y: 200 }] })).project;
    expect(exportProjectJson(loadProject(exportProjectJson(p2)).project)).toBe(exportProjectJson(p2));
    const old = JSON.parse(exportProjectJson(p));
    delete old.diagrams[r.root].portSides;
    delete old.diagrams[r.root].edgeRoutes;
    expect(loadProject(old).project.diagrams[r.root].edgeRoutes).toEqual({});
    expect(diagramToSvg(p2, r.root)).toMatch(/L 2\d\d(\.\d)? 2\d\d/);
  });
});

import { bendInsertionIndex, pointOnDrawnSegment } from './graph/geometry';
describe('bend point insertion', () => {
  const chain = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 200, y: 100 }];
  it('picks the segment nearest to the grab point', () => {
    expect(bendInsertionIndex(chain, { x: 50, y: 2 }, 'straight')).toBe(0);
    expect(bendInsertionIndex(chain, { x: 98, y: 60 }, 'straight')).toBe(1);
    expect(bendInsertionIndex(chain, { x: 160, y: 99 }, 'straight')).toBe(2);
  });
  it('measures orthogonal routes along their drawn L-shape', () => {
    // Diagonal chain segment (0,0)->(100,100) is drawn as (0,0)->(100,0)->(100,100).
    const diag = [{ x: 0, y: 0 }, { x: 100, y: 100 }, { x: 300, y: 100 }];
    expect(bendInsertionIndex(diag, { x: 100, y: 50 }, 'orthogonal')).toBe(0);
    expect(pointOnDrawnSegment(diag[0], diag[1], 'orthogonal', 0.25)).toEqual({ x: 50, y: 0 });
    expect(pointOnDrawnSegment(diag[0], diag[1], 'orthogonal', 0.75)).toEqual({ x: 100, y: 50 });
  });
});

import { reorderPorts } from './operations/operations';
import { portRowIndex as rowOf } from './graph/geometry';
describe('port reordering', () => {
  function threeOutputs() {
    return apply(emptyProject(), (d) => {
      const n = addNode(d, { diagramId: d.rootDiagramId, type: 'software', name: 'N', position: { x: 0, y: 0 } });
      const a = addPort(d, n, { name: 'a', direction: 'out' });
      const b = addPort(d, n, { name: 'b', direction: 'out' });
      const c = addPort(d, n, { name: 'c', direction: 'out' });
      const i = addPort(d, n, { name: 'i', direction: 'in' });
      return { n, a, b, c, i };
    });
  }
  it('applies the given order and the node rows follow', () => {
    const { project: p, result: r } = threeOutputs();
    const p2 = apply(p, (d) => reorderPorts(d, r.n, [r.c, r.a, r.b])).project;
    expect([r.a, r.b, r.c].map((id) => rowOf(p2, p2.ports[id]))).toEqual([1, 2, 0]);
    // Other side keeps its own row numbering.
    expect(rowOf(p2, p2.ports[r.i])).toBe(0);
  });
  it('ignores unknown ids and ports of other nodes, keeping unlisted ports after', () => {
    const { project: p, result: r } = threeOutputs();
    const { project: p2, result: other } = apply(p, (d) => {
      const m = addNode(d, { diagramId: d.rootDiagramId, type: 'software', name: 'M', position: { x: 0, y: 0 } });
      return addPort(d, m, { name: 'x', direction: 'out' });
    });
    const p3 = apply(p2, (d) => reorderPorts(d, r.n, ['nope', other, r.b])).project;
    expect(p3.ports[other].order).toBe(p2.ports[other].order);
    expect([r.b, r.a, r.c].map((id) => rowOf(p3, p3.ports[id]))).toEqual([0, 1, 2]);
  });
});
