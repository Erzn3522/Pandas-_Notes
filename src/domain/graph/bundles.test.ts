// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { freeze } from 'immer';
import { buildOrchardRobotExample } from '@/tests/orchardRobotFixture';
import { bundleConnections, bundleLabel, parseBundleId } from './bundles';
import { exportDrawio, cellId } from '@/exporters/drawio/drawio';
import { diagramToSvg } from '@/exporters/svg/svg';
import { buildFlow, indexIssues } from '@/features/canvas/flowModel';
import { EMPTY_SELECTION } from '@/state/store';
import { getInterfaceKind } from '../registry/registry';

const p = freeze(buildOrchardRobotExample(), true);
const root = p.rootDiagramId;
const byName = (n: string) => Object.values(p.nodes).find((x) => x.name === n)!;

describe('connection bundles', () => {
  const { bundles, singles } = bundleConnections(p, root);
  const rootConns = Object.values(p.connections).filter((c) => c.diagramId === root);

  it('groups connections by ordered component pair; single connections stay single', () => {
    expect(bundles.reduce((n, b) => n + b.connectionIds.length, 0) + singles.length).toBe(rootConns.length);
    for (const b of bundles) {
      expect(b.connectionIds.length).toBeGreaterThan(1);
      for (const id of b.connectionIds) expect([p.connections[id].sourceNodeId, p.connections[id].targetNodeId]).toEqual([b.sourceNodeId, b.targetNodeId]);
      expect(parseBundleId(b.id)).toEqual({ sourceNodeId: b.sourceNodeId, targetNodeId: b.targetNodeId });
    }
    const hwSp = bundles.find((b) => b.sourceNodeId === byName('Hardware Interface').id && b.targetNodeId === byName('Sensor Processing').id)!;
    expect(bundleLabel(hwSp, (k) => getInterfaceKind(k).label)).toMatch(/^\d+ topics$/);
  });

  it('canvas shows one line per bundle and selecting it selects all members', () => {
    const issues = indexIssues(p, []);
    const flow = buildFlow(p, root, EMPTY_SELECTION, null, issues, { edgeLabels: 'auto', bundle: true });
    const lineEdges = flow.edges.filter((e) => e.type === 'iface');
    expect(lineEdges).toHaveLength(bundles.length + singles.length);
    const b = bundles[0];
    const sel = buildFlow(p, root, { ...EMPTY_SELECTION, edgeIds: b.connectionIds }, null, issues, { edgeLabels: 'auto', bundle: true });
    expect(sel.edges.find((e) => e.id === b.id)?.selected).toBe(true);
  });

  it('draw.io and SVG exports can bundle too', () => {
    const doc = new DOMParser().parseFromString(exportDrawio(p, { kind: 'root' }, { bundleParallel: true }).xml, 'application/xml');
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    const edgeCells = Array.from(doc.querySelectorAll('mxCell[edge="1"]')).filter((c) => !c.getAttribute('id')!.startsWith('legend'));
    expect(edgeCells).toHaveLength(bundles.length + singles.length);
    const b = bundles[0];
    const cell = edgeCells.find((c) => c.getAttribute('id') === cellId.bundle(b.id))!;
    expect(cell.getAttribute('source')).toBe(cellId.node(b.sourceNodeId));
    expect(cell.getAttribute('target')).toBe(cellId.node(b.targetNodeId));
    const svgBundled = diagramToSvg(p, root, { bundleParallel: true });
    const svgAll = diagramToSvg(p, root);
    const paths = (s: string) => (s.match(/<path d="M/g) ?? []).length;
    expect(paths(svgBundled)).toBeLessThan(paths(svgAll));
  });
});
