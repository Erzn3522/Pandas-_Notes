import { registerGenericPack } from './generic';
import { registerRos2Pack } from './ros2';
import './ros2/validation';

let registered = false;

/** Register all built-in template packs. Idempotent; call once at startup (and in tests). */
export function registerBuiltinPacks(): void {
  if (registered) return;
  registered = true;
  registerGenericPack();
  registerRos2Pack();
}

registerBuiltinPacks();

export const BUILTIN_PACKS = [
  { id: 'generic', label: 'Generic architecture' },
  { id: 'ros2', label: 'ROS 2' },
];
