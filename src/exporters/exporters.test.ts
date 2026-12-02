// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import { buildOrchardRobotExample } from '@/templates/ros2/exampleOrchardRobot';
import { diagramToMermaid, escapeMermaidLabel, exportMermaidScope, MermaidIdAllocator } from './mermaid/mermaid';
import { exportMarkdown, githubSlug, renderMarkdown } from './markdown/markdown';
import { buildDocument, tfToMermaid } from './document/documentModel';
import { diagramToSvg } from './svg/svg';
import { exportProjectJson } from './json/json';
import { loadProject, ProjectLoadError } from '@/domain/schemas/migrations';
import { apply } from '@/tests/fixtures';
import { renameInterface } from '@/domain/operations/operations';
import type { ArchitectureProject } from '@/domain/models/types';

type MermaidApi = { parse: (code: string) => Promise<unknown>; initialize: (c: object) => void };
let mermaid: MermaidApi;

beforeAll(async () => {
  // jsdom lacks a few layout APIs mermaid touches during parse setup.
  (globalThis as unknown as { SVGElement: unknown }).SVGElement ??= class {};
  mermaid = (await import('mermaid')).default as unknown as MermaidApi;
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' });
}, 60_000);

const ex: ArchitectureProject = buildOrchardRobotExample();
const byName = (name: string) => Object.values(ex.nodes).find((n) => n.name === name)!;

describe('Mermaid export', () => {
  it('escapes special characters', () => {
    expect(escapeMermaidLabel('a "b" <c> #d | e')).toBe('a #quot;b#quot; #lt;c#gt; #35;d #124; e');
    expect(escapeMermaidLabel('x\ny')).toBe('x<br/>y');
  });

  it('allocates stable, valid, unique identifiers', () => {
    const ids = new MermaidIdAllocator();
    expect(ids.get('a', 'Local Sensor Fusion')).toBe('LOCAL_SENSOR_FUSION');
    expect(ids.get('b', 'local sensor-fusion')).toBe('LOCAL_SENSOR_FUSION_2');
    expect(ids.get('a', 'other')).toBe('LOCAL_SENSOR_FUSION');
    expect(ids.get('c', 'end')).toBe('END_');
    expect(ids.get('d', '3d lidar')).toBe('N_3D_LIDAR');
    expect(ids.get('e', 'çğü')).toBe('CGU');
  });

  it('generates deterministic output', () => {
    const a = diagramToMermaid(ex, ex.rootDiagramId);
    const b = diagramToMermaid(buildOrchardRobotExample(), ex.rootDiagramId);
    expect(a).toBe(b);
    expect(a.startsWith('flowchart LR\n')).toBe(true);
    expect(a).toContain('/odometry/local');
  });

  it('produces syntactically valid Mermaid for every diagram, mode and direction', async () => {
    let count = 0;
    for (const detail of ['compact', 'detailed'] as const)
      for (const direction of ['LR', 'TB'] as const) {
        const all = exportMermaidScope(ex, { kind: 'project' }, { detail, direction, includeLegend: true, includeMessageTypes: true, includeAlgorithms: true });
        for (const d of all) {
          await expect(mermaid.parse(d.code), `${d.path} (${detail}/${direction})\n${d.code}`).resolves.toBeTruthy();
          count++;
        }
      }
    await expect(mermaid.parse(tfToMermaid(ex))).resolves.toBeTruthy();
    expect(count).toBeGreaterThan(20);
  }, 60_000);

  it('includes subsystem boundary and public ports for internal diagrams', () => {
    const sf = byName('Sensor Fusion & Localization');
    const code = diagramToMermaid(ex, sf.childDiagramId!, { detail: 'detailed' });
    expect(code).toMatch(/subgraph SUB_LOCALIZATION\["Sensor Fusion & Localization"\]/);
    expect(code).toMatch(/OUT_ODOMETRY_LOCAL\(\["\/odometry\/local/);
    expect(code).toMatch(/to [^"]*Mission & Navigation/); // boundary label names the external destination
    expect(code).toContain('nav_msgs/msg/Odometry');
  });

  it('exports scopes: current, subsystem, recursive, whole project', () => {
    const sf = byName('Sensor Fusion & Localization');
    expect(exportMermaidScope(ex, { kind: 'root' })).toHaveLength(1);
    expect(exportMermaidScope(ex, { kind: 'subsystem', nodeId: sf.id })).toHaveLength(1);
    const rec = exportMermaidScope(ex, { kind: 'subsystemRecursive', nodeId: sf.id });
    expect(rec.map((x) => x.title)).toEqual(['Sensor Fusion & Localization', 'Local EKF', 'Extended Kalman Filter', 'Measurement Update']);
    expect(exportMermaidScope(ex, { kind: 'project' }).length).toBe(1 + 8 + 3);
  });

  it('filters by implementation profile', () => {
    const hw = byName('Hardware Interface');
    const sim = Object.values(ex.profiles).find((x) => x.name === 'Simulation')!;
    const code = diagramToMermaid(ex, hw.childDiagramId!, { profileId: sim.id });
    expect(code).toContain('Gazebo');
    expect(code).not.toContain('LiDAR Driver (front)');
  });
});

describe('Markdown export', () => {
  const md = exportMarkdown(ex);

  it('is deterministic', () => {
    expect(exportMarkdown(buildOrchardRobotExample())).toBe(md);
  });

  it('contains nested numbered sections in architectural order', () => {
    const headings = md.split('\n').filter((l) => /^#{2,4} \d/.test(l));
    expect(headings[0]).toBe('## 1. System Architecture');
    expect(headings[1]).toBe('## 2. Hardware Interface');
    expect(headings[2]).toMatch(/^### 2\.1 /);
    expect(md).toMatch(/^## 9\. Independent Safety System$/m);
    expect(md).toMatch(/^## 4\. Sensor Fusion & Localization$/m);
    expect(md).toMatch(/^#### 4\.\d+\.\d+ Extended Kalman Filter$/m);
    expect(md).toMatch(/^##### 4\.\d+\.\d+\.\d+ Measurement Update$/m);
    expect(md).toContain('## Appendix A — Topic Registry');
    expect(md).toContain('## Appendix B — Service Registry');
    expect(md).toContain('## Appendix C — Action Registry');
  });

  it('embeds a Mermaid block per documented level', () => {
    const blocks = md.match(/```mermaid/g) ?? [];
    expect(blocks.length).toBeGreaterThanOrEqual(13); // root + 8 subsystems + 3 deep levels + TF
  });

  it('generates interface registry rows from canonical definitions', () => {
    const row = md.split('\n').find((l) => l.startsWith('| `/odometry/local` |'))!;
    expect(row).toContain('Odometry Output');
    expect(row).toContain('`nav_msgs/msg/Odometry`');
    expect(row).toContain('30 Hz');
    expect(row).toContain('reliable');
    expect(row).toContain('controller_server');
  });

  it('reflects a renamed interface in every section without manual synchronization', () => {
    const iface = Object.values(ex.interfaces).find((i) => i.name === '/odometry/local')!;
    const renamed = apply(ex, (d) => renameInterface(d, iface.id, '/odom/fused')).project;
    const md2 = exportMarkdown(renamed);
    expect(md2).not.toContain('/odometry/local');
    expect((md2.match(/\/odom\/fused/g) ?? []).length).toBeGreaterThan(10);
    for (const d of exportMermaidScope(renamed, { kind: 'project' })) expect(d.code).not.toContain('/odometry/local');
  });

  it('builds a GitHub-compatible table of contents', () => {
    const used = new Map<string, number>();
    expect(githubSlug('2.1 LiDAR Driver (front)', used)).toBe('21-lidar-driver-front');
    expect(githubSlug('Sensor Fusion & Localization', used)).toBe('sensor-fusion--localization');
    expect(md).toContain('- [4. Sensor Fusion & Localization](#4-sensor-fusion--localization)');
  });

  it('respects depth, scope and registry options', () => {
    const sf = byName('Sensor Fusion & Localization');
    const scoped = renderMarkdown(buildDocument(ex, { rootDiagramId: sf.childDiagramId, maxDepth: 1, includeRegistries: false }));
    expect(scoped).toContain('Sensor Fusion & Localization — Architecture');
    expect(scoped).not.toContain('Measurement Update');
    expect(scoped).not.toContain('Topic Registry');
  });

  it('marks the independent safety system distinctly', () => {
    expect(md).toMatch(/^## \d+\. Safety Architecture$/m);
    expect(md).toMatch(/not certified safety functions/);
  });
});

describe('SVG export', () => {
  it('produces standalone, deterministic SVG reflecting manual layout', () => {
    const svg = diagramToSvg(ex, ex.rootDiagramId);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toBe(diagramToSvg(buildOrchardRobotExample(), ex.rootDiagramId));
    expect(svg).toContain('Sensor Fusion &amp; Localization');
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
  });

  it('renders boundary blocks in internal diagrams', () => {
    const svg = diagramToSvg(ex, byName('Motion Control').childDiagramId!);
    expect(svg).toContain('PUBLIC INPUT');
    expect(svg).toContain('/cmd_vel/nav');
  });
});

describe('JSON round trip', () => {
  it('exports the full project and re-imports it identically', () => {
    const json = exportProjectJson(ex);
    const { project, migratedFrom, invariantIssues } = loadProject(json);
    expect(migratedFrom).toBeNull();
    expect(invariantIssues).toEqual([]);
    expect(exportProjectJson(project)).toBe(json);
  });

  it('preserves unknown metadata and fills defaults for missing optional fields', () => {
    const raw = JSON.parse(exportProjectJson(ex));
    raw.futureFeature = { hello: 1 };
    const nodeId = Object.keys(raw.nodes)[0];
    raw.nodes[nodeId].pluginData = { x: true };
    delete raw.nodes[nodeId].tags;
    const { project } = loadProject(raw);
    expect(project.extensions.futureFeature).toEqual({ hello: 1 });
    expect((project.nodes[nodeId] as unknown as Record<string, unknown>).pluginData).toEqual({ x: true });
    expect(project.nodes[nodeId].tags).toEqual([]);
  });

  it('rejects corrupted and incompatible files with understandable errors', () => {
    expect(() => loadProject('{not json')).toThrow(ProjectLoadError);
    expect(() => loadProject({ hello: 1 })).toThrow(/schemaVersion/);
    expect(() => loadProject({ ...JSON.parse(exportProjectJson(ex)), schemaVersion: 99 })).toThrow(/newer schema/);
    const broken = JSON.parse(exportProjectJson(ex));
    broken.rootDiagramId = 'nope';
    expect(() => loadProject(broken)).toThrow(/inconsistent/);
    const badType = JSON.parse(exportProjectJson(ex));
    badType.nodes[Object.keys(badType.nodes)[0]].name = 42;
    try {
      loadProject(badType);
      expect.unreachable();
    } catch (e) {
      expect((e as ProjectLoadError).details.join('\n')).toMatch(/nodes\..*\.name/);
    }
  });
});
