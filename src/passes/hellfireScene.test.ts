import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { EMBER_Y_MAX, EMBER_Y_MIN, emberUniforms, MAX_EMBERS } from './hellfireScene.ts';

describe('emberUniforms', () => {
  it('is deterministic and keeps every spark inside the portal box', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000_000 }), (twos) => {
        const u = emberUniforms(twos);
        expect(u).toEqual(emberUniforms(twos));
        expect(u.length).toBe(MAX_EMBERS * 4);
        for (let i = 0; i < MAX_EMBERS; i++) {
          const [x, y, size, glow] = u.subarray(i * 4, i * 4 + 4);
          expect(x).toBeGreaterThan(0);
          expect(x).toBeLessThan(1);
          expect(y).toBeGreaterThanOrEqual(EMBER_Y_MIN - 1e-6);
          expect(y).toBeLessThanOrEqual(EMBER_Y_MAX + 1e-6);
          expect(size).toBeGreaterThan(0);
          expect(size).toBeLessThan(0.02);
          expect([0.7, 1]).toContain(Math.round(glow * 10) / 10);
        }
      }),
    );
  });
  it('drifts upward between twos frames and is safe for non-finite input', () => {
    const a = emberUniforms(500), b = emberUniforms(501);
    let rising = 0;
    for (let i = 0; i < MAX_EMBERS; i++) if (b[i * 4 + 1] > a[i * 4 + 1]) rising++;
    // All rise except one that may just have wrapped to the bottom.
    expect(rising).toBeGreaterThanOrEqual(MAX_EMBERS - 1);
    expect(Array.from(emberUniforms(NaN)).every(Number.isFinite)).toBe(true);
  });
});
