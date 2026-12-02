/**
 * Canonical architecture data model (schema version 1).
 *
 * This is the single source of truth. React Flow objects, Mermaid text, Markdown,
 * and the print view are all *derived* from an ArchitectureProject.
 *
 * Entity collections are id-keyed records so references are explicit and stable.
 * Engineering data (nodes, ports, interfaces, ...) is kept separate from presentation
 * data (Diagram.layout / Diagram.boundaryLayout / Diagram.viewport).
 */

export type Id = string;

export const SCHEMA_VERSION = 1 as const;

/** Value stored in a type-specific field declared by a node/interface type definition. */
export type FieldValue = string | number | boolean | string[] | null;
export type FieldValues = Record<string, FieldValue>;

export type PortDirection = 'in' | 'out' | 'inout';

export interface ProjectMetadata {
  name: string;
  description: string;
  version: string;
  author: string;
  /** BCP-47 language tag for generated documentation. */
  language: string;
  createdAt: string;
  updatedAt: string;
  /** Template packs enabled in this project, e.g. ["generic", "ros2"]. */
  templatePacks: string[];
  /** Additional, project-defined implementation statuses (appended to the built-in list). */
  customStatuses: string[];
  /** Additional, project-defined implementation phases (appended to the built-in list). */
  customPhases: string[];
}

export interface ArchNode {
  id: Id;
  /** Node type id from the node-type registry (e.g. "subsystem", "ros2.node"). */
  type: string;
  name: string;
  technicalName: string;
  shortDescription: string;
  /** Markdown. */
  description: string;
  responsibilities: string[];
  /** Diagram this node is placed in (its hierarchical parent level). */
  diagramId: Id;
  /** Internal diagram (implementation of this node), if one has been created. */
  childDiagramId: Id | null;
  language: string;
  technologies: string[];
  algorithms: string[];
  dependencies: string[];
  phase: string;
  status: string;
  validationStatus: string;
  limitations: string;
  failureBehavior: string;
  references: string[];
  tags: string[];
  /** Free-form key/value metadata. */
  custom: Record<string, string>;
  /** Values for fields declared by the node type (e.g. ROS 2 package, namespace). */
  fields: FieldValues;
  /**
   * Implementation profiles this node belongs to. Empty = shared by every profile
   * (part of the generic architecture).
   */
  profileIds: Id[];
  /** Visual overrides. */
  style: NodeStyle;
}

export interface NodeStyle {
  color?: string;
  icon?: string;
}

export interface Port {
  id: Id;
  nodeId: Id;
  /** Local name on the component, e.g. "filtered_odometry". */
  name: string;
  direction: PortDirection;
  /**
   * Canonical logical interface carried by this port. Ports of different nodes that
   * reference the same interface id are the producers/consumers of that interface.
   */
  interfaceId: Id | null;
  description: string;
  order: number;
}

/**
 * A canonical logical interface (ROS topic, service, action, hardware bus, ...).
 * Producers and consumers are NOT stored here; they are derived from ports that
 * reference the interface (single source of truth).
 *
 * Role convention: a port with direction "out" provides the interface
 * (publisher / service server / action server); "in" consumes it
 * (subscriber / service client / action client); "inout" does both.
 */
export interface LogicalInterface {
  id: Id;
  /** Interface kind id from the interface-kind registry ("topic", "service", ...). */
  kind: string;
  name: string;
  /** Message / data type, e.g. "nav_msgs/msg/Odometry". */
  dataType: string;
  description: string;
  fields: FieldValues;
  tags: string[];
}

/** A visual + semantic connection between two ports placed in the same diagram. */
export interface Connection {
  id: Id;
  diagramId: Id;
  sourceNodeId: Id;
  sourcePortId: Id;
  targetNodeId: Id;
  targetPortId: Id;
  /** Canonical interface this connection represents. */
  interfaceId: Id | null;
  /** Optional label override; defaults to the interface name. */
  label: string;
  metadata: Record<string, string>;
}

/**
 * Binds a public boundary port of a subsystem (owner of `diagramId`) to a port of a
 * component inside that subsystem's internal diagram.
 */
export interface BoundaryBinding {
  id: Id;
  /** The internal diagram in which the binding is drawn. */
  diagramId: Id;
  /** Port of the diagram owner node (the subsystem's public port). */
  boundaryPortId: Id;
  /** Port of a node that lives in `diagramId`. */
  innerPortId: Id;
}

export interface NodeLayout {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type PortSide = 'left' | 'right';
export type RouteStyle = 'bezier' | 'orthogonal' | 'straight';

/** Presentation-only route of a connection: style plus optional waypoints (diagram coordinates). */
export interface EdgeRoute {
  style: RouteStyle;
  points: Array<{ x: number; y: number }>;
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

/** A canvas / hierarchy level. Presentation data only references engineering entities. */
export interface Diagram {
  id: Id;
  /** Node whose implementation this diagram shows; null for the root diagram. */
  ownerNodeId: Id | null;
  /** Node id -> geometry. Every node with node.diagramId === this.id has an entry. */
  layout: Record<Id, NodeLayout>;
  /** Owner boundary port id -> position of its boundary block inside this diagram. */
  boundaryLayout: Record<Id, { x: number; y: number }>;
  viewport: Viewport | null;
  /** Port id -> side override (default: inputs left, outputs right). */
  portSides: Record<Id, PortSide>;
  /** Connection or binding id -> user-edited route. */
  edgeRoutes: Record<Id, EdgeRoute>;
}

export type ProfileKind = 'generic' | 'simulation' | 'hardware' | 'replay' | 'custom';

export interface ImplementationProfile {
  id: Id;
  name: string;
  kind: ProfileKind;
  description: string;
}

export interface Parameter {
  id: Id;
  ownerNodeId: Id;
  name: string;
  dataType: string;
  defaultValue: string;
  designValue: string;
  units: string;
  range: string;
  description: string;
  mutable: boolean;
  /** Value not decided yet. */
  tbd: boolean;
  /** Profile id -> value override (e.g. simulation uses a different rate). */
  profileValues: Record<Id, string>;
}

export interface TfRelation {
  id: Id;
  parentFrame: string;
  childFrame: string;
  isStatic: boolean;
  publisherNodeId: Id | null;
  translation: string;
  rotation: string;
  calibrationRef: string;
  description: string;
}

/** User-saved reusable component template. */
export interface ComponentTemplate {
  id: Id;
  name: string;
  nodeType: string;
  description: string;
  defaults: Partial<Pick<ArchNode, 'shortDescription' | 'description' | 'technologies' | 'algorithms' | 'language' | 'tags' | 'fields'>>;
  ports: Array<{ name: string; direction: PortDirection; interfaceKind: string; dataType: string }>;
}

export interface ExportSettings {
  mermaidDirection: 'LR' | 'TB';
  detail: 'compact' | 'detailed';
  numberSections: boolean;
  includeRegistries: boolean;
  includeParameters: boolean;
  includeTf: boolean;
  includeProfiles: boolean;
  pageFormat: 'A4' | 'Letter';
  landscapeDiagrams: boolean;
}

export interface ArchitectureProject {
  schemaVersion: typeof SCHEMA_VERSION;
  id: Id;
  metadata: ProjectMetadata;
  rootDiagramId: Id;
  nodes: Record<Id, ArchNode>;
  ports: Record<Id, Port>;
  interfaces: Record<Id, LogicalInterface>;
  connections: Record<Id, Connection>;
  boundaryBindings: Record<Id, BoundaryBinding>;
  diagrams: Record<Id, Diagram>;
  profiles: Record<Id, ImplementationProfile>;
  parameters: Record<Id, Parameter>;
  tfRelations: Record<Id, TfRelation>;
  templates: Record<Id, ComponentTemplate>;
  exportSettings: ExportSettings;
  /** Unknown top-level data from newer/foreign tools is preserved here on import. */
  extensions: Record<string, unknown>;
}

export const BUILTIN_STATUSES = [
  'Proposed',
  'Approved',
  'In development',
  'Implemented',
  'Tested',
  'Validated',
  'Deprecated',
] as const;

export const BUILTIN_PHASES = ['MVP', 'Phase 2', 'Phase 3', 'Future', 'Optional'] as const;

export const VALIDATION_STATUSES = ['Not validated', 'Candidate', 'In review', 'Validated', 'Rejected'] as const;
