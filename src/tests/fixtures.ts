import { produce } from 'immer';
import type { ArchitectureProject } from '@/domain/models/types';
import { createEmptyProject } from '@/domain/models/factories';
import { createSequentialIdFactory } from '@/domain/models/ids';
import { withIdFactory } from '@/domain/operations/operations';

/** Fresh empty project with deterministic ids. */
export function emptyProject(name = 'Test Project'): ArchitectureProject {
  return createEmptyProject(name, { idFn: createSequentialIdFactory('t'), now: '2026-01-01T00:00:00.000Z' });
}

/** Apply domain operations immutably with deterministic ids (like the store does). */
let seedCounter = 0;
export function apply<T>(p: ArchitectureProject, fn: (d: ArchitectureProject) => T, seed = `s${++seedCounter}x`): { project: ArchitectureProject; result: T } {
  let result!: T;
  const ids = createSequentialIdFactory(seed);
  const project = produce(p, (d) => {
    result = withIdFactory(ids, () => fn(d as ArchitectureProject));
  });
  return { project, result };
}
