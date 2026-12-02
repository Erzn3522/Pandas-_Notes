import { registerInterfaceKind, registerNodeType, type CommonSection, type NodeTypeDef } from '@/domain/registry/registry';

const ALL: CommonSection[] = ['description', 'engineering', 'implementation', 'ports', 'parameters', 'profiles', 'quality', 'metadata'];
const SIMPLE: CommonSection[] = ['description', 'ports', 'profiles', 'metadata'];

const base = (d: Partial<NodeTypeDef> & Pick<NodeTypeDef, 'id' | 'label' | 'category' | 'icon' | 'accent' | 'description'>): NodeTypeDef => ({
  pack: 'generic',
  shape: 'rect',
  canContainDiagram: true,
  showsPorts: true,
  sections: ALL,
  fields: [],
  defaultSize: { width: 200, height: 72 },
  ...d,
});

export const GENERIC_NODE_TYPES: NodeTypeDef[] = [
  base({ id: 'subsystem', label: 'Subsystem', category: 'Architecture', icon: 'Boxes', accent: 'indigo', description: 'High-level architectural component.', shape: 'rounded', defaultSize: { width: 220, height: 80 } }),
  base({ id: 'software', label: 'Software Component', category: 'Software', icon: 'Code2', accent: 'blue', description: 'Generic software module.' }),
  base({
    id: 'hardware',
    label: 'Hardware',
    category: 'Hardware',
    icon: 'Cpu',
    accent: 'amber',
    description: 'Physical device.',
    fields: [
      { key: 'vendor', label: 'Vendor / model', kind: 'text', placeholder: 'TBD' },
      { key: 'bus', label: 'Bus / connection', kind: 'text', placeholder: 'Ethernet, CAN, USB…' },
      { key: 'power', label: 'Power', kind: 'text' },
    ],
  }),
  base({
    id: 'sensor',
    label: 'Sensor',
    category: 'Hardware',
    icon: 'Radar',
    accent: 'amber',
    description: 'Physical or simulated sensor.',
    fields: [
      { key: 'vendor', label: 'Vendor / model', kind: 'text', placeholder: 'TBD' },
      { key: 'rate', label: 'Output rate', kind: 'text', placeholder: 'e.g. 10 Hz' },
      { key: 'frame', label: 'Coordinate frame', kind: 'text' },
      { key: 'mounting', label: 'Mounting', kind: 'text' },
    ],
  }),
  base({ id: 'algorithm', label: 'Algorithm', category: 'Software', icon: 'Sigma', accent: 'violet', description: 'Internal computational process.' }),
  base({
    id: 'controller',
    label: 'Controller',
    category: 'Software',
    icon: 'Gauge',
    accent: 'teal',
    description: 'Motion or process controller.',
    fields: [
      { key: 'loopRate', label: 'Control loop rate', kind: 'text' },
      { key: 'controlLaw', label: 'Control law', kind: 'text' },
    ],
  }),
  base({ id: 'dataProcessing', label: 'Data Processing', category: 'Software', icon: 'Filter', accent: 'cyan', description: 'Data transformation component.' }),
  base({ id: 'external', label: 'External System', category: 'Architecture', icon: 'Globe', accent: 'slate', description: 'External dependency outside the system boundary.', shape: 'rounded' }),
  base({ id: 'storage', label: 'Data Storage', category: 'Software', icon: 'Database', accent: 'emerald', description: 'Database, file storage, or map repository.', shape: 'cylinder' }),
  base({ id: 'interface', label: 'Interface', category: 'Architecture', icon: 'Plug', accent: 'sky', description: 'Logical interface or subsystem boundary.', shape: 'pill', sections: SIMPLE, defaultSize: { width: 180, height: 56 } }),
  base({ id: 'decision', label: 'Decision', category: 'Behavior', icon: 'GitBranch', accent: 'orange', description: 'Conditional operation.', shape: 'diamond', canContainDiagram: false, sections: SIMPLE, defaultSize: { width: 150, height: 110 } }),
  base({ id: 'state', label: 'State', category: 'Behavior', icon: 'CircleDot', accent: 'pink', description: 'State machine state.', shape: 'pill', sections: ['description', 'ports', 'profiles', 'metadata'], defaultSize: { width: 170, height: 56 } }),
  base({ id: 'note', label: 'Note', category: 'Annotation', icon: 'StickyNote', accent: 'yellow', description: 'Engineering annotation.', shape: 'note', canContainDiagram: false, showsPorts: false, sections: ['description', 'metadata'], defaultSize: { width: 220, height: 110 } }),
  base({ id: 'group', label: 'Group', category: 'Annotation', icon: 'SquareDashed', accent: 'slate', description: 'Visual grouping without creating a hierarchy level.', shape: 'group', canContainDiagram: false, showsPorts: false, sections: ['description'], defaultSize: { width: 420, height: 280 } }),
];

export function registerGenericPack(): void {
  GENERIC_NODE_TYPES.forEach(registerNodeType);

  registerInterfaceKind({
    id: 'data',
    label: 'Data flow',
    pack: 'generic',
    description: 'Generic data or signal flow.',
    producerLabel: 'Producer',
    consumerLabel: 'Consumer',
    dataTypeLabel: 'Data type',
    multipleProducers: true,
    edge: { dash: null, width: 1.5, markerEnd: 'arrow', markerStart: 'none', accent: 'slate' },
    mermaid: { arrow: '-->', linkStyle: null },
    fields: [{ key: 'rate', label: 'Rate', kind: 'text' }],
  });
  registerInterfaceKind({
    id: 'hardware',
    label: 'Hardware link',
    pack: 'generic',
    description: 'Physical/electrical communication (CAN, Ethernet, serial, GPIO).',
    producerLabel: 'Sender',
    consumerLabel: 'Receiver',
    dataTypeLabel: 'Protocol / frame',
    multipleProducers: true,
    edge: { dash: '10 3 2 3', width: 2, markerEnd: 'circle', markerStart: 'none', accent: 'amber' },
    mermaid: { arrow: '--o', linkStyle: 'stroke-dasharray: 10 3 2 3' },
    fields: [
      { key: 'bus', label: 'Bus', kind: 'select', options: ['Ethernet', 'CAN', 'CAN FD', 'USB', 'RS-232', 'RS-485', 'GPIO', 'PWM', 'Analog', 'Other', 'TBD'] },
      { key: 'protocol', label: 'Protocol', kind: 'text' },
      { key: 'bandwidth', label: 'Bandwidth', kind: 'text' },
    ],
  });
  registerInterfaceKind({
    id: 'config',
    label: 'Configuration dependency',
    pack: 'generic',
    description: 'Configuration, calibration, or parameter dependency.',
    producerLabel: 'Provider',
    consumerLabel: 'Dependent',
    dataTypeLabel: 'Format',
    multipleProducers: true,
    edge: { dash: '2 4', width: 1, markerEnd: 'arrow', markerStart: 'none', accent: 'slate' },
    mermaid: { arrow: '-.->', linkStyle: 'stroke-dasharray: 2 4, stroke-width: 1px' },
    fields: [{ key: 'file', label: 'File / source', kind: 'text' }],
  });
  registerInterfaceKind({
    id: 'safety',
    label: 'Safety connection',
    pack: 'generic',
    description: 'Safety-related signal (E-stop, inhibit, watchdog). Not implied to be certified.',
    producerLabel: 'Source',
    consumerLabel: 'Safety consumer',
    dataTypeLabel: 'Signal type',
    multipleProducers: true,
    edge: { dash: '14 4 3 4', width: 2.5, markerEnd: 'arrow', markerStart: 'none', accent: 'red' },
    mermaid: { arrow: '==>', linkStyle: 'stroke: #b91c1c, stroke-width: 2.5px, stroke-dasharray: 14 4 3 4' },
    fields: [
      { key: 'safetyFunction', label: 'Safety function', kind: 'text' },
      { key: 'reactionTime', label: 'Reaction time', kind: 'text', placeholder: 'TBD' },
      { key: 'integrity', label: 'Integrity target (PL/SIL)', kind: 'text', placeholder: 'TBD — requires safety analysis' },
      { key: 'failSafeState', label: 'Fail-safe state', kind: 'text' },
    ],
  });
}
