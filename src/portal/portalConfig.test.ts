import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../app/config.ts';
import { resolveNumber, resolvePortalConfig, type PortalConfigSource, type PortalParams } from './portalConfig.ts';

type Key = keyof PortalConfigSource;

/** Range, default and output field per key, from the design's CONFIG table. */
const TABLE: ReadonlyArray<{
  key: Key;
  min: number;
  max: number;
  fallback: number;
  pick: (p: PortalParams) => number;
}> = [
  { key: 'FRAME_HOLD_MS', min: 100, max: 1000, fallback: 160, pick: (p) => p.frameHoldMs },
  { key: 'FRAME_DROP_MS', min: 0, max: 500, fallback: 110, pick: (p) => p.frameDropMs },
  { key: 'PORTAL_CLOSE_COOLDOWN_MS', min: 0, max: 2000, fallback: 300, pick: (p) => p.closeCooldownMs },
  { key: 'PORTAL_MIN_AREA', min: 0.001, max: 0.25, fallback: 0.02, pick: (p) => p.minArea },
  { key: 'PORTAL_MIN_ASPECT', min: 0.05, max: 1.0, fallback: 0.25, pick: (p) => p.minAspect },
  { key: 'PORTAL_GRACE_MS', min: 0, max: 1000, fallback: 250, pick: (p) => p.graceMs },
  { key: 'PORTAL_ANIM_MS', min: 1, max: 1000, fallback: 150, pick: (p) => p.animMs },
  { key: 'PORTAL_SMOOTH_MIN_CUTOFF_HZ', min: 0.01, max: 30, fallback: 1.2, pick: (p) => p.smooth.minCutoffHz },
  { key: 'PORTAL_SMOOTH_BETA', min: 0, max: 1000, fallback: 20, pick: (p) => p.smooth.beta },
  { key: 'PORTAL_SMOOTH_D_CUTOFF_HZ', min: 0.01, max: 30, fallback: 1.0, pick: (p) => p.smooth.dCutoffHz },
];

/** Reference model of Property 4. */
function expected(v: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback;
  if (v >= min && v <= max) return v; // the value itself (keeps -0 as -0)
  return v < min ? min : max;
}

/** Any double, with NaN, ±Infinity and values near each key's range biased in. */
const anyValue = (min: number, max: number): fc.Arbitrary<number> =>
  fc.oneof(
    fc.double(),
    fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, min, max, -0),
    fc.double({ min: min - (max - min), max: max + (max - min), noNaN: true }),
  );

const defaults = (): Record<Key, number> => {
  const src = {} as Record<Key, number>;
  for (const row of TABLE) src[row.key] = row.fallback;
  return src;
};

describe('resolveNumber', () => {
  it('handles the edge values', () => {
    expect(resolveNumber(Number.NaN, 0, 1, 0.5)).toBe(0.5);
    expect(resolveNumber(Number.POSITIVE_INFINITY, 0, 1, 0.5)).toBe(0.5);
    expect(resolveNumber(Number.NEGATIVE_INFINITY, 0, 1, 0.5)).toBe(0.5);
    expect(resolveNumber(-3, 0, 1, 0.5)).toBe(0);
    expect(resolveNumber(7, 0, 1, 0.5)).toBe(1);
    expect(resolveNumber(0.25, 0, 1, 0.5)).toBe(0.25);
  });

  // Feature: portal-gesture, Property 4: Config resolution clamps and defaults
  // **Validates: Requirements 4.4, 3.7**
  it('returns the default for non-finite, the value in range, the nearest bound otherwise', () => {
    for (const { min, max, fallback } of TABLE) {
      fc.assert(
        fc.property(anyValue(min, max), (v) => {
          const out = resolveNumber(v, min, max, fallback);
          expect(out).toBe(expected(v, min, max, fallback));
          expect(out >= min && out <= max).toBe(true);
        }),
        { numRuns: 200 },
      );
    }
  });
});

describe('resolvePortalConfig', () => {
  it('passes the shipped CONFIG values through unchanged', () => {
    const p = resolvePortalConfig();
    for (const row of TABLE) expect(row.pick(p)).toBe(CONFIG[row.key]);
  });

  // Feature: portal-gesture, Property 4: Config resolution clamps and defaults
  // **Validates: Requirements 4.4, 3.7**
  it('applies clamp-and-default to every portal key independently', () => {
    const recordArb = fc.record(
      Object.fromEntries(TABLE.map((r) => [r.key, anyValue(r.min, r.max)])) as Record<Key, fc.Arbitrary<number>>,
    );
    fc.assert(
      fc.property(recordArb, (src) => {
        const p = resolvePortalConfig(src);
        for (const row of TABLE) expect(row.pick(p)).toBe(expected(src[row.key], row.min, row.max, row.fallback));
      }),
      { numRuns: 200 },
    );
  });

  // Feature: portal-gesture, Property 4: Config resolution clamps and defaults
  // **Validates: Requirements 4.4, 3.7**
  it('a bad value in one key leaves the other keys at their own values', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...TABLE),
        fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
        (row, bad) => {
          const src = { ...defaults(), [row.key]: bad };
          const p = resolvePortalConfig(src);
          for (const other of TABLE) expect(other.pick(p)).toBe(other.fallback);
        },
      ),
      { numRuns: 100 },
    );
  });
});
