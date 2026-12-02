import { createId } from './ids';
import {
  SCHEMA_VERSION,
  type ArchNode,
  type ArchitectureProject,
  type Diagram,
  type ExportSettings,
  type Id,
  type ImplementationProfile,
  type LogicalInterface,
  type Parameter,
  type Port,
  type TfRelation,
} from './types';

export type IdFn = (prefix: string) => Id;

export const DEFAULT_NODE_SIZE = { width: 200, height: 72 } as const;

export function defaultExportSettings(): ExportSettings {
  return {
    mermaidDirection: 'LR',
    detail: 'compact',
    numberSections: true,
    includeRegistries: true,
    includeParameters: true,
    includeTf: true,
    includeProfiles: true,
    pageFormat: 'A4',
    landscapeDiagrams: false,
  };
}

export function makeDiagram(ownerNodeId: Id | null, idFn: IdFn = createId): Diagram {
  return { id: idFn('dia'), ownerNodeId, layout: {}, boundaryLayout: {}, viewport: null, portSides: {}, edgeRoutes: {} };
}

export function makeNode(partial: Partial<ArchNode> & Pick<ArchNode, 'type' | 'name' | 'diagramId'>, idFn: IdFn = createId): ArchNode {
  return {
    id: idFn('node'),
    technicalName: '',
    shortDescription: '',
    description: '',
    responsibilities: [],
    childDiagramId: null,
    language: '',
    technologies: [],
    algorithms: [],
    dependencies: [],
    phase: '',
    status: 'Proposed',
    validationStatus: '',
    limitations: '',
    failureBehavior: '',
    references: [],
    tags: [],
    custom: {},
    fields: {},
    profileIds: [],
    style: {},
    ...partial,
  };
}

export function makePort(partial: Partial<Port> & Pick<Port, 'nodeId' | 'name' | 'direction'>, idFn: IdFn = createId): Port {
  return { id: idFn('port'), interfaceId: null, description: '', order: 0, ...partial };
}

export function makeInterface(
  partial: Partial<LogicalInterface> & Pick<LogicalInterface, 'name' | 'kind'>,
  idFn: IdFn = createId,
): LogicalInterface {
  return { id: idFn('if'), dataType: '', description: '', fields: {}, tags: [], ...partial };
}

export function makeProfile(partial: Partial<ImplementationProfile> & Pick<ImplementationProfile, 'name' | 'kind'>, idFn: IdFn = createId): ImplementationProfile {
  return { id: idFn('prof'), description: '', ...partial };
}

export function makeParameter(partial: Partial<Parameter> & Pick<Parameter, 'ownerNodeId' | 'name'>, idFn: IdFn = createId): Parameter {
  return {
    id: idFn('param'),
    dataType: 'string',
    defaultValue: '',
    designValue: '',
    units: '',
    range: '',
    description: '',
    mutable: false,
    tbd: false,
    profileValues: {},
    ...partial,
  };
}

export function makeTfRelation(partial: Partial<TfRelation> & Pick<TfRelation, 'parentFrame' | 'childFrame'>, idFn: IdFn = createId): TfRelation {
  return {
    id: idFn('tf'),
    isStatic: true,
    publisherNodeId: null,
    translation: '',
    rotation: '',
    calibrationRef: '',
    description: '',
    ...partial,
  };
}

export function createEmptyProject(name: string, opts: { templatePacks?: string[]; idFn?: IdFn; now?: string } = {}): ArchitectureProject {
  const idFn = opts.idFn ?? createId;
  const now = opts.now ?? new Date().toISOString();
  const root = makeDiagram(null, idFn);
  return {
    schemaVersion: SCHEMA_VERSION,
    id: idFn('proj'),
    metadata: {
      name,
      description: '',
      version: '0.1.0',
      author: '',
      language: 'en',
      createdAt: now,
      updatedAt: now,
      templatePacks: opts.templatePacks ?? ['generic', 'ros2'],
      customStatuses: [],
      customPhases: [],
    },
    rootDiagramId: root.id,
    nodes: {},
    ports: {},
    interfaces: {},
    connections: {},
    boundaryBindings: {},
    diagrams: { [root.id]: root },
    profiles: {},
    parameters: {},
    tfRelations: {},
    templates: {},
    exportSettings: defaultExportSettings(),
    extensions: {},
  };
}
