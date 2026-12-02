import type { ArchitectureProject } from '@/domain/models/types';
import { stableStringify } from '../common';

/** Complete, editable, portable project file. Keys are sorted for Git-friendly diffs. */
export function exportProjectJson(p: ArchitectureProject): string {
  return stableStringify(p);
}
