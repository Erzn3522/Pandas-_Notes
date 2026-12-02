import type { Id } from './types';

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

/**
 * Stable unique identifier with a readable entity prefix, e.g. "node_k3j9x0a1b2c3".
 * 12 base36 characters ≈ 62 bits of randomness — ample for local projects.
 */
export function createId(prefix: string): Id {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return `${prefix}_${out}`;
}

/** Deterministic id generator for seeded/example data and tests. */
export function createSequentialIdFactory(seed = 'x'): (prefix: string) => Id {
  const counters = new Map<string, number>();
  return (prefix: string) => {
    const n = (counters.get(prefix) ?? 0) + 1;
    counters.set(prefix, n);
    return `${prefix}_${seed}${n.toString().padStart(4, '0')}`;
  };
}
