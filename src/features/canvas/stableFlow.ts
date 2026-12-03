import { useRef } from 'react';

/**
 * Bounded structural equality (default 5 levels: node → data → ports → port view → fields):
 * plain objects/arrays are compared key by key, anything else (domain entities) by reference.
 * Domain entities are immutable, so reference equality is exact for them.
 */
export function nearlyEqual(a: unknown, b: unknown, depth = 5): boolean {
  if (Object.is(a, b)) return true;
  if (depth === 0 || !a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!nearlyEqual(a[i], b[i], depth - 1)) return false;
    return true;
  }
  if (Array.isArray(b) || Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return false;
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!nearlyEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], depth - 1)) return false;
  return true;
}

/**
 * Reuse the previous render's object for every item that did not change, so React Flow's
 * memoized node/edge components skip re-rendering. Returns the same array if nothing changed.
 */
export function useStableItems<T extends { id: string }>(items: T[]): T[] {
  const prev = useRef<{ byId: Map<string, T>; list: T[] }>({ byId: new Map(), list: [] });
  const byId = new Map<string, T>();
  let changed = items.length !== prev.current.list.length;
  const out = items.map((item, i) => {
    const old = prev.current.byId.get(item.id);
    const next = old && nearlyEqual(old, item) ? old : item;
    byId.set(item.id, next);
    if (next !== prev.current.list[i]) changed = true;
    return next;
  });
  if (!changed) return prev.current.list;
  prev.current = { byId, list: out };
  return out;
}
