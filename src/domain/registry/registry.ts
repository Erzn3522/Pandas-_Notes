/**
 * Extensible type registries. Template packs (generic, ros2, ...) register node types
 * and interface kinds here; the editor, inspector, validators and exporters look them up
 * by id. Adding a component type therefore only requires registering a definition.
 *
 * The registry is pure data (no React); icons are referenced by name and mapped in the UI.
 */

export type FieldKind = 'text' | 'textarea' | 'number' | 'boolean' | 'select' | 'list';

export interface FieldDef {
  key: string;
  label: string;
  kind: FieldKind;
  options?: string[];
  placeholder?: string;
  help?: string;
  /** Group heading in the inspector. */
  group?: string;
}

export type NodeShape = 'rect' | 'rounded' | 'pill' | 'diamond' | 'note' | 'group' | 'cylinder' | 'boundary';

/** Which of the common inspector sections apply to a node type. */
export type CommonSection = 'description' | 'engineering' | 'implementation' | 'ports' | 'parameters' | 'profiles' | 'quality' | 'metadata';

export interface NodeTypeDef {
  id: string;
  label: string;
  pack: string;
  category: 'Architecture' | 'Software' | 'Hardware' | 'Behavior' | 'Annotation' | 'ROS 2';
  description: string;
  /** Lucide icon name (resolved in the UI). */
  icon: string;
  /** Accent color token (CSS variable suffix, see index.css). */
  accent: string;
  shape: NodeShape;
  canContainDiagram: boolean;
  showsPorts: boolean;
  sections: CommonSection[];
  fields: FieldDef[];
  defaultSize: { width: number; height: number };
  defaultPorts?: Array<{ name: string; direction: 'in' | 'out' | 'inout'; interfaceKind: string; dataType?: string }>;
}

export interface EdgeStyleDef {
  /** SVG stroke-dasharray, null for solid. */
  dash: string | null;
  width: number;
  markerEnd: 'arrow' | 'none' | 'circle';
  markerStart: 'arrow' | 'none' | 'circle';
  accent: string;
}

export interface InterfaceKindDef {
  id: string;
  label: string;
  pack: string;
  /** Short legend description. */
  description: string;
  producerLabel: string;
  consumerLabel: string;
  dataTypeLabel: string;
  /** Whether multiple producers are normally valid (topics: yes; services: no). */
  multipleProducers: boolean;
  edge: EdgeStyleDef;
  mermaid: { arrow: string; linkStyle: string | null };
  fields: FieldDef[];
}

const nodeTypes = new Map<string, NodeTypeDef>();
const interfaceKinds = new Map<string, InterfaceKindDef>();

export function registerNodeType(def: NodeTypeDef): void {
  nodeTypes.set(def.id, def);
}
export function registerInterfaceKind(def: InterfaceKindDef): void {
  interfaceKinds.set(def.id, def);
}

export const FALLBACK_NODE_TYPE: NodeTypeDef = {
  id: 'unknown',
  label: 'Unknown type',
  pack: 'core',
  category: 'Software',
  description: 'Node type not registered in this editor (data preserved).',
  icon: 'HelpCircle',
  accent: 'slate',
  shape: 'rect',
  canContainDiagram: true,
  showsPorts: true,
  sections: ['description', 'engineering', 'implementation', 'ports', 'parameters', 'profiles', 'quality', 'metadata'],
  fields: [],
  defaultSize: { width: 200, height: 72 },
};

export const FALLBACK_INTERFACE_KIND: InterfaceKindDef = {
  id: 'unknown',
  label: 'Interface',
  pack: 'core',
  description: 'Unregistered interface kind.',
  producerLabel: 'Producer',
  consumerLabel: 'Consumer',
  dataTypeLabel: 'Data type',
  multipleProducers: true,
  edge: { dash: null, width: 1.5, markerEnd: 'arrow', markerStart: 'none', accent: 'slate' },
  mermaid: { arrow: '-->', linkStyle: null },
  fields: [],
};

export function getNodeType(id: string): NodeTypeDef {
  return nodeTypes.get(id) ?? { ...FALLBACK_NODE_TYPE, id, label: id };
}
export function getInterfaceKind(id: string): InterfaceKindDef {
  return interfaceKinds.get(id) ?? { ...FALLBACK_INTERFACE_KIND, id, label: id };
}
export function hasNodeType(id: string): boolean {
  return nodeTypes.has(id);
}
export function listNodeTypes(packs?: string[]): NodeTypeDef[] {
  return [...nodeTypes.values()].filter((t) => !packs || packs.includes(t.pack));
}
export function listInterfaceKinds(packs?: string[]): InterfaceKindDef[] {
  return [...interfaceKinds.values()].filter((t) => !packs || packs.includes(t.pack));
}
