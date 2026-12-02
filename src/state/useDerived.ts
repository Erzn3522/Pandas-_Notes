import { useDeferredValue, useMemo } from 'react';
import { validateProject, type ValidationIssue } from '@/domain/validation/validation';
import { useEditor } from './store';

/** Validation results for the current project (deferred so typing never blocks on validation). */
export function useValidation(): ValidationIssue[] {
  const project = useEditor((s) => s.project);
  const deferred = useDeferredValue(project);
  return useMemo(() => (deferred ? validateProject(deferred) : []), [deferred]);
}
