import { describe, expect, it } from 'vitest';
import { freeze, produce } from 'immer';
import { buildOrchardRobotExample } from '@/tests/orchardRobotFixture';
import type { ArchitectureProject, Id } from '@/domain/models/types';
import { applyElkResult, elkLayoutDiagram, type ElkOptions } from './elkLayout';
import { countCrossings, diagramPolylines } from '@/domain/graph/crossings';
import { portAnchor, portSide, routePolyline } from '@/domain/graph/geometry';
import { setEdgeRoute } from '@/domain/operations/operations';
import { checkInvariants } from '@/domain/graph/invariants';

const base = freeze(buildOrchardRobotExample(), true);
const root = base.rootDiagramId;

async function layout(p: ArchitectureProject, diagramId: Id, o: ElkOptions, keepRoutes = true) {
  const res = await elkLayoutDiagram(p, diagramId, o);
  return produce(p, (d) => {
    applyElkResult(d as ArchitectureProject, diagramId, res);
    if (!keepRoutes) for (const id of Object.keys(d.diagrams[diagramId].edgeRoutes)) setEdgeRoute(d as ArchitectureProject, diagramId, id, null);
  });
}

describe('auto layout with ELK routes', () => {
  it('reduces crossings at the root level (positions only → A → A+B → A+B+C)', async () => {
    const positionsOnly = await layout(base, root, {}, false);
    const a = await layout(base, root, {});
    const ab = await layout(base, root, { portPlacement: 'free' });
    const abc = await layout(base, root, { portPlacement: 'free', bundle: true });
    const n = {
      before: countCrossings(diagramPolylines(base, root)),
      positionsOnly: countCrossings(diagramPolylines(positionsOnly, root)),
      A: countCrossings(diagramPolylines(a, root)),
      AB: countCrossings(diagramPolylines(ab, root)),
      ABC: countCrossings(diagramPolylines(abc, root, { bundle: true })),
      linesABC: diagramPolylines(abc, root, { bundle: true }).length,
      lines: diagramPolylines(a, root).length,
    };
    console.log('root crossings', JSON.stringify(n));
    expect(n.AB).toBeLessThan(n.positionsOnly);
    expect(n.ABC).toBeLessThanOrEqual(n.AB);
    expect(checkInvariants(abc)).toEqual([]);
  }, 60_000);

  it("'standard' placement puts every input left and output right, and reorders to cut crossings", async () => {
    const keep = await layout(base, root, { portPlacement: 'keep' });
    const std = await layout(base, root, { portPlacement: 'standard' });
    for (const port of Object.values(std.ports)) {
      if (std.nodes[port.nodeId]?.diagramId !== root) continue;
      expect(portSide(std, port)).toBe(port.direction === 'in' ? 'left' : 'right');
    }
    const nKeep = countCrossings(diagramPolylines(keep, root));
    const nStd = countCrossings(diagramPolylines(std, root));
    const nStdBundle = countCrossings(diagramPolylines(await layout(base, root, { portPlacement: 'standard', bundle: true }), root, { bundle: true }));
    console.log('standard placement crossings', JSON.stringify({ keep: nKeep, standard: nStd, standardBundled: nStdBundle }));
    expect(nStd).toBeLessThanOrEqual(nKeep);
    // Also restores the standard sides after a 'free' run flipped some ports.
    const restored = await layout(await layout(base, root, { portPlacement: 'free' }), root, { portPlacement: 'standard' });
    for (const port of Object.values(restored.ports)) if (restored.nodes[port.nodeId]?.diagramId === root) expect(portSide(restored, port)).toBe(port.direction === 'in' ? 'left' : 'right');
  }, 60_000);

  it('keeps a stable left-to-right flow across repeated runs and in bundle mode', async () => {
    const x = (p: ArchitectureProject, name: string) => p.diagrams[root].layout[Object.values(p.nodes).find((n) => n.name === name)!.id].x;
    let p = base;
    for (const o of [{ portPlacement: 'free' }, { portPlacement: 'free', bundle: true }, { portPlacement: 'free', bundle: true }] as ElkOptions[]) {
      p = await layout(p, root, o);
      expect(x(p, 'Hardware Interface')).toBeLessThan(x(p, 'Sensor Processing'));
      expect(x(p, 'Sensor Processing')).toBeLessThan(x(p, 'Sensor Fusion & Localization'));
      expect(x(p, 'Mission & Navigation')).toBeLessThan(x(p, 'Motion Control'));
    }
  }, 60_000);

  it('produces orthogonal routes that start and end at the real ports', async () => {
    const p = await layout(base, root, { portPlacement: 'free' });
    const dia = p.diagrams[root];
    for (const c of Object.values(p.connections).filter((x) => x.diagramId === root)) {
      const route = dia.edgeRoutes[c.id];
      expect(route?.style).toBe('orthogonal');
      const a = portAnchor(p, root, c.sourcePortId)!;
      const b = portAnchor(p, root, c.targetPortId)!;
      const poly = routePolyline(a, b, route);
      for (let i = 1; i < poly.length; i++) expect(poly[i].x === poly[i - 1].x || poly[i].y === poly[i - 1].y).toBe(true);
      expect(poly[0]).toMatchObject({ x: a.x, y: a.y });
      expect(poly[poly.length - 1]).toMatchObject({ x: b.x, y: b.y });
    }
  }, 60_000);

  it('works inside subsystems (boundary blocks and bindings get routes too)', async () => {
    const sf = Object.values(base.nodes).find((n) => n.name === 'Sensor Fusion & Localization')!;
    const p = await layout(base, sf.childDiagramId!, { portPlacement: 'free' });
    const bindings = Object.values(p.boundaryBindings).filter((b) => b.diagramId === sf.childDiagramId);
    for (const b of bindings) expect(p.diagrams[sf.childDiagramId!].edgeRoutes[b.id]?.style).toBe('orthogonal');
    expect(checkInvariants(p)).toEqual([]);
  }, 60_000);
});
