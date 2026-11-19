import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { GLITCH_FRAMES, GLITCH_PERIOD, glitchActive, glitchStripes, MAX_GLITCH_STRIPES, tvFrameFh } from './cursedTvScene.ts';

describe('glitchStripes', () => {
  it('is deterministic and keeps stripes inside the box', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000_000 }), (twos) => {
        const u = glitchStripes(twos);
        expect(u).toEqual(glitchStripes(twos));
        expect(u.length).toBe(MAX_GLITCH_STRIPES * 4);
        for (let i = 0; i < MAX_GLITCH_STRIPES; i++) {
          const [y, halfH, off] = u.subarray(i * 4, i * 4 + 3);
          if (halfH === 0) continue;
          expect(y - halfH).toBeGreaterThan(0);
          expect(y + halfH).toBeLessThan(1);
          expect(Math.abs(off)).toBeGreaterThanOrEqual(0.02 - 1e-6);
          expect(Math.abs(off)).toBeLessThanOrEqual(0.08 + 1e-6);
        }
      }),
    );
  });
  it('fires exactly one contiguous glitch per period', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 200_000 }), (k) => {
        const active: number[] = [];
        for (let t = k * GLITCH_PERIOD; t < (k + 1) * GLITCH_PERIOD; t++) if (glitchActive(t)) active.push(t);
        expect(active.length).toBe(GLITCH_FRAMES);
        expect(active[GLITCH_FRAMES - 1] - active[0]).toBe(GLITCH_FRAMES - 1);
      }),
    );
  });
  it('is safe for non-finite input', () => {
    expect(Array.from(glitchStripes(NaN)).every(Number.isFinite)).toBe(true);
  });
});

describe('tvFrameFh', () => {
  const aspect = 16 / 9;
  it('is the whole frame without a valid quad', () => {
    const full = [aspect / 2, 0.5, aspect / 2, 0.5, 1, 0];
    expect(tvFrameFh({ quad: null }, aspect)).toEqual(full);
    const bad = [{ x: NaN, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
    expect(tvFrameFh({ quad: bad }, aspect)).toEqual(full);
  });
  it('recovers the centre, half sizes and tilt of a rotated rectangle', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.3, max: 1.4, noNaN: true }), fc.double({ min: 0.3, max: 0.7, noNaN: true }),
        fc.double({ min: 0.05, max: 0.4, noNaN: true }), fc.double({ min: 0.05, max: 0.4, noNaN: true }),
        fc.double({ min: -0.6, max: 0.6, noNaN: true }),
        (cx, cy, hw, hh, a) => {
          const c = Math.cos(a), s = Math.sin(a);
          // TL, TR, BR, BL in fh (y up), then to Screen_Space (x / aspect, y down).
          const quad = [[-hw, hh], [hw, hh], [hw, -hh], [-hw, -hh]].map(([x, y]) => ({
            x: (cx + x * c - y * s) / aspect,
            y: 1 - (cy + x * s + y * c),
          }));
          const [fx, fy, fw, fh, ax, ay] = tvFrameFh({ quad }, aspect);
          expect(fx).toBeCloseTo(cx, 6);
          expect(fy).toBeCloseTo(cy, 6);
          expect(fw).toBeCloseTo(hw, 6);
          expect(fh).toBeCloseTo(hh, 6);
          expect(ax).toBeCloseTo(c, 6);
          expect(ay).toBeCloseTo(s, 6);
        },
      ),
    );
  });
});
