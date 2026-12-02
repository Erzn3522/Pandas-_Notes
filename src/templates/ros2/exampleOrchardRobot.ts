import '@/templates';
import type { ArchNode, ArchitectureProject, FieldValues, Id, PortDirection } from '@/domain/models/types';
import { createEmptyProject } from '@/domain/models/factories';
import { createSequentialIdFactory } from '@/domain/models/ids';
import {
  addNode,
  addParameter,
  addPort,
  addProfile,
  addTfRelation,
  bindBoundaryPort,
  connectPorts,
  ensureChildDiagram,
  findInterfaceByName,
  getOrCreateInterface,
  layoutBoundaryPorts,
  withIdFactory,
} from '@/domain/operations/operations';
import { layeredLayout, requiredNodeHeight } from '@/domain/graph/layout';
import { getNodesInDiagram } from '@/domain/hierarchy/hierarchy';

/**
 * "Autonomous Orchard Robot — ROS 2 Architecture" demonstration project.
 *
 * All robotics choices here (technologies, rates, topic names, hardware) are PROVISIONAL
 * example engineering data — not assumptions of the application. Candidate technologies
 * are marked with validationStatus "Candidate".
 */

type PortSpec = [name: string, dir: PortDirection, iface: string];

interface IfSpec {
  kind: string;
  type: string;
  desc?: string;
  fields?: FieldValues;
  tags?: string[];
}

const SENSOR_QOS = { reliability: 'best_effort', durability: 'volatile', history: 'keep_last', depth: 5 };
const STATE_QOS = { reliability: 'reliable', durability: 'volatile', history: 'keep_last', depth: 10 };

const INTERFACES: Record<string, IfSpec> = {
  '/lidar/front/points': { kind: 'topic', type: 'sensor_msgs/msg/PointCloud2', desc: 'Raw front 3D LiDAR point cloud.', fields: { ...SENSOR_QOS, frequency: '10 Hz', frame: 'lidar_front' } },
  '/lidar/rear/points': { kind: 'topic', type: 'sensor_msgs/msg/PointCloud2', desc: 'Raw rear LiDAR point cloud (optional second LiDAR).', fields: { ...SENSOR_QOS, frequency: '10 Hz', frame: 'lidar_rear' } },
  '/lidar/merged/points': { kind: 'topic', type: 'sensor_msgs/msg/PointCloud2', desc: 'Front and rear clouds merged in base_link.', fields: { ...SENSOR_QOS, frequency: '10 Hz', frame: 'base_link' } },
  '/lidar/filtered/points': { kind: 'topic', type: 'sensor_msgs/msg/PointCloud2', desc: 'Cropped, deskewed and voxel-filtered cloud.', fields: { ...SENSOR_QOS, frequency: '10 Hz', frame: 'base_link' } },
  '/imu/data_raw': { kind: 'topic', type: 'sensor_msgs/msg/Imu', desc: 'Raw IMU accelerations and angular rates.', fields: { ...SENSOR_QOS, frequency: '200 Hz', frame: 'imu_link' } },
  '/imu/data': { kind: 'topic', type: 'sensor_msgs/msg/Imu', desc: 'Bias-compensated IMU with orientation estimate.', fields: { ...SENSOR_QOS, frequency: '200 Hz', frame: 'imu_link' } },
  '/gnss/fix': { kind: 'topic', type: 'sensor_msgs/msg/NavSatFix', desc: 'RTK GNSS position fix.', fields: { ...STATE_QOS, frequency: '10 Hz', frame: 'gnss_antenna' } },
  '/gnss/status': { kind: 'topic', type: 'diagnostic_msgs/msg/DiagnosticStatus', desc: 'RTK fix quality (fixed / float / none).', fields: { ...STATE_QOS, frequency: '1 Hz' } },
  '/tracks/feedback': { kind: 'topic', type: 'robot_interfaces/msg/TrackFeedback', desc: 'Track encoder speeds. Message definition TBD (controller not finalized).', fields: { ...STATE_QOS, frequency: '50 Hz' }, tags: ['TBD'] },
  '/stereo/left/image_raw': { kind: 'topic', type: 'sensor_msgs/msg/Image', fields: { ...SENSOR_QOS, frequency: '15 Hz', frame: 'stereo_camera' } },
  '/stereo/right/image_raw': { kind: 'topic', type: 'sensor_msgs/msg/Image', fields: { ...SENSOR_QOS, frequency: '15 Hz', frame: 'stereo_camera' } },
  '/stereo/points': { kind: 'topic', type: 'sensor_msgs/msg/PointCloud2', desc: 'Stereo depth point cloud.', fields: { ...SENSOR_QOS, frequency: '15 Hz', frame: 'stereo_camera' } },
  '/radar/targets': { kind: 'topic', type: 'radar_msgs/msg/RadarTracks', desc: 'Optional radar targets for dust/foliage robustness.', fields: { ...SENSOR_QOS, frequency: '20 Hz' }, tags: ['optional', 'TBD'] },
  '/inclinometer/data': { kind: 'topic', type: 'sensor_msgs/msg/Imu', desc: 'Optional chassis inclination for slope limits.', fields: { ...STATE_QOS, frequency: '20 Hz' }, tags: ['optional', 'external'] },
  '/odometry/track': { kind: 'topic', type: 'nav_msgs/msg/Odometry', desc: 'Wheel/track odometry from encoder feedback.', fields: { ...STATE_QOS, frequency: '50 Hz', frame: 'odom' } },
  '/odometry/lidar': { kind: 'topic', type: 'nav_msgs/msg/Odometry', desc: 'LiDAR(-inertial) odometry.', fields: { ...STATE_QOS, frequency: '10 Hz', frame: 'odom' } },
  '/odometry/local': { kind: 'topic', type: 'nav_msgs/msg/Odometry', desc: 'Continuous, smooth local pose estimate (odom frame).', fields: { ...STATE_QOS, frequency: '30 Hz', frame: 'odom', timestamp: 'Stamp = latest fused measurement time' } },
  '/odometry/gnss': { kind: 'topic', type: 'nav_msgs/msg/Odometry', desc: 'GNSS fix transformed into the map frame.', fields: { ...STATE_QOS, frequency: '10 Hz', frame: 'map' } },
  '/odometry/global': { kind: 'topic', type: 'nav_msgs/msg/Odometry', desc: 'Globally consistent pose (map frame).', fields: { ...STATE_QOS, frequency: '10 Hz', frame: 'map' } },
  '/tracks/slip': { kind: 'topic', type: 'std_msgs/msg/Float32', desc: 'Estimated longitudinal track slip ratio.', fields: { ...STATE_QOS, frequency: '10 Hz' } },
  '/localization/quality': { kind: 'topic', type: 'robot_interfaces/msg/LocalizationQuality', desc: 'Localization health and confidence.', fields: { ...STATE_QOS, frequency: '2 Hz' } },
  '/perception/corridor': { kind: 'topic', type: 'robot_interfaces/msg/RowCorridor', desc: 'Detected tree-row corridor (left/right row lines, centerline).', fields: { ...STATE_QOS, frequency: '10 Hz', frame: 'base_link' } },
  '/perception/row_end': { kind: 'topic', type: 'robot_interfaces/msg/RowEnd', desc: 'Row-end detection event and distance.', fields: { ...STATE_QOS, frequency: '10 Hz', frame: 'base_link' } },
  '/perception/obstacles': { kind: 'topic', type: 'robot_interfaces/msg/ObstacleArray', desc: 'Detected obstacles (not a certified safety function).', fields: { ...STATE_QOS, frequency: '10 Hz', frame: 'base_link' } },
  '/perception/traversability': { kind: 'topic', type: 'nav_msgs/msg/OccupancyGrid', desc: 'Local traversability grid.', fields: { ...STATE_QOS, frequency: '5 Hz', frame: 'odom' } },
  '/slam/map': { kind: 'topic', type: 'nav_msgs/msg/OccupancyGrid', desc: 'Map being built during mapping runs.', fields: { reliability: 'reliable', durability: 'transient_local', history: 'keep_last', depth: 1, frame: 'map' } },
  '/map': { kind: 'topic', type: 'nav_msgs/msg/OccupancyGrid', desc: 'Orchard map served for navigation.', fields: { reliability: 'reliable', durability: 'transient_local', history: 'keep_last', depth: 1, frame: 'map' } },
  '/global_costmap/costmap': { kind: 'topic', type: 'nav_msgs/msg/OccupancyGrid', fields: { ...STATE_QOS, frequency: '1 Hz', frame: 'map' } },
  '/local_costmap/costmap': { kind: 'topic', type: 'nav_msgs/msg/OccupancyGrid', fields: { ...STATE_QOS, frequency: '5 Hz', frame: 'odom' } },
  '/plan/row': { kind: 'topic', type: 'nav_msgs/msg/Path', desc: 'Path along the current row.', fields: { ...STATE_QOS, frame: 'odom' } },
  '/plan/headland': { kind: 'topic', type: 'nav_msgs/msg/Path', desc: 'Headland turn path to the next row.', fields: { ...STATE_QOS, frame: 'map' } },
  '/mission/row_entry_ok': { kind: 'topic', type: 'std_msgs/msg/Bool', desc: 'Row entry verified (aligned with corridor).', fields: STATE_QOS },
  '/cmd_vel/nav': { kind: 'topic', type: 'geometry_msgs/msg/TwistStamped', desc: 'Velocity command from Nav2 controller.', fields: { ...STATE_QOS, frequency: '20 Hz', frame: 'base_link' } },
  '/cmd_vel/teleop': { kind: 'topic', type: 'geometry_msgs/msg/TwistStamped', desc: 'Manual teleoperation command.', fields: { ...STATE_QOS, frequency: '20 Hz' }, tags: ['external'] },
  '/cmd_vel/mux': { kind: 'topic', type: 'geometry_msgs/msg/TwistStamped', fields: { ...STATE_QOS, frequency: '20 Hz' } },
  '/cmd_vel/smoothed': { kind: 'topic', type: 'geometry_msgs/msg/TwistStamped', fields: { ...STATE_QOS, frequency: '20 Hz' } },
  '/cmd_vel/safe': { kind: 'topic', type: 'geometry_msgs/msg/TwistStamped', fields: { ...STATE_QOS, frequency: '20 Hz' } },
  '/cmd_vel/supervised': { kind: 'topic', type: 'geometry_msgs/msg/TwistStamped', fields: { ...STATE_QOS, frequency: '20 Hz' } },
  '/cmd_vel': { kind: 'topic', type: 'geometry_msgs/msg/TwistStamped', desc: 'Final velocity command to the platform motor-control interface.', fields: { ...STATE_QOS, frequency: '20 Hz', deadline: '100 ms', frame: 'base_link' } },
  '/diagnostics': { kind: 'topic', type: 'diagnostic_msgs/msg/DiagnosticArray', fields: { ...STATE_QOS, frequency: '1 Hz' } },
  '/diagnostics_agg': { kind: 'topic', type: 'diagnostic_msgs/msg/DiagnosticArray', fields: { ...STATE_QOS, frequency: '1 Hz' } },
  '/safety/status': { kind: 'topic', type: 'robot_interfaces/msg/SafetyStatus', desc: 'Read-only safety state mirrored into ROS 2 (inhibit active, E-stop pressed).', fields: { ...STATE_QOS, frequency: '10 Hz' } },
  '/tf': { kind: 'tf', type: 'tf2_msgs/msg/TFMessage', desc: 'Dynamic transforms (map→odom, odom→base_link).' },
  '/tf_static': { kind: 'tf', type: 'tf2_msgs/msg/TFMessage', desc: 'Static sensor mounting transforms from URDF.' },
  // Services
  '/localization/set_datum': { kind: 'service', type: 'robot_localization/srv/SetDatum', desc: 'Set GNSS datum (map origin).', fields: { requestDescription: 'geographic_msgs/GeoPose datum', responseDescription: 'empty', timeout: '2 s' } },
  '/mission/start': { kind: 'service', type: 'std_srvs/srv/Trigger', desc: 'Start the configured orchard mission.', fields: { timeout: '1 s', failureBehavior: 'Mission remains idle; error reported to operator.' } },
  '/map_server/load_map': { kind: 'service', type: 'nav2_msgs/srv/LoadMap', desc: 'Load the orchard map for the current block.', fields: { timeout: '5 s' } },
  // Actions
  '/compute_path_to_pose': { kind: 'action', type: 'nav2_msgs/action/ComputePathToPose', desc: 'Global path to a headland or row-entry pose.', fields: { goalDescription: 'Goal pose (map)', resultDescription: 'nav_msgs/Path', cancellation: 'Planner aborts; mission manager replans.' } },
  '/execute_row': { kind: 'action', type: 'robot_interfaces/action/ExecuteRow', desc: 'Traverse one tree row end-to-end.', fields: { goalDescription: 'Row id, direction', feedbackDescription: 'Progress along row [m], corridor quality', resultDescription: 'Completed / aborted with reason', cancellation: 'Robot decelerates to stop within the row.', failureBehavior: 'Abort and request operator assistance.' } },
  '/follow_path': { kind: 'action', type: 'nav2_msgs/action/FollowPath', desc: 'Nav2 controller path tracking.', fields: { goalDescription: 'nav_msgs/Path + controller id', feedbackDescription: 'distance to goal, speed', resultDescription: 'success / error code', cancellation: 'Controller publishes zero velocity.' } },
  // Internal / non-ROS interfaces
  'mission/coverage_plan': { kind: 'data', type: 'Ordered row list + headland sequence', desc: 'Block coverage plan.' },
  'ekf/validated_measurements': { kind: 'data', type: 'Measurement[] (z, R, t)', desc: 'Gated, time-ordered measurements queue.' },
  'ekf/noise_covariances': { kind: 'config', type: 'YAML (process_noise_covariance, initial_estimate_covariance)', desc: 'Process noise Q and initial P0.' },
  'ekf/state_estimate': { kind: 'data', type: '15-D state x, covariance P', desc: 'Posterior state (x, y, z, roll, pitch, yaw, velocities, accelerations).' },
  'ekf/predicted_state': { kind: 'data', type: 'x̂⁻, P⁻', desc: 'Prior state after motion-model propagation.' },
  'ekf/posterior_state': { kind: 'data', type: 'x̂⁺, P⁺', desc: 'Corrected state after measurement update.' },
  'ekf/innovation': { kind: 'data', type: 'y = z − h(x̂⁻), S = HPHᵀ + R' },
  'ekf/gated_innovation': { kind: 'data', type: 'accepted y, S' },
  'ekf/kalman_gain': { kind: 'data', type: 'K = P⁻Hᵀ S⁻¹' },
  'hw/motor_bus': { kind: 'hardware', type: 'CAN frames (TBD)', desc: 'Motor drive command/feedback bus. Controller and protocol not finalized.', fields: { bus: 'TBD', protocol: 'TBD (CANopen candidate)' }, tags: ['TBD'] },
  'hw/lidar_ethernet': { kind: 'hardware', type: 'UDP packets', fields: { bus: 'Ethernet', bandwidth: '~100 Mbit/s' } },
  'rosbag2/mcap_stream': { kind: 'data', type: 'MCAP chunks', desc: 'Recorded messages written to MCAP storage.' },
  // Safety (independent of ROS 2)
  'safety/estop_chain': { kind: 'safety', type: 'Dual-channel hardwired contact', desc: 'E-stop circuit to the independent safety controller.', fields: { safetyFunction: 'Emergency stop', reactionTime: 'TBD', integrity: 'TBD — requires risk assessment', failSafeState: 'Motors de-energized' } },
  'safety/protective_field': { kind: 'safety', type: 'OSSD signal pair', desc: 'Protective field violation from the safety scanner.', fields: { safetyFunction: 'Protective stop on obstacle in field', integrity: 'TBD', failSafeState: 'Protective stop' } },
  'safety/heartbeat': { kind: 'safety', type: 'Toggling digital signal', desc: 'Software alive signal from ROS 2 motion supervision.', fields: { safetyFunction: 'Watchdog supervision of the navigation computer', reactionTime: 'TBD (e.g. 200 ms timeout)' } },
  'safety/watchdog_ok': { kind: 'safety', type: 'Digital signal', fields: { safetyFunction: 'Computer liveness' } },
  'safety/motor_inhibit': { kind: 'safety', type: 'STO / contactor signal', desc: 'Safe torque off / main contactor command to motor drives.', fields: { safetyFunction: 'Motor inhibit', failSafeState: 'Torque off', integrity: 'TBD' } },
};

export function buildOrchardRobotExample(now = '2026-01-01T00:00:00.000Z'): ArchitectureProject {
  const ids = createSequentialIdFactory('orch');
  return withIdFactory(ids, () => build(now, ids));
}

function build(now: string, ids: (p: string) => string): ArchitectureProject {
  const p = createEmptyProject('Autonomous Orchard Robot — ROS 2 Architecture', { idFn: ids, now, templatePacks: ['generic', 'ros2'] });
  p.metadata.description =
    'Software architecture of an autonomous agricultural robot navigating tree rows in an orchard, built on ROS 2 and Nav2. ' +
    'All technology choices, rates and interfaces are provisional engineering data; candidates are marked as such.';
  p.metadata.version = '0.3.0-draft';
  p.metadata.author = 'Robotics architecture team';
  const root = p.rootDiagramId;

  const SIM = addProfile(p, { name: 'Simulation', kind: 'simulation', description: 'Gazebo simulation with ros_gz_bridge.' });
  const REAL = addProfile(p, { name: 'Real hardware', kind: 'hardware', description: 'Physical robot with vendor drivers.' });
  const REPLAY = addProfile(p, { name: 'Offline replay', kind: 'replay', description: 'rosbag2/MCAP playback of recorded field data.' });

  for (const [name, spec] of Object.entries(INTERFACES))
    getOrCreateInterface(p, { name, kind: spec.kind, dataType: spec.type, description: spec.desc ?? '', fields: spec.fields ?? {}, tags: spec.tags ?? [] });
  const IF = (name: string): Id => {
    const i = findInterfaceByName(p, name);
    if (!i) throw new Error(`Example interface missing: ${name}`);
    return i.id;
  };

  const node = (diagramId: Id, type: string, name: string, patch: Partial<ArchNode>, ports: PortSpec[] = []): Id => {
    const id = addNode(p, { diagramId, type, name, position: { x: 0, y: 0 }, patch, ports: [] });
    for (const [pn, dir, iface] of ports) addPort(p, id, { name: pn, direction: dir, interfaceId: IF(iface) });
    return id;
  };
  const ros = (diagramId: Id, name: string, technicalName: string, patch: Partial<ArchNode>, ports: PortSpec[]) =>
    node(diagramId, 'ros2.node', name, { technicalName, language: 'C++', ...patch }, ports);

  /** Connect, inside a diagram, every producer port to every consumer port of the same interface. */
  const autoConnect = (diagramId: Id) => {
    const nodes = new Set(getNodesInDiagram(p, diagramId).map((n) => n.id));
    const ports = Object.values(p.ports).filter((x) => nodes.has(x.nodeId) && x.interfaceId);
    for (const out of ports.filter((x) => x.direction !== 'in'))
      for (const inp of ports.filter((x) => x.direction !== 'out' && x.interfaceId === out.interfaceId && x.nodeId !== out.nodeId))
        connectPorts(p, { diagramId, sourcePortId: out.id, targetPortId: inp.id });
  };

  /** Expose interfaces on a subsystem's boundary and bind them to the internal producers/consumers. */
  const expose = (subsystemId: Id, inputs: string[], outputs: string[]) => {
    const dia = p.nodes[subsystemId].childDiagramId!;
    const inner = new Set(getNodesInDiagram(p, dia).map((n) => n.id));
    const mk = (iface: string, dir: PortDirection) => {
      const ifId = IF(iface);
      const bp = addPort(p, subsystemId, { name: iface.replace(/^\//, ''), direction: dir, interfaceId: ifId });
      const targets = Object.values(p.ports).filter(
        (x) => inner.has(x.nodeId) && x.interfaceId === ifId && (dir === 'in' ? x.direction !== 'out' : x.direction !== 'in'),
      );
      if (!targets.length) throw new Error(`No inner ${dir} port for ${iface} in ${p.nodes[subsystemId].name}`);
      for (const t of targets) bindBoundaryPort(p, { diagramId: dia, boundaryPortId: bp, innerPortId: t.id });
    };
    inputs.forEach((i) => mk(i, 'in'));
    outputs.forEach((o) => mk(o, 'out'));
  };

  const tidy = (diagramId: Id, gapX = 120) => {
    const layout = layeredLayout(p, diagramId, { gapX, gapY: 36 });
    Object.assign(p.diagrams[diagramId].layout, layout);
  };

  const subsystem = (name: string, technicalName: string, desc: string, responsibilities: string[]) => {
    const id = node(root, 'subsystem', name, { technicalName, shortDescription: desc, responsibilities, status: 'Approved', phase: 'MVP' });
    return { id, dia: ensureChildDiagram(p, id) };
  };

  // ───────────── Root subsystems ─────────────
  const HW = subsystem('Hardware Interface', 'hardware_interface', 'Sensor and actuator drivers, simulation and replay sources.', [
    'Expose every sensor as a ROS 2 topic with a documented frame and rate',
    'Translate /cmd_vel into platform-specific motor commands',
    'Provide equivalent simulation and replay sources with identical interfaces',
  ]);
  const SP = subsystem('Sensor Processing', 'sensor_processing', 'Per-sensor filtering, merging and odometry.', [
    'Point-cloud cropping, deskewing and merging',
    'IMU bias compensation and orientation',
    'Track odometry from encoder feedback',
  ]);
  const SF = subsystem('Sensor Fusion & Localization', 'localization', 'Local and global state estimation.', [
    'Provide a smooth local odometry (odom frame) for control',
    'Provide a globally consistent pose (map frame) using RTK GNSS',
    'Monitor localization quality and track slip',
  ]);
  const PM = subsystem('Perception & Mapping', 'perception', 'Row corridor detection, obstacles, maps and costmaps.', [
    'Detect tree-row corridor and row ends',
    'Detect obstacles and estimate traversability',
    'Build and serve orchard maps and costmaps',
  ]);
  const MN = subsystem('Mission & Navigation', 'navigation', 'Mission execution, coverage, planning and path following.', [
    'Execute block coverage missions row by row',
    'Plan headland turns and verify row entry',
    'Track paths using the Nav2 controller',
  ]);
  const MC = subsystem('Motion Control', 'motion_control', 'Command arbitration, smoothing and supervision.', [
    'Arbitrate between autonomous and teleoperation commands',
    'Limit acceleration and enforce collision monitoring',
    'Supervise motion and signal liveness to the independent safety system',
  ]);
  const MD = subsystem('Monitoring & Diagnostics', 'monitoring', 'Diagnostics aggregation, visualization and recording.', [
    'Aggregate diagnostics',
    'Visualize state for developers and operators',
    'Record field data to MCAP',
  ]);
  const SS = node(root, 'subsystem', 'Independent Safety System', {
    technicalName: 'independent_safety',
    shortDescription: 'Hardware safety chain independent of ROS 2 and the navigation computer.',
    description:
      'The independent safety system is **not** implemented in ROS 2. It is a separate safety controller with hardwired inputs ' +
      '(E-stop, protective scanner OSSDs, watchdog) that can remove motor torque regardless of software state.\n\n' +
      '> ROS 2, Nav2 and the perception stack provide **no certified functional safety**. Required performance levels and ' +
      'reaction times are TBD and must come from a formal risk assessment (e.g. ISO 12100 / ISO 13849 / ISO 18497).',
    responsibilities: ['Stop the machine on E-stop, protective-field violation, or software watchdog timeout', 'Mirror safety state read-only into ROS 2'],
    status: 'Proposed',
    phase: 'MVP',
    tags: ['safety'],
    style: { color: 'red' },
  });
  const SSd = ensureChildDiagram(p, SS);
  const OP = node(root, 'external', 'Operator Interface', {
    technicalName: 'operator_ui',
    shortDescription: 'Field tablet / remote operator console (outside system scope).',
    tags: ['external'],
  }, [['start_mission', 'in', '/mission/start']]);

  // ───────────── Hardware Interface ─────────────
  const real = { profileIds: [REAL] };
  const sim = { profileIds: [SIM] };
  const replay = { profileIds: [REPLAY] };
  ros(HW.dia, 'LiDAR Driver (front)', 'lidar_front_driver', { ...real, technologies: ['Vendor ROS 2 driver (TBD)'], fields: { package: 'TBD vendor driver', namespace: '/lidar/front' } }, [
    ['ethernet', 'in', 'hw/lidar_ethernet'],
    ['points', 'out', '/lidar/front/points'],
    ['diagnostics', 'out', '/diagnostics'],
  ]);
  node(HW.dia, 'sensor', 'Front 3D LiDAR', { ...real, shortDescription: 'Physical LiDAR. Model TBD.', fields: { vendor: 'TBD', frame: 'lidar_front', rate: '10 Hz' } }, [
    ['ethernet', 'out', 'hw/lidar_ethernet'],
  ]);
  ros(HW.dia, 'LiDAR Driver (rear, optional)', 'lidar_rear_driver', { ...real, phase: 'Optional', tags: ['optional'] }, [['points', 'out', '/lidar/rear/points']]);
  ros(HW.dia, 'IMU Driver', 'imu_driver', { ...real, fields: { package: 'TBD vendor driver' } }, [['imu', 'out', '/imu/data_raw']]);
  ros(HW.dia, 'RTK GNSS Driver', 'gnss_driver', { ...real, technologies: ['ublox_dgnss (candidate)'], validationStatus: 'Candidate' }, [
    ['fix', 'out', '/gnss/fix'],
    ['status', 'out', '/gnss/status'],
  ]);
  ros(HW.dia, 'Track Encoder Feedback', 'track_feedback', { ...real, shortDescription: 'Reads track encoder speeds from the motor drives.' }, [['feedback', 'out', '/tracks/feedback']]);
  ros(HW.dia, 'Stereo Camera Driver', 'stereo_camera_driver', { ...real }, [
    ['left', 'out', '/stereo/left/image_raw'],
    ['right', 'out', '/stereo/right/image_raw'],
  ]);
  ros(HW.dia, 'Radar Driver (optional)', 'radar_driver', { ...real, phase: 'Optional', tags: ['optional'] }, [['targets', 'out', '/radar/targets']]);
  ros(HW.dia, 'Inclinometer (optional)', 'inclinometer_driver', { ...real, phase: 'Optional', tags: ['optional'] }, [['data', 'out', '/inclinometer/data']]);
  const motor = ros(HW.dia, 'Generic Motor Control', 'motor_control', {
    ...real,
    shortDescription: 'Converts /cmd_vel to track speed setpoints. Machine controller and motors not finalized.',
    limitations: 'Motor controller, protocol and kinematic parameters are TBD.',
    failureBehavior: 'Command timeout (> deadline) → zero speed setpoints.',
  }, [
    ['cmd_vel', 'in', '/cmd_vel'],
    ['motor_bus', 'out', 'hw/motor_bus'],
    ['diagnostics', 'out', '/diagnostics'],
  ]);
  node(HW.dia, 'hardware', 'Motor Drives', { ...real, shortDescription: 'Track motor drives with STO input. Model TBD.', fields: { vendor: 'TBD', bus: 'CAN (TBD)' } }, [
    ['commands', 'in', 'hw/motor_bus'],
    ['sto', 'in', 'safety/motor_inhibit'],
  ]);
  ros(HW.dia, 'Simulated Motor Control', 'sim_motor_control', { ...sim, technologies: ['gz_ros2_control (candidate)'], validationStatus: 'Candidate' }, [
    ['cmd_vel', 'in', '/cmd_vel'],
    ['feedback', 'out', '/tracks/feedback'],
  ]);
  node(HW.dia, 'external', 'Gazebo Sensor Simulation + ros_gz_bridge', {
    ...sim,
    technicalName: 'ros_gz_bridge',
    technologies: ['Gazebo (gz-sim)', 'ros_gz_bridge'],
    shortDescription: 'Simulated LiDAR, IMU, GNSS and cameras bridged to the same ROS 2 topics as the real drivers.',
  }, [
    ['lidar_front', 'out', '/lidar/front/points'],
    ['imu', 'out', '/imu/data_raw'],
    ['gnss', 'out', '/gnss/fix'],
    ['gnss_status', 'out', '/gnss/status'],
    ['stereo_left', 'out', '/stereo/left/image_raw'],
    ['stereo_right', 'out', '/stereo/right/image_raw'],
  ]);
  node(HW.dia, 'software', 'rosbag2 Player (MCAP)', { ...replay, technicalName: 'ros2 bag play', technologies: ['rosbag2', 'MCAP'] }, [
    ['lidar_front', 'out', '/lidar/front/points'],
    ['lidar_rear', 'out', '/lidar/rear/points'],
    ['imu', 'out', '/imu/data_raw'],
    ['gnss', 'out', '/gnss/fix'],
    ['gnss_status', 'out', '/gnss/status'],
    ['tracks', 'out', '/tracks/feedback'],
    ['stereo_left', 'out', '/stereo/left/image_raw'],
    ['stereo_right', 'out', '/stereo/right/image_raw'],
  ]);
  ros(HW.dia, 'Robot State Publisher', 'robot_state_publisher', { technologies: ['URDF/xacro'], fields: { package: 'robot_state_publisher' } }, [['tf_static', 'out', '/tf_static']]);
  autoConnect(HW.dia);
  expose(HW.id, ['/cmd_vel', 'safety/motor_inhibit'], [
    '/lidar/front/points',
    '/lidar/rear/points',
    '/imu/data_raw',
    '/gnss/fix',
    '/gnss/status',
    '/tracks/feedback',
    '/stereo/left/image_raw',
    '/stereo/right/image_raw',
    '/tf_static',
    '/diagnostics',
  ]);
  tidy(HW.dia);

  // ───────────── Sensor Processing ─────────────
  ros(SP.dia, 'Multi-LiDAR Fusion', 'pointcloud_merger', { technologies: ['pcl_ros'], algorithms: ['Rigid transform to base_link', 'Timestamp alignment'] }, [
    ['front', 'in', '/lidar/front/points'],
    ['rear', 'in', '/lidar/rear/points'],
    ['merged', 'out', '/lidar/merged/points'],
  ]);
  ros(SP.dia, 'Point-Cloud Preprocessing', 'pointcloud_preprocessor', { algorithms: ['Crop box', 'Motion deskew (IMU)', 'Voxel grid downsampling', 'Ground/outlier removal'] }, [
    ['merged', 'in', '/lidar/merged/points'],
    ['imu', 'in', '/imu/data'],
    ['filtered', 'out', '/lidar/filtered/points'],
  ]);
  ros(SP.dia, 'IMU Preprocessing', 'imu_filter', { technologies: ['imu_filter_madgwick (candidate)'], validationStatus: 'Candidate', algorithms: ['Gyro bias estimation', 'Madgwick orientation filter'] }, [
    ['raw', 'in', '/imu/data_raw'],
    ['imu', 'out', '/imu/data'],
  ]);
  ros(SP.dia, 'Track Odometry', 'track_odometry', { algorithms: ['Differential (skid-steer) kinematics', 'Empirical slip compensation'], limitations: 'Track slip in wet grass degrades heading.' }, [
    ['feedback', 'in', '/tracks/feedback'],
    ['odom', 'out', '/odometry/track'],
  ]);
  ros(SP.dia, 'Stereo Processing', 'stereo_image_proc', { technologies: ['stereo_image_proc'], algorithms: ['Rectification', 'Semi-global block matching'] }, [
    ['left', 'in', '/stereo/left/image_raw'],
    ['right', 'in', '/stereo/right/image_raw'],
    ['points', 'out', '/stereo/points'],
  ]);
  autoConnect(SP.dia);
  expose(SP.id, ['/lidar/front/points', '/lidar/rear/points', '/imu/data_raw', '/tracks/feedback', '/stereo/left/image_raw', '/stereo/right/image_raw'], [
    '/lidar/filtered/points',
    '/imu/data',
    '/odometry/track',
    '/stereo/points',
  ]);
  tidy(SP.dia);

  // ───────────── Sensor Fusion & Localization ─────────────
  ros(SF.dia, 'LiDAR Odometry', 'lidar_odometry', {
    technologies: ['KISS-ICP (candidate)', 'RKO-LIO (candidate)', 'GLIM CPU (candidate)'],
    validationStatus: 'Candidate',
    algorithms: ['Point-to-point ICP with adaptive threshold'],
    description: 'Candidate implementations are under evaluation on recorded orchard data. **No final decision.**',
  }, [
    ['points', 'in', '/lidar/filtered/points'],
    ['imu', 'in', '/imu/data'],
    ['odom', 'out', '/odometry/lidar'],
  ]);
  const localEkf = ros(SF.dia, 'Local EKF', 'ekf_local', {
    shortDescription: 'Fuses LiDAR odometry, track odometry and IMU into a continuous odom-frame estimate.',
    technologies: ['robot_localization', 'Extended Kalman Filter', 'tf2'],
    algorithms: ['Extended Kalman Filter (15-state, omnidirectional motion model)'],
    validationStatus: 'Candidate',
    status: 'In development',
    fields: { package: 'robot_localization', executable: 'ekf_node', frequency: '30 Hz', lifecycle: 'unmanaged', tfDependencies: ['base_link→imu_link', 'odom→base_link'] },
    failureBehavior: 'Sensor timeout → continues prediction with growing covariance; quality monitor raises a warning.',
  }, [
    ['odom_lidar', 'in', '/odometry/lidar'],
    ['odom_track', 'in', '/odometry/track'],
    ['imu', 'in', '/imu/data'],
    ['odometry', 'out', '/odometry/local'],
    ['tf', 'out', '/tf'],
  ]);
  ros(SF.dia, 'GNSS Coordinate Transformation', 'navsat_transform', {
    technologies: ['robot_localization', 'navsat_transform_node'],
    algorithms: ['WGS84 → UTM → map transform'],
    fields: { package: 'robot_localization', executable: 'navsat_transform_node' },
  }, [
    ['fix', 'in', '/gnss/fix'],
    ['imu', 'in', '/imu/data'],
    ['odom_global', 'in', '/odometry/global'],
    ['odom_gnss', 'out', '/odometry/gnss'],
    ['set_datum', 'out', '/localization/set_datum'],
  ]);
  ros(SF.dia, 'Global EKF', 'ekf_global', {
    technologies: ['robot_localization', 'Extended Kalman Filter'],
    algorithms: ['Extended Kalman Filter (map frame)'],
    fields: { package: 'robot_localization', executable: 'ekf_node', frequency: '10 Hz' },
  }, [
    ['odom_lidar', 'in', '/odometry/lidar'],
    ['odom_track', 'in', '/odometry/track'],
    ['imu', 'in', '/imu/data'],
    ['odom_gnss', 'in', '/odometry/gnss'],
    ['odometry', 'out', '/odometry/global'],
    ['tf', 'out', '/tf'],
  ]);
  ros(SF.dia, 'Localization Quality Monitoring', 'localization_monitor', { algorithms: ['Covariance thresholds', 'Local/global consistency check'], language: 'Python' }, [
    ['local', 'in', '/odometry/local'],
    ['global', 'in', '/odometry/global'],
    ['gnss_status', 'in', '/gnss/status'],
    ['slip', 'in', '/tracks/slip'],
    ['quality', 'out', '/localization/quality'],
    ['diagnostics', 'out', '/diagnostics'],
  ]);
  ros(SF.dia, 'Track Slip Estimation', 'track_slip_estimator', { algorithms: ['Compare track odometry with LiDAR odometry'], language: 'Python', phase: 'Phase 2' }, [
    ['odom_track', 'in', '/odometry/track'],
    ['odom_lidar', 'in', '/odometry/lidar'],
    ['slip', 'out', '/tracks/slip'],
  ]);
  autoConnect(SF.dia);
  expose(SF.id, ['/lidar/filtered/points', '/imu/data', '/odometry/track', '/gnss/fix', '/gnss/status'], [
    '/odometry/local',
    '/odometry/global',
    '/localization/quality',
    '/tf',
    '/localization/set_datum',
    '/diagnostics',
  ]);
  tidy(SF.dia);

  // Local EKF internals (level 3)
  const ekfDia = ensureChildDiagram(p, localEkf);
  node(ekfDia, 'dataProcessing', 'Measurement Validation', { algorithms: ['Timestamp ordering', 'Mahalanobis rejection threshold', 'Sensor timeout detection'] }, [
    ['odom_lidar', 'in', '/odometry/lidar'],
    ['odom_track', 'in', '/odometry/track'],
    ['imu', 'in', '/imu/data'],
    ['measurements', 'out', 'ekf/validated_measurements'],
  ]);
  node(ekfDia, 'storage', 'Covariance Configuration', { shortDescription: 'Process noise Q, initial covariance P0, per-sensor fusion masks.', technologies: ['ROS 2 parameters (YAML)'] }, [
    ['covariances', 'out', 'ekf/noise_covariances'],
  ]);
  const ekfCore = node(ekfDia, 'algorithm', 'Extended Kalman Filter', {
    shortDescription: 'Predict / update cycle on a 15-dimensional state.',
    algorithms: ['EKF prediction (omnidirectional kinematic model)', 'EKF measurement update'],
    description: 'State: position, orientation (RPY), linear/angular velocity, linear acceleration.\n\nPrediction uses the kinematic model with process noise Q; each measurement performs a partial update according to its fusion mask.',
  }, [
    ['measurements', 'in', 'ekf/validated_measurements'],
    ['covariances', 'in', 'ekf/noise_covariances'],
    ['state', 'out', 'ekf/state_estimate'],
  ]);
  node(ekfDia, 'software', 'Odometry Output', { shortDescription: 'Publishes nav_msgs/Odometry and odom→base_link.' }, [
    ['state', 'in', 'ekf/state_estimate'],
    ['odometry', 'out', '/odometry/local'],
    ['tf', 'out', '/tf'],
  ]);
  autoConnect(ekfDia);
  const bindExisting = (ownerId: Id, dia: Id) => {
    for (const bp of Object.values(p.ports).filter((x) => x.nodeId === ownerId)) {
      const inner = new Set(getNodesInDiagram(p, dia).map((n) => n.id));
      for (const ip of Object.values(p.ports).filter((x) => inner.has(x.nodeId) && x.interfaceId === bp.interfaceId && (bp.direction === 'in' ? x.direction !== 'out' : x.direction !== 'in')))
        bindBoundaryPort(p, { diagramId: dia, boundaryPortId: bp.id, innerPortId: ip.id });
    }
  };
  bindExisting(localEkf, ekfDia);
  tidy(ekfDia, 140);

  // Extended Kalman Filter internals (level 4)
  const coreDia = ensureChildDiagram(p, ekfCore);
  node(coreDia, 'software', 'State Management', { shortDescription: 'Holds x̂, P; publishes posterior estimate.' }, [
    ['posterior', 'in', 'ekf/posterior_state'],
    ['state', 'out', 'ekf/state_estimate'],
  ]);
  node(coreDia, 'algorithm', 'Prediction Step', { algorithms: ['x̂⁻ = f(x̂, Δt)', 'P⁻ = F P Fᵀ + Q'] }, [
    ['covariances', 'in', 'ekf/noise_covariances'],
    ['predicted', 'out', 'ekf/predicted_state'],
  ]);
  const update = node(coreDia, 'algorithm', 'Measurement Update', { algorithms: ['Innovation, gating, Kalman gain, correction'] }, [
    ['predicted', 'in', 'ekf/predicted_state'],
    ['measurements', 'in', 'ekf/validated_measurements'],
    ['posterior', 'out', 'ekf/posterior_state'],
  ]);
  autoConnect(coreDia);
  bindExisting(ekfCore, coreDia);
  tidy(coreDia, 140);

  // Measurement Update internals (level 5)
  const updDia = ensureChildDiagram(p, update);
  node(updDia, 'algorithm', 'Innovation Computation', { algorithms: ['y = z − h(x̂⁻)', 'S = H P⁻ Hᵀ + R'] }, [
    ['predicted', 'in', 'ekf/predicted_state'],
    ['measurements', 'in', 'ekf/validated_measurements'],
    ['innovation', 'out', 'ekf/innovation'],
  ]);
  node(updDia, 'decision', 'Mahalanobis Gating', { shortDescription: 'Reject if yᵀ S⁻¹ y > threshold' }, [
    ['innovation', 'in', 'ekf/innovation'],
    ['accepted', 'out', 'ekf/gated_innovation'],
  ]);
  node(updDia, 'algorithm', 'Kalman Gain Computation', { algorithms: ['K = P⁻ Hᵀ S⁻¹'] }, [
    ['gated', 'in', 'ekf/gated_innovation'],
    ['gain', 'out', 'ekf/kalman_gain'],
  ]);
  node(updDia, 'algorithm', 'State Correction', { algorithms: ['x̂⁺ = x̂⁻ + K y', 'P⁺ = (I − K H) P⁻ (Joseph form)'] }, [
    ['gain', 'in', 'ekf/kalman_gain'],
    ['posterior', 'out', 'ekf/posterior_state'],
  ]);
  autoConnect(updDia);
  bindExisting(update, updDia);
  tidy(updDia, 140);

  // ───────────── Perception & Mapping ─────────────
  ros(PM.dia, 'Corridor Detection', 'corridor_detector', { algorithms: ['RANSAC line fitting on trunk clusters'], validationStatus: 'Candidate' }, [
    ['points', 'in', '/lidar/filtered/points'],
    ['corridor', 'out', '/perception/corridor'],
  ]);
  ros(PM.dia, 'Row-End Detection', 'row_end_detector', { algorithms: ['Trunk density drop detection'] }, [
    ['points', 'in', '/lidar/filtered/points'],
    ['odom', 'in', '/odometry/local'],
    ['row_end', 'out', '/perception/row_end'],
  ]);
  ros(PM.dia, 'Obstacle Detection', 'obstacle_detector', {
    algorithms: ['Euclidean clustering', 'Stereo/LiDAR association'],
    description: 'Ordinary perception — **not** a safety function. Protective stopping is handled by the Independent Safety System.',
  }, [
    ['points', 'in', '/lidar/filtered/points'],
    ['stereo', 'in', '/stereo/points'],
    ['obstacles', 'out', '/perception/obstacles'],
  ]);
  ros(PM.dia, 'Traversability Estimation', 'traversability', { algorithms: ['Slope and roughness grid'], phase: 'Phase 2' }, [
    ['points', 'in', '/lidar/filtered/points'],
    ['stereo', 'in', '/stereo/points'],
    ['grid', 'out', '/perception/traversability'],
  ]);
  ros(PM.dia, 'SLAM', 'slam', { technologies: ['slam_toolbox (candidate)', 'GLIM (candidate)'], validationStatus: 'Candidate', phase: 'Phase 2' }, [
    ['points', 'in', '/lidar/filtered/points'],
    ['odom', 'in', '/odometry/local'],
    ['tf', 'in', '/tf'],
    ['map', 'out', '/slam/map'],
  ]);
  ros(PM.dia, 'Map Server', 'map_server', { technologies: ['nav2_map_server'], fields: { package: 'nav2_map_server', lifecycle: 'managed (lifecycle node)' } }, [
    ['map', 'out', '/map'],
    ['load_map', 'out', '/map_server/load_map'],
  ]);
  ros(PM.dia, 'Global Costmap', 'global_costmap', { technologies: ['nav2_costmap_2d'], fields: { package: 'nav2_costmap_2d', lifecycle: 'managed (lifecycle node)' } }, [
    ['map', 'in', '/map'],
    ['obstacles', 'in', '/perception/obstacles'],
    ['costmap', 'out', '/global_costmap/costmap'],
  ]);
  ros(PM.dia, 'Local Costmap', 'local_costmap', { technologies: ['nav2_costmap_2d'], fields: { package: 'nav2_costmap_2d', lifecycle: 'managed (lifecycle node)' } }, [
    ['obstacles', 'in', '/perception/obstacles'],
    ['traversability', 'in', '/perception/traversability'],
    ['odom', 'in', '/odometry/local'],
    ['costmap', 'out', '/local_costmap/costmap'],
  ]);
  node(PM.dia, 'storage', 'Orchard Map Repository', { shortDescription: 'Saved maps per orchard block (YAML + PGM), written by the map saver.', technologies: ['File storage', 'nav2_map_server map_saver'] }, [
    ['slam_map', 'in', '/slam/map'],
  ]);
  autoConnect(PM.dia);
  expose(PM.id, ['/lidar/filtered/points', '/stereo/points', '/odometry/local', '/tf'], [
    '/perception/corridor',
    '/perception/row_end',
    '/perception/obstacles',
    '/map',
    '/global_costmap/costmap',
    '/local_costmap/costmap',
    '/map_server/load_map',
  ]);
  tidy(PM.dia);

  // ───────────── Mission & Navigation ─────────────
  ros(MN.dia, 'Mission Manager', 'mission_manager', {
    language: 'Python',
    algorithms: ['Hierarchical state machine'],
    technologies: ['BehaviorTree.CPP (candidate)'],
    fields: { lifecycle: 'managed (lifecycle node)' },
  }, [
    ['start', 'out', '/mission/start'],
    ['plan', 'in', 'mission/coverage_plan'],
    ['odom_global', 'in', '/odometry/global'],
    ['set_datum', 'in', '/localization/set_datum'],
    ['load_map', 'in', '/map_server/load_map'],
    ['compute_path', 'in', '/compute_path_to_pose'],
    ['execute_row', 'in', '/execute_row'],
    ['row_entry_ok', 'in', '/mission/row_entry_ok'],
    ['loc_quality', 'in', '/localization/quality'],
  ]);
  node(MN.dia, 'algorithm', 'Coverage Planning', { algorithms: ['Boustrophedon row ordering'], phase: 'Phase 2' }, [['plan', 'out', 'mission/coverage_plan']]);
  ros(MN.dia, 'Row Path Generation', 'row_path_generator', { algorithms: ['Corridor centerline extraction', 'Spline smoothing'] }, [
    ['corridor', 'in', '/perception/corridor'],
    ['path', 'out', '/plan/row'],
  ]);
  ros(MN.dia, 'Global Path Planning', 'planner_server', { technologies: ['Nav2 planner_server', 'Smac Hybrid-A* (candidate)'], fields: { package: 'nav2_planner', lifecycle: 'managed (lifecycle node)' } }, [
    ['costmap', 'in', '/global_costmap/costmap'],
    ['compute_path', 'out', '/compute_path_to_pose'],
  ]);
  ros(MN.dia, 'Headland Turn Planning', 'headland_planner', { algorithms: ['Dubins / Reeds-Shepp turns with track constraints'], validationStatus: 'Candidate' }, [
    ['row_end', 'in', '/perception/row_end'],
    ['odom_global', 'in', '/odometry/global'],
    ['path', 'out', '/plan/headland'],
  ]);
  ros(MN.dia, 'Row Entry Verification', 'row_entry_verifier', { algorithms: ['Heading/offset check against corridor'] }, [
    ['corridor', 'in', '/perception/corridor'],
    ['odom', 'in', '/odometry/local'],
    ['ok', 'out', '/mission/row_entry_ok'],
  ]);
  ros(MN.dia, 'Path Following', 'row_follower', { shortDescription: 'Executes rows and headland turns by delegating to the Nav2 controller.' }, [
    ['execute_row', 'out', '/execute_row'],
    ['row_path', 'in', '/plan/row'],
    ['headland_path', 'in', '/plan/headland'],
    ['follow_path', 'in', '/follow_path'],
  ]);
  ros(MN.dia, 'Nav2 Controller', 'controller_server', {
    technologies: ['Nav2 controller_server', 'Regulated Pure Pursuit (candidate)', 'MPPI (candidate)'],
    validationStatus: 'Candidate',
    fields: { package: 'nav2_controller', lifecycle: 'managed (lifecycle node)', frequency: '20 Hz', tfDependencies: ['odom→base_link'] },
  }, [
    ['follow_path', 'out', '/follow_path'],
    ['odom', 'in', '/odometry/local'],
    ['costmap', 'in', '/local_costmap/costmap'],
    ['tf', 'in', '/tf'],
    ['cmd_vel', 'out', '/cmd_vel/nav'],
  ]);
  autoConnect(MN.dia);
  expose(MN.id, ['/odometry/local', '/odometry/global', '/localization/quality', '/perception/corridor', '/perception/row_end', '/global_costmap/costmap', '/local_costmap/costmap', '/tf', '/localization/set_datum', '/map_server/load_map'], [
    '/cmd_vel/nav',
    '/mission/start',
  ]);
  tidy(MN.dia);

  // ───────────── Motion Control ─────────────
  node(MC.dia, 'external', 'Teleoperation Input', { shortDescription: 'Joystick / remote control. Device TBD.', tags: ['external', 'TBD'] }, [['cmd_vel', 'out', '/cmd_vel/teleop']]);
  ros(MC.dia, 'Command Multiplexer', 'twist_mux', { technologies: ['twist_mux'], fields: { package: 'twist_mux' } }, [
    ['nav', 'in', '/cmd_vel/nav'],
    ['teleop', 'in', '/cmd_vel/teleop'],
    ['out', 'out', '/cmd_vel/mux'],
  ]);
  ros(MC.dia, 'Velocity Smoothing', 'velocity_smoother', { technologies: ['nav2_velocity_smoother'] }, [
    ['cmd_in', 'in', '/cmd_vel/mux'],
    ['odom', 'in', '/odometry/local'],
    ['cmd_out', 'out', '/cmd_vel/smoothed'],
  ]);
  ros(MC.dia, 'Collision Monitoring', 'collision_monitor', {
    technologies: ['nav2_collision_monitor'],
    description: 'Software slow-down/stop zones. **Not a certified safety function**; complements the independent safety system.',
  }, [
    ['cmd_in', 'in', '/cmd_vel/smoothed'],
    ['obstacles', 'in', '/perception/obstacles'],
    ['cmd_out', 'out', '/cmd_vel/safe'],
  ]);
  ros(MC.dia, 'Motion Supervision', 'motion_supervisor', {
    algorithms: ['Command timeout', 'Speed/slope envelope check'],
    failureBehavior: 'On any fault: publish zero command and stop toggling the safety heartbeat.',
  }, [
    ['cmd_in', 'in', '/cmd_vel/safe'],
    ['safety_status', 'in', '/safety/status'],
    ['odom', 'in', '/odometry/local'],
    ['cmd_out', 'out', '/cmd_vel/supervised'],
    ['diagnostics', 'out', '/diagnostics'],
    ['heartbeat', 'out', 'safety/heartbeat'],
  ]);
  node(MC.dia, 'interface', 'Generic Motor-Control Interface', {
    shortDescription: 'Platform-neutral contract: TwistStamped in base_link, deadline 100 ms. Machine controller TBD.',
    tags: ['TBD'],
  }, [
    ['cmd_in', 'in', '/cmd_vel/supervised'],
    ['cmd_vel', 'out', '/cmd_vel'],
  ]);
  autoConnect(MC.dia);
  expose(MC.id, ['/cmd_vel/nav', '/perception/obstacles', '/odometry/local', '/safety/status'], ['/cmd_vel', '/diagnostics', 'safety/heartbeat']);
  tidy(MC.dia);

  // ───────────── Monitoring & Diagnostics ─────────────
  ros(MD.dia, 'ROS 2 Diagnostics Aggregator', 'diagnostic_aggregator', { technologies: ['diagnostic_aggregator'] }, [
    ['in', 'in', '/diagnostics'],
    ['agg', 'out', '/diagnostics_agg'],
  ]);
  node(MD.dia, 'software', 'RViz2', { technologies: ['RViz2'], tags: ['tooling'] }, [
    ['diagnostics', 'in', '/diagnostics_agg'],
    ['odom', 'in', '/odometry/global'],
    ['map', 'in', '/map'],
    ['tf', 'in', '/tf'],
    ['tf_static', 'in', '/tf_static'],
  ]);
  node(MD.dia, 'software', 'PlotJuggler', { technologies: ['PlotJuggler'], tags: ['tooling'] }, [
    ['local', 'in', '/odometry/local'],
    ['global', 'in', '/odometry/global'],
  ]);
  node(MD.dia, 'software', 'rosbag2 Recorder', { technologies: ['rosbag2', 'MCAP'], technicalName: 'ros2 bag record' }, [
    ['diagnostics', 'in', '/diagnostics'],
    ['local', 'in', '/odometry/local'],
    ['global', 'in', '/odometry/global'],
    ['tf', 'in', '/tf'],
    ['mcap', 'out', 'rosbag2/mcap_stream'],
  ]);
  node(MD.dia, 'storage', 'MCAP Recording Storage', { technologies: ['MCAP'], shortDescription: 'On-robot SSD; offloaded after each run.' }, [['mcap', 'in', 'rosbag2/mcap_stream']]);
  autoConnect(MD.dia);
  expose(MD.id, ['/diagnostics', '/odometry/local', '/odometry/global', '/map', '/tf', '/tf_static'], []);
  tidy(MD.dia);

  // ───────────── Independent Safety System ─────────────
  node(SSd, 'hardware', 'Emergency Stop', { shortDescription: 'Mushroom buttons on the machine and wireless E-stop.', tags: ['safety'] }, [['chain', 'out', 'safety/estop_chain']]);
  node(SSd, 'sensor', 'Protective Obstacle Detection', {
    shortDescription: 'Safety-rated laser scanner with protective fields. Model TBD.',
    description: 'Independent of the ROS 2 perception stack. Fields configured in the scanner, not by ROS.',
    tags: ['safety', 'TBD'],
  }, [['field', 'out', 'safety/protective_field']]);
  node(SSd, 'hardware', 'Hardware Watchdog', { shortDescription: 'Monitors the heartbeat from the navigation computer.', tags: ['safety'] }, [
    ['heartbeat', 'in', 'safety/heartbeat'],
    ['ok', 'out', 'safety/watchdog_ok'],
  ]);
  node(SSd, 'controller', 'Independent Safety Controller', {
    shortDescription: 'Safety PLC / relay (TBD). Combines all safety inputs.',
    limitations: 'Required performance level TBD — pending risk assessment.',
    tags: ['safety', 'TBD'],
  }, [
    ['estop', 'in', 'safety/estop_chain'],
    ['field', 'in', 'safety/protective_field'],
    ['watchdog', 'in', 'safety/watchdog_ok'],
    ['inhibit', 'out', 'safety/motor_inhibit'],
    ['status', 'out', '/safety/status'],
  ]);
  node(SSd, 'hardware', 'Motor Inhibit', { shortDescription: 'STO / main contactor actuation.', tags: ['safety'] }, [
    ['in', 'in', 'safety/motor_inhibit'],
    ['out', 'out', 'safety/motor_inhibit'],
  ]);
  // Controller → Motor Inhibit relay; the relay's output is the subsystem's public inhibit signal.
  autoConnect(SSd);
  const ssIn = addPort(p, SS, { name: 'heartbeat', direction: 'in', interfaceId: IF('safety/heartbeat') });
  const ssOut = addPort(p, SS, { name: 'motor_inhibit', direction: 'out', interfaceId: IF('safety/motor_inhibit') });
  const ssStatus = addPort(p, SS, { name: 'safety/status', direction: 'out', interfaceId: IF('/safety/status') });
  const portOf = (nodeName: string, portName: string) =>
    Object.values(p.ports).find((x) => p.nodes[x.nodeId]?.name === nodeName && x.name === portName)!.id;
  bindBoundaryPort(p, { diagramId: SSd, boundaryPortId: ssIn, innerPortId: portOf('Hardware Watchdog', 'heartbeat') });
  bindBoundaryPort(p, { diagramId: SSd, boundaryPortId: ssOut, innerPortId: portOf('Motor Inhibit', 'out') });
  bindBoundaryPort(p, { diagramId: SSd, boundaryPortId: ssStatus, innerPortId: portOf('Independent Safety Controller', 'status') });
  tidy(SSd);

  // ───────────── Root wiring and layout ─────────────
  autoConnect(root);
  const place: Array<[Id, number, number]> = [
    [HW.id, 0, 0],
    [SP.id, 420, 0],
    [SF.id, 840, 0],
    [PM.id, 840, 420],
    [MN.id, 1260, 0],
    [MC.id, 1680, 120],
    [MD.id, 1260, 560],
    [OP, 1680, -120],
    [SS, 1680, 600],
  ];
  for (const [id, x, y] of place) {
    const l = p.diagrams[root].layout[id];
    l.x = x;
    l.y = y;
    l.width = 240;
    l.height = requiredNodeHeight(p, id);
  }
  for (const dia of Object.values(p.diagrams)) {
    for (const nid of Object.keys(dia.layout)) dia.layout[nid].height = Math.max(dia.layout[nid].height, requiredNodeHeight(p, nid));
    dia.boundaryLayout = {};
    layoutBoundaryPorts(p, dia.id);
  }

  // ───────────── Parameters ─────────────
  const prm = (owner: Id, name: string, patch: Partial<Parameters<typeof addParameter>[2]>) => addParameter(p, owner, { name, ...patch });
  prm(localEkf, 'frequency', { dataType: 'double', defaultValue: '30.0', designValue: '30.0', units: 'Hz', range: '10–100', description: 'Filter output rate.' });
  prm(localEkf, 'two_d_mode', { dataType: 'bool', defaultValue: 'false', designValue: 'false', description: 'Orchard terrain is sloped; full 3D state retained.' });
  prm(localEkf, 'sensor_timeout', { dataType: 'double', defaultValue: '0.1', designValue: '0.2', units: 's', description: 'Prediction-only threshold.' });
  prm(localEkf, 'process_noise_covariance', { dataType: 'double[225]', tbd: true, description: 'To be tuned on recorded orchard data.' });
  prm(localEkf, 'use_sim_time', { dataType: 'bool', defaultValue: 'false', designValue: 'false', mutable: false, profileValues: { [SIM]: 'true', [REPLAY]: 'true' } });
  prm(motor, 'max_linear_velocity', { dataType: 'double', designValue: '1.2', units: 'm/s', range: '0–2.0', mutable: true, profileValues: { [SIM]: '1.5' } });
  prm(motor, 'track_separation', { dataType: 'double', units: 'm', tbd: true, description: 'Depends on final chassis.' });
  prm(motor, 'command_timeout', { dataType: 'double', designValue: '0.1', units: 's' });

  // ───────────── TF tree ─────────────
  const nodeByTech = (t: string) => Object.values(p.nodes).find((n) => n.technicalName === t)?.id ?? null;
  addTfRelation(p, { parentFrame: 'map', childFrame: 'odom', isStatic: false, publisherNodeId: nodeByTech('ekf_global'), description: 'Global drift correction.' });
  addTfRelation(p, { parentFrame: 'odom', childFrame: 'base_link', isStatic: false, publisherNodeId: localEkf, description: 'Continuous local motion.' });
  const rsp = nodeByTech('robot_state_publisher');
  addTfRelation(p, { parentFrame: 'base_link', childFrame: 'lidar_front', publisherNodeId: rsp, translation: '[1.10, 0.00, 1.20] (TBD)', rotation: '[0, 0, 0]', calibrationRef: 'Extrinsic calibration TBD' });
  addTfRelation(p, { parentFrame: 'base_link', childFrame: 'lidar_rear', publisherNodeId: rsp, translation: 'TBD', rotation: '[0, 0, π]' });
  addTfRelation(p, { parentFrame: 'base_link', childFrame: 'imu_link', publisherNodeId: rsp, translation: '[0.00, 0.00, 0.40]', rotation: '[0, 0, 0]' });
  addTfRelation(p, { parentFrame: 'base_link', childFrame: 'gnss_antenna', publisherNodeId: rsp, translation: '[0.30, 0.00, 1.60] (TBD)' });
  addTfRelation(p, { parentFrame: 'base_link', childFrame: 'stereo_camera', publisherNodeId: rsp, translation: 'TBD', calibrationRef: 'Stereo extrinsics TBD' });

  p.metadata.updatedAt = now;
  p.metadata.createdAt = now;
  return p;
}
