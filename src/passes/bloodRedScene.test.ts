import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BLOOD_CENTRE, BLOOD_EDGE, GRAIN_BOTTOM, GRAIN_TOP, grainAmount, grainSeed } from './bloodRedScene.ts';

describe('blood red background', () => {
  it('is a saturated red, deeper at the edges', () => {
    for (const c of [BLOOD_CENTRE, BLOOD_EDGE]) {
      expect(c[0]).toBeGreaterThan(5 * Math.max(c[1], c[2]));
    }
    expect(BLOOD_EDGE[0]).toBeLessThan(BLOOD_CENTRE[0]);
  });

  it('grain grows toward the bottom of the frame, from GRAIN_TOP to GRAIN_BOTTOM', () => {
    expect(grainAmount(0)).toBeCloseTo(GRAIN_BOTTOM, 6);
    expect(grainAmount(1)).toBeCloseTo(GRAIN_TOP, 6);
    expect(grainAmount(NaN)).toBeCloseTo(GRAIN_BOTTOM, 6);
    fc.assert(
      fc.property(fc.double({ min: -1, max: 2, noNaN: true }), fc.double({ min: -1, max: 2, noNaN: true }), (a, b) => {
        const lo = Math.min(a, b), hi = Math.max(a, b);
        expect(grainAmount(lo)).toBeGreaterThanOrEqual(grainAmount(hi) - 1e-12);
        expect(grainAmount(a)).toBeGreaterThanOrEqual(GRAIN_TOP - 1e-12);
        expect(grainAmount(a)).toBeLessThanOrEqual(GRAIN_BOTTOM + 1e-12);
      }),
    );
  });

  it('grain is re-seeded on twos: deterministic, held within a frame, changing between frames', () => {
    expect(grainSeed(41)).toEqual(grainSeed(41.9));
    let changed = 0;
    for (let i = 0; i < 50; i++) if (grainSeed(i).join() !== grainSeed(i + 1).join()) changed++;
    expect(changed).toBeGreaterThanOrEqual(49);
    expect(grainSeed(NaN)).toEqual(grainSeed(0));
    for (const v of grainSeed(123456)) expect(Number.isInteger(v)).toBe(true);
  });
});
