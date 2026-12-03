import { useEffect, useState } from 'react';
import type { ArchitectureProject } from '@/domain/models/types';
import { validateProject, type ValidationIssue } from '@/domain/validation/validation';
import { useEditor } from './store';

/**
 * Validation results, shared by every consumer and computed at most once per project
 * version. Recomputation waits until edits pause (~250 ms, idle time when available), so
 * typing, dragging and rapid edits never block on validation.
 */
const cache = new WeakMap<ArchitectureProject, ValidationIssue[]>();
const EMPTY: ValidationIssue[] = [];
const DELAY_MS = 250;

export function validationFor(p: ArchitectureProject): ValidationIssue[] {
  let r = cache.get(p);
  if (!r) {
    r = validateProject(p);
    cache.set(p, r);
  }
  return r;
}

type IdleWindow = Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };

export function useValidation(): ValidationIssue[] {
  const project = useEditor((s) => s.project);
  const [validated, setValidated] = useState<ArchitectureProject | null>(project);
  useEffect(() => {
    if (!project || project === validated) return;
    if (cache.has(project)) {
      setValidated(project);
      return;
    }
    const w = window as IdleWindow;
    let idle: number | undefined;
    const timer = setTimeout(() => {
      const run = () => {
        validationFor(project);
        setValidated(project);
      };
      if (w.requestIdleCallback) idle = w.requestIdleCallback(run, { timeout: 500 });
      else run();
    }, DELAY_MS);
    return () => {
      clearTimeout(timer);
      if (idle !== undefined) w.cancelIdleCallback?.(idle);
    };
  }, [project, validated]);
  return validated ? validationFor(validated) : EMPTY;
}
