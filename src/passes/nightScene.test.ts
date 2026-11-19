import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  BACK_STONES,
  batUniforms,
  MAX_BATS,
  MAX_STONES,
  MOON_FALLBACK_FH,
  MOON_MAX_FH,
  MOON_MIN_FH,
  MOON_PER_HEAD,
  moonRadiusFh,
  portalBoxUv,
  STONE_KINDS,
  tombstoneLayout,
} from './nightScene.ts';

describe('batUniforms', () => {
  it('is deterministic and keeps bats in the upper portal box with flap in [-1, 1]', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000_000 }), (twos) => {
        const u = batUniforms(twos);
        expect(u).toEqual(batUniforms(twos));
        expect(u.length).toBe(MAX_BATS * 4);
        for (let i = 0; i < MAX_BATS; i++) {
          const [x, y, size, flap] = u.subarray(i * 4, i * 4 + 4);
          expect(x).toBeGreaterThan(0);
          expect(x).toBeLessThan(1);
          expect(y).toBeGreaterThan(0.4);
          expect(y).toBeLessThan(1);
          expect(size).toBeGreaterThan(0);
          expect(Math.abs(flap)).toBeLessThanOrEqual(1);
        }
      }),
    );
  });
  it('moves and flaps between twos frames, and is safe for non-finite input', () => {
    const a = batUniforms(100), b = batUniforms(101);
    expect(a[0]).not.toBe(b[0]);
    expect(a[3]).not.toBe(b[3]);
    expect(Array.from(batUniforms(NaN)).every(Number.isFinite)).toBe(true);
  });
});

describe('tombstoneLayout', () => {
  it('is deterministic per seed, inside the box sides, the centre free, back row smaller', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 31 - 1 }), (seed) => {
        const { a, b } = tombstoneLayout(seed);
        expect(tombstoneLayout(seed)).toEqual({ a, b });
        for (let i = 0; i < MAX_STONES; i++) {
          const [x, halfW, h, tilt] = a.subarray(i * 4, i * 4 + 4);
          const [kind, lift, shade] = b.subarray(i * 4, i * 4 + 3);
          expect(x).toBeGreaterThanOrEqual(0.02);
          expect(x).toBeLessThanOrEqual(0.98);
          expect(x < 0.34 || x > 0.66).toBe(true);
          expect(Math.abs(tilt)).toBeLessThanOrEqual(0.18);
          expect(Number.isInteger(kind) && kind >= 0 && kind < STONE_KINDS).toBe(true);
          expect(h).toBeGreaterThanOrEqual(1.9 * halfW);
          const back = i < BACK_STONES;
          expect(shade).toBeCloseTo(back ? 0.7 : 1, 6);
          expect(lift).toBeCloseTo(back ? 0.05 : 0, 6);
          expect(h).toBeLessThanOrEqual(back ? 0.24 * 0.62 + 1e-6 : 0.24 + 1e-6);
        }
      }),
    );
  });
  it('puts stones on both sides', () => {
    const { a } = tombstoneLayout(7);
    const xs = Array.from({ length: MAX_STONES }, (_, i) => a[i * 4]);
    expect(xs.some((x) => x < 0.5)).toBe(true);
    expect(xs.some((x) => x > 0.5)).toBe(true);
  });
});

describe('moonRadiusFh', () => {
  it('scales with the head and clamps, with a fallback without a face', () => {
    expect(moonRadiusFh({ valid: true, size: 0.3 })).toBeCloseTo(0.3 * MOON_PER_HEAD, 9);
    expect(moonRadiusFh({ valid: true, size: 0.01 })).toBe(MOON_MIN_FH);
    expect(moonRadiusFh({ valid: true, size: 5 })).toBe(MOON_MAX_FH);
    expect(moonRadiusFh({ valid: false, size: 0.3 })).toBe(MOON_FALLBACK_FH);
    expect(moonRadiusFh({ valid: true, size: NaN })).toBe(MOON_FALLBACK_FH);
  });
});

describe('portalBoxUv', () => {
  it('is the quad bounding box with y flipped to uv', () => {
    const quad = [{ x: 0.2, y: 0.1 }, { x: 0.8, y: 0.15 }, { x: 0.75, y: 0.9 }, { x: 0.25, y: 0.95 }] as const;
    const [x0, y0, x1, y1] = portalBoxUv({ quad });
    expect(x0).toBeCloseTo(0.2, 9);
    expect(x1).toBeCloseTo(0.8, 9);
    expect(y0).toBeCloseTo(0.05, 9);
    expect(y1).toBeCloseTo(0.9, 9);
  });
  it('clamps to the frame and falls back to the whole frame', () => {
    expect(portalBoxUv({ quad: null })).toEqual([0, 0, 1, 1]);
    const off = [{ x: -0.5, y: -0.2 }, { x: 1.4, y: -0.2 }, { x: 1.4, y: 1.3 }, { x: -0.5, y: 1.3 }] as const;
    expect(portalBoxUv({ quad: off })).toEqual([0, 0, 1, 1]);
    const bad = [{ x: NaN, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] as const;
    expect(portalBoxUv({ quad: bad })).toEqual([0, 0, 1, 1]);
  });
});
