import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  GRAVE_KINDS,
  GRAVE_ROWS,
  GRAVES_PER_ROW,
  gravestoneLayout,
  MAX_GRAVES,
  NEAR_GRAVE_FREE,
  ROW_SCALE,
} from './fogCemeteryScene.ts';

describe('gravestoneLayout', () => {
  it('fills MAX_GRAVES slots', () => {
    expect(GRAVES_PER_ROW.reduce((a, b) => a + b, 0)).toBe(MAX_GRAVES);
  });
  it('is deterministic, far row first, row-scaled sizes, near stones beside the person', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 31 - 1 }), (seed) => {
        const { a, b } = gravestoneLayout(seed);
        expect(gravestoneLayout(seed)).toEqual({ a, b });
        let prevRow = 0;
        for (let i = 0; i < MAX_GRAVES; i++) {
          const [x, halfW, h, tilt] = a.subarray(i * 4, i * 4 + 4);
          const [kind, row, broken, sink] = b.subarray(i * 4, i * 4 + 4);
          expect(Number.isInteger(row) && row >= prevRow && row < GRAVE_ROWS).toBe(true);
          prevRow = row;
          expect(Number.isInteger(kind) && kind >= 0 && kind < GRAVE_KINDS).toBe(true);
          expect(x).toBeGreaterThan(0);
          expect(x).toBeLessThan(1);
          const s = ROW_SCALE[row];
          expect(halfW).toBeGreaterThan(0);
          expect(halfW).toBeLessThanOrEqual(0.075 * s + 1e-6);
          expect(h).toBeLessThanOrEqual(0.3 * s + 1e-6);
          expect(h).toBeGreaterThan(1.5 * halfW);
          expect(Math.abs(tilt)).toBeLessThanOrEqual(0.22 + 1e-6);
          expect(broken === 0 || (broken >= 0.45 - 1e-6 && broken < 0.8 + 1e-6)).toBe(true);
          if (kind === 2) expect(broken).toBe(0); // obelisks stay whole
          expect(sink).toBeGreaterThanOrEqual(0);
          expect(sink).toBeLessThanOrEqual(0.01 * s + 1e-6);
          if (row === GRAVE_ROWS - 1) expect(x < NEAR_GRAVE_FREE[0] || x > NEAR_GRAVE_FREE[1]).toBe(true);
        }
      }),
    );
  });
  it('mixes every shape and both sides', () => {
    const { a, b } = gravestoneLayout(5);
    const kinds = new Set(Array.from({ length: MAX_GRAVES }, (_, i) => b[i * 4]));
    expect(kinds.size).toBe(GRAVE_KINDS);
    const xs = Array.from({ length: MAX_GRAVES }, (_, i) => a[i * 4]);
    expect(xs.some((x) => x < 0.5) && xs.some((x) => x > 0.5)).toBe(true);
  });
});
