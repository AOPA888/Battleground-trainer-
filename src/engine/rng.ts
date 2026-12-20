import type { RngState } from './types';

export function createRngState(seed?: number): RngState {
  const s = seed !== undefined && Number.isFinite(seed) ? seed >>> 0 : (Date.now() ^ (Math.random() * 0xffffffff)) >>> 0;
  return { seed: s === 0 ? 0x6d2b79f5 : s };
}

/** Mulberry32 deterministic PRNG mutating rng.seed in place */
export function nextFloat(rng: RngState): number {
  let t = (rng.seed = (rng.seed + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function nextInt(rng: RngState, minInclusive: number, maxInclusive: number): number {
  if (maxInclusive <= minInclusive) return minInclusive;
  return minInclusive + Math.floor(nextFloat(rng) * (maxInclusive - minInclusive + 1));
}

export function pickRandom<T>(rng: RngState, items: readonly T[]): T | undefined {
  if (items.length === 0) return undefined;
  return items[nextInt(rng, 0, items.length - 1)];
}

export function shuffleInPlace<T>(rng: RngState, items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = nextInt(rng, 0, i);
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
  return items;
}

export function sampleWithoutReplacement<T>(rng: RngState, items: readonly T[], count: number): T[] {
  const copy = items.slice();
  shuffleInPlace(rng, copy);
  return copy.slice(0, Math.max(0, count));
}

export function cloneRng(rng: RngState): RngState {
  return { seed: rng.seed >>> 0 };
}
