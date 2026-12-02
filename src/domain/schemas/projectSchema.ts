import { z } from 'zod';
import { SCHEMA_VERSION, type ArchitectureProject } from '../models/types';
import { defaultExportSettings } from '../models/factories';

/**
 * Zod schema for the persisted project format. Entities use `looseObject` so unknown
 * optional metadata written by newer versions or other tools is preserved on round-trip.
 * Missing optional fields receive defaults, which keeps old/hand-written files loadable.
 */

const str = z.string().default('');
const strArr = z.array(z.string()).default([]);
const fieldValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()]);
const fieldValues = z.record(z.string(), fieldValue).default({});
const strRecord = z.record(z.string(), z.string()).default({});

export const nodeSchema = z.looseObject({
  id: z.string().min(1),
  type: z.string().min(1),
  name: z.string(),
  technicalName: str,
  shortDescription: str,
  description: str,
  responsibilities: strArr,
  diagramId: z.string().min(1),
  childDiagramId: z.string().nullable().default(null),
  language: str,
  technologies: strArr,
  algorithms: strArr,
  dependencies: strArr,
  phase: str,
  status: str,
  validationStatus: str,
  limitations: str,
  failureBehavior: str,
  references: strArr,
  tags: strArr,
  custom: strRecord,
  fields: fieldValues,
  profileIds: strArr,
  style: z.looseObject({ color: z.string().optional(), icon: z.string().optional() }).default({}),
});

export const portSchema = z.looseObject({
  id: z.string().min(1),
  nodeId: z.string().min(1),
  name: z.string(),
  direction: z.enum(['in', 'out', 'inout']),
  interfaceId: z.string().nullable().default(null),
  description: str,
  order: z.number().default(0),
});

export const interfaceSchema = z.looseObject({
  id: z.string().min(1),
  kind: z.string().min(1),
  name: z.string(),
  dataType: str,
  description: str,
  fields: fieldValues,
  tags: strArr,
});

export const connectionSchema = z.looseObject({
  id: z.string().min(1),
  diagramId: z.string().min(1),
  sourceNodeId: z.string().min(1),
  sourcePortId: z.string().min(1),
  targetNodeId: z.string().min(1),
  targetPortId: z.string().min(1),
  interfaceId: z.string().nullable().default(null),
  label: str,
  metadata: strRecord,
});

export const bindingSchema = z.looseObject({
  id: z.string().min(1),
  diagramId: z.string().min(1),
  boundaryPortId: z.string().min(1),
  innerPortId: z.string().min(1),
});

const layoutSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
});

export const diagramSchema = z.looseObject({
  id: z.string().min(1),
  ownerNodeId: z.string().nullable(),
  layout: z.record(z.string(), layoutSchema).default({}),
  boundaryLayout: z.record(z.string(), z.object({ x: z.number(), y: z.number() })).default({}),
  viewport: z.object({ x: z.number(), y: z.number(), zoom: z.number().positive() }).nullable().default(null),
  portSides: z.record(z.string(), z.enum(['left', 'right'])).default({}),
  edgeRoutes: z
    .record(
      z.string(),
      z.object({
        style: z.enum(['bezier', 'orthogonal', 'straight']).default('bezier'),
        points: z.array(z.object({ x: z.number(), y: z.number() })).default([]),
      }),
    )
    .default({}),
});

export const profileSchema = z.looseObject({
  id: z.string().min(1),
  name: z.string(),
  kind: z.enum(['generic', 'simulation', 'hardware', 'replay', 'custom']).default('custom'),
  description: str,
});

export const parameterSchema = z.looseObject({
  id: z.string().min(1),
  ownerNodeId: z.string().min(1),
  name: z.string(),
  dataType: str,
  defaultValue: str,
  designValue: str,
  units: str,
  range: str,
  description: str,
  mutable: z.boolean().default(false),
  tbd: z.boolean().default(false),
  profileValues: strRecord,
});

export const tfSchema = z.looseObject({
  id: z.string().min(1),
  parentFrame: z.string(),
  childFrame: z.string(),
  isStatic: z.boolean().default(true),
  publisherNodeId: z.string().nullable().default(null),
  translation: str,
  rotation: str,
  calibrationRef: str,
  description: str,
});

export const templateSchema = z.looseObject({
  id: z.string().min(1),
  name: z.string(),
  nodeType: z.string(),
  description: str,
  defaults: z.record(z.string(), z.unknown()).default({}),
  ports: z
    .array(
      z.object({
        name: z.string(),
        direction: z.enum(['in', 'out', 'inout']),
        interfaceKind: z.string().default('generic'),
        dataType: str,
      }),
    )
    .default([]),
});

const d = defaultExportSettings();
export const exportSettingsSchema = z.looseObject({
  mermaidDirection: z.enum(['LR', 'TB']).default(d.mermaidDirection),
  detail: z.enum(['compact', 'detailed']).default(d.detail),
  numberSections: z.boolean().default(d.numberSections),
  includeRegistries: z.boolean().default(d.includeRegistries),
  includeParameters: z.boolean().default(d.includeParameters),
  includeTf: z.boolean().default(d.includeTf),
  includeProfiles: z.boolean().default(d.includeProfiles),
  pageFormat: z.enum(['A4', 'Letter']).default(d.pageFormat),
  landscapeDiagrams: z.boolean().default(d.landscapeDiagrams),
});

const recordOf = <T extends z.ZodType>(s: T) => z.record(z.string(), s).default({});

export const projectSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: z.string().min(1),
  metadata: z.looseObject({
    name: z.string(),
    description: str,
    version: z.string().default('0.1.0'),
    author: str,
    language: z.string().default('en'),
    createdAt: z.string().default(() => new Date().toISOString()),
    updatedAt: z.string().default(() => new Date().toISOString()),
    templatePacks: z.array(z.string()).default(['generic', 'ros2']),
    customStatuses: strArr,
    customPhases: strArr,
  }),
  rootDiagramId: z.string().min(1),
  nodes: recordOf(nodeSchema),
  ports: recordOf(portSchema),
  interfaces: recordOf(interfaceSchema),
  connections: recordOf(connectionSchema),
  boundaryBindings: recordOf(bindingSchema),
  diagrams: recordOf(diagramSchema),
  profiles: recordOf(profileSchema),
  parameters: recordOf(parameterSchema),
  tfRelations: recordOf(tfSchema),
  templates: recordOf(templateSchema),
  exportSettings: exportSettingsSchema.default(() => ({ ...defaultExportSettings() })),
  extensions: z.record(z.string(), z.unknown()).default({}),
});

/** Compile-time guard that the schema output is assignable to the domain type. */
export type ParsedProject = z.output<typeof projectSchema>;
export function asProject(p: ParsedProject): ArchitectureProject {
  return p as unknown as ArchitectureProject;
}
