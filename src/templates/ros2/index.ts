import { registerInterfaceKind, registerNodeType } from '@/domain/registry/registry';

/**
 * ROS 2 template pack. Everything ROS-specific lives here as registered data:
 * the core editor knows nothing about topics, services, actions, or QoS.
 *
 * Publishers/subscribers/servers/clients of a ROS 2 node are *derived* from its ports
 * (port.direction + interface kind), never stored as duplicated lists.
 */
export const ROS2_PACK = 'ros2';

export const QOS_RELIABILITY = ['reliable', 'best_effort', 'system_default', 'TBD'];
export const QOS_DURABILITY = ['volatile', 'transient_local', 'system_default', 'TBD'];
export const QOS_HISTORY = ['keep_last', 'keep_all', 'system_default', 'TBD'];

export function registerRos2Pack(): void {
  registerNodeType({
    id: 'ros2.node',
    label: 'ROS 2 Node',
    pack: ROS2_PACK,
    category: 'ROS 2',
    description: 'ROS 2 executable node (publishers, subscribers, services, actions).',
    icon: 'Hexagon',
    accent: 'blue',
    shape: 'rect',
    canContainDiagram: true,
    showsPorts: true,
    sections: ['description', 'engineering', 'implementation', 'ports', 'parameters', 'profiles', 'quality', 'metadata'],
    defaultSize: { width: 210, height: 76 },
    fields: [
      { key: 'package', label: 'Package', kind: 'text', group: 'ROS 2', placeholder: 'my_robot_pkg' },
      { key: 'executable', label: 'Executable', kind: 'text', group: 'ROS 2' },
      { key: 'namespace', label: 'Namespace', kind: 'text', group: 'ROS 2', placeholder: '/' },
      { key: 'lifecycle', label: 'Lifecycle', kind: 'select', options: ['unmanaged', 'managed (lifecycle node)', 'TBD'], group: 'ROS 2' },
      { key: 'frequency', label: 'Execution frequency', kind: 'text', group: 'ROS 2', placeholder: 'e.g. 30 Hz' },
      { key: 'executor', label: 'Executor / composition', kind: 'text', group: 'ROS 2' },
      { key: 'tfDependencies', label: 'TF dependencies', kind: 'list', group: 'ROS 2', help: 'Transforms this node looks up, e.g. odom→base_link' },
      { key: 'diagnostics', label: 'Diagnostics', kind: 'textarea', group: 'ROS 2' },
      { key: 'simImplementation', label: 'Simulation implementation', kind: 'textarea', group: 'Implementations' },
      { key: 'realImplementation', label: 'Real-hardware implementation', kind: 'textarea', group: 'Implementations' },
      { key: 'launchFile', label: 'Launch file', kind: 'text', group: 'ROS 2' },
    ],
  });

  const qosFields = [
    { key: 'frequency', label: 'Expected frequency', kind: 'text' as const, placeholder: 'e.g. 30 Hz', group: 'Timing' },
    { key: 'reliability', label: 'Reliability', kind: 'select' as const, options: QOS_RELIABILITY, group: 'QoS' },
    { key: 'durability', label: 'Durability', kind: 'select' as const, options: QOS_DURABILITY, group: 'QoS' },
    { key: 'history', label: 'History', kind: 'select' as const, options: QOS_HISTORY, group: 'QoS' },
    { key: 'depth', label: 'Queue depth', kind: 'number' as const, group: 'QoS' },
    { key: 'deadline', label: 'Deadline', kind: 'text' as const, group: 'QoS' },
    { key: 'timeout', label: 'Timeout', kind: 'text' as const, group: 'Timing' },
    { key: 'frame', label: 'Coordinate frame', kind: 'text' as const, group: 'Semantics' },
    { key: 'timestamp', label: 'Timestamp requirements', kind: 'text' as const, group: 'Semantics' },
  ];

  registerInterfaceKind({
    id: 'topic',
    label: 'Topic',
    pack: ROS2_PACK,
    description: 'Continuous publish/subscribe stream.',
    producerLabel: 'Publisher',
    consumerLabel: 'Subscriber',
    dataTypeLabel: 'Message type',
    multipleProducers: true,
    edge: { dash: null, width: 1.6, markerEnd: 'arrow', markerStart: 'none', accent: 'blue' },
    mermaid: { arrow: '-->', linkStyle: null },
    fields: qosFields,
  });
  registerInterfaceKind({
    id: 'service',
    label: 'Service',
    pack: ROS2_PACK,
    description: 'Request/response call (client → server).',
    producerLabel: 'Server',
    consumerLabel: 'Client',
    dataTypeLabel: 'Service type',
    multipleProducers: false,
    edge: { dash: '7 4', width: 1.6, markerEnd: 'arrow', markerStart: 'circle', accent: 'emerald' },
    mermaid: { arrow: '-.->', linkStyle: 'stroke-dasharray: 7 4' },
    fields: [
      { key: 'requestDescription', label: 'Request', kind: 'textarea' },
      { key: 'responseDescription', label: 'Response', kind: 'textarea' },
      { key: 'timeout', label: 'Timeout', kind: 'text' },
      { key: 'failureBehavior', label: 'Failure behavior', kind: 'textarea' },
    ],
  });
  registerInterfaceKind({
    id: 'action',
    label: 'Action',
    pack: ROS2_PACK,
    description: 'Long-running goal with feedback, result and cancellation.',
    producerLabel: 'Action server',
    consumerLabel: 'Action client',
    dataTypeLabel: 'Action type',
    multipleProducers: false,
    edge: { dash: null, width: 3, markerEnd: 'arrow', markerStart: 'circle', accent: 'violet' },
    mermaid: { arrow: '==>', linkStyle: 'stroke-width: 3px' },
    fields: [
      { key: 'goalDescription', label: 'Goal', kind: 'textarea' },
      { key: 'feedbackDescription', label: 'Feedback', kind: 'textarea' },
      { key: 'resultDescription', label: 'Result', kind: 'textarea' },
      { key: 'cancellation', label: 'Cancellation behavior', kind: 'textarea' },
      { key: 'failureBehavior', label: 'Failure behavior', kind: 'textarea' },
      { key: 'timeout', label: 'Timeout', kind: 'text' },
    ],
  });
  registerInterfaceKind({
    id: 'tf',
    label: 'TF',
    pack: ROS2_PACK,
    description: 'Coordinate transform broadcast (/tf, /tf_static).',
    producerLabel: 'Broadcaster',
    consumerLabel: 'Listener',
    dataTypeLabel: 'Message type',
    multipleProducers: true,
    edge: { dash: '1.5 4', width: 1.8, markerEnd: 'arrow', markerStart: 'none', accent: 'orange' },
    mermaid: { arrow: '-.->', linkStyle: 'stroke-dasharray: 2 4' },
    fields: [{ key: 'frames', label: 'Frames (parent→child)', kind: 'list' }],
  });
}
