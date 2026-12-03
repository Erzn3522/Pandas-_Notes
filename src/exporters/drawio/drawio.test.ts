// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { buildOrchardRobotExample } from '@/tests/orchardRobotFixture';
import { exportDrawio, cellId } from './drawio';
import { effectiveLayout } from '@/domain/graph/geometry';
import { getNodesInDiagram } from '@/domain/hierarchy/hierarchy';
import { isNodeActiveInProfile } from '@/domain/profiles/profiles';
import type { ArchitectureProject } from '@/domain/models/types';

const ex: ArchitectureProject = buildOrchardRobotExample();
const parse = (xml: string) => {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
  return doc;
};
/** Cells by id, whether bare <mxCell> or wrapped in <object>/<UserObject>. */
function cellsOf(page: Element) {
  const byId = new Map<string, { el: Element; cell: Element }>();
  for (const el of Array.from(page.querySelectorAll('mxCell, object, UserObject'))) {
    if (el.tagName === 'mxCell' && el.parentElement && ['object', 'UserObject'].includes(el.parentElement.tagName)) continue;
    const id = el.getAttribute('id')!;
    const cell = el.tagName === 'mxCell' ? el : el.querySelector('mxCell')!;
    byId.set(id, { el, cell });
  }
  return byId;
}
const byName = (n: string) => Object.values(ex.nodes).find((x) => x.name === n)!;

describe('draw.io export', () => {
  const { xml, pages } = exportDrawio(ex, { kind: 'project' });
  const doc = parse(xml);
  const pageEls = Array.from(doc.querySelectorAll('mxfile > diagram'));

  it('has draw.io structure: mxfile → diagram → mxGraphModel → root with cells 0 and 1', () => {
    expect(doc.documentElement.tagName).toBe('mxfile');
    for (const pg of pageEls) {
      const root = pg.querySelector(':scope > mxGraphModel > root')!;
      expect(root).toBeTruthy();
      const first = root.children;
      expect(first[0].getAttribute('id')).toBe('0');
      expect(first[1].getAttribute('id')).toBe('1');
      expect(first[1].getAttribute('parent')).toBe('0');
    }
  });

  it('exports one page per non-empty hierarchy level', () => {
    const nonEmpty = Object.keys(ex.diagrams).filter((d) => getNodesInDiagram(ex, d).length > 0);
    expect(pageEls).toHaveLength(nonEmpty.length);
    expect(pages.map((p) => p.diagramId).sort()).toEqual(nonEmpty.sort());
  });

  it('matches the model on every page: components, ports, connections, bindings, geometry', () => {
    for (const pg of pageEls) {
      const d = pg.getAttribute('id')!;
      const cells = cellsOf(pg);
      for (const n of getNodesInDiagram(ex, d)) {
        const c = cells.get(cellId.node(n.id));
        expect(c, n.name).toBeTruthy();
        const g = c!.cell.querySelector('mxGeometry')!;
        const l = effectiveLayout(ex, d, n.id)!;
        expect([+g.getAttribute('x')!, +g.getAttribute('y')!, +g.getAttribute('width')!, +g.getAttribute('height')!]).toEqual([l.x, l.y, l.width, l.height]);
        for (const port of Object.values(ex.ports).filter((x) => x.nodeId === n.id)) {
          const pc = cells.get(cellId.port(port.id));
          expect(pc, `${n.name}.${port.name}`).toBeTruthy();
          expect(pc!.cell.getAttribute('parent')).toBe(cellId.node(n.id));
        }
      }
      const conns = Object.values(ex.connections).filter((c) => c.diagramId === d);
      for (const c of conns) {
        const e = cells.get(cellId.edge(c.id))!.cell;
        expect(e.getAttribute('edge')).toBe('1');
        expect(cells.has(e.getAttribute('source')!)).toBe(true);
        expect(cells.has(e.getAttribute('target')!)).toBe(true);
        expect(e.getAttribute('source')).toBe(cellId.port(c.sourcePortId));
      }
      const binds = Object.values(ex.boundaryBindings).filter((b) => b.diagramId === d);
      for (const b of binds) {
        const e = cells.get(cellId.binding(b.id))!.cell;
        expect(cells.has(e.getAttribute('source')!) && cells.has(e.getAttribute('target')!)).toBe(true);
      }
      expect(pages.find((p) => p.diagramId === d)!.connections).toBe(conns.length);
    }
  });

  it('links decomposed components to their internal page and inner pages back up', () => {
    const sf = byName('Sensor Fusion & Localization');
    const rootPage = pageEls.find((p) => p.getAttribute('id') === ex.rootDiagramId)!;
    const obj = cellsOf(rootPage).get(cellId.node(sf.id))!.el;
    expect(obj.getAttribute('link')).toBe(`data:page/id,${sf.childDiagramId}`);
    expect(pageEls.some((p) => p.getAttribute('id') === sf.childDiagramId)).toBe(true);
    const inner = pageEls.find((p) => p.getAttribute('id') === sf.childDiagramId)!;
    expect(inner.querySelector('UserObject')!.getAttribute('link')).toBe(`data:page/id,${ex.rootDiagramId}`);
    expect(obj.getAttribute('technicalName')).toBe('localization');
  });

  it('carries route style and bend points', () => {
    const c = Object.values(ex.connections).find((x) => x.diagramId === ex.rootDiagramId)!;
    const routed = produce(ex, (d) => {
      d.diagrams[ex.rootDiagramId].edgeRoutes[c.id] = { style: 'orthogonal', points: [{ x: 100, y: 200 }, { x: 300, y: 200 }] };
    });
    const pg = parse(exportDrawio(routed, { kind: 'root' }).xml).querySelector('diagram')!;
    const e = cellsOf(pg).get(cellId.edge(c.id))!.cell;
    expect(e.getAttribute('style')).toContain('edgeStyle=orthogonalEdgeStyle');
    expect(e.getAttribute('style')).not.toContain('curved=1');
    expect(Array.from(e.querySelectorAll('Array[as="points"] mxPoint')).map((pt) => [pt.getAttribute('x'), pt.getAttribute('y')])).toEqual([
      ['100', '200'],
      ['300', '200'],
    ]);
  });

  it('escapes special characters and is deterministic', () => {
    const tricky = produce(ex, (d) => {
      const n = Object.values(d.nodes)[0];
      n.name = 'A & B <"test">';
    });
    const out = exportDrawio(tricky, { kind: 'project' }).xml;
    parse(out);
    expect(out).toContain('A &amp;amp; B');
    expect(exportDrawio(buildOrchardRobotExample(), { kind: 'project' }).xml).toBe(xml);
  });

  it('filters by profile or puts profile-specific components on layers', () => {
    const sim = Object.values(ex.profiles).find((p) => p.name === 'Simulation')!;
    const hw = byName('Hardware Interface');
    const filtered = parse(exportDrawio(ex, { kind: 'subsystem', nodeId: hw.id }, { profileMode: 'filter', profileId: sim.id }).xml);
    const cells = cellsOf(filtered.querySelector('diagram')!);
    for (const n of getNodesInDiagram(ex, hw.childDiagramId!)) expect(cells.has(cellId.node(n.id))).toBe(isNodeActiveInProfile(ex, n.id, sim.id));
    const layered = parse(exportDrawio(ex, { kind: 'subsystem', nodeId: hw.id }, { profileMode: 'layers' }).xml);
    const root = layered.querySelector('root')!;
    const layers = Array.from(root.children).filter((c) => c.getAttribute('parent') === '0');
    expect(layers.map((l) => l.getAttribute('value')).sort()).toEqual(['Offline replay', 'Real hardware', 'Shared', 'Simulation'].sort());
    const gz = byName('Gazebo Sensor Simulation + ros_gz_bridge');
    expect(cellsOf(layered.querySelector('diagram')!).get(cellId.node(gz.id))!.cell.getAttribute('parent')).toBe(`layer:${sim.id}`);
  });
});
