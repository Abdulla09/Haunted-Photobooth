import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { filmFrame, MAX_SCRATCHES, SCRATCH_ALPHA, WEAVE_MAX_PX } from './filmMath.ts';

describe('filmFrame', () => {
  it('is deterministic per twos frame', () => {
    expect(filmFrame(1234, 1280)).toEqual(filmFrame(1234, 1280));
    expect(filmFrame(1234, 1280).seed).not.toBe(filmFrame(1235, 1280).seed);
  });

  it('keeps weave, scratches and seed in range', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 30 }), fc.integer({ min: 1, max: 4096 }), (twos, width) => {
        const f = filmFrame(twos, width);
        expect(Number.isInteger(f.seed) && f.seed >= 0 && f.seed < 2 ** 31).toBe(true);
        expect(Math.hypot(f.weave[0], f.weave[1])).toBeLessThanOrEqual(WEAVE_MAX_PX + 1e-9);
        expect(f.scratches.length).toBeLessThanOrEqual(MAX_SCRATCHES);
        for (const s of f.scratches) {
          expect(s.x).toBeGreaterThan(0);
          expect(s.x).toBeLessThan(width);
          expect(s.alpha).toBeGreaterThanOrEqual(SCRATCH_ALPHA[0]);
          expect(s.alpha).toBeLessThanOrEqual(SCRATCH_ALPHA[1]);
          expect(s.y0).toBeGreaterThanOrEqual(0);
          expect(s.y1).toBeLessThanOrEqual(1 + 1e-9);
          expect(s.y1 - s.y0).toBeGreaterThanOrEqual(0.65 - 1e-9);
        }
      }),
    );
  });

  it('has no scratches on about 40% of frames', () => {
    const n = 5000;
    let none = 0;
    for (let i = 0; i < n; i++) if (filmFrame(i, 1280).scratches.length === 0) none++;
    expect(none / n).toBeGreaterThan(0.36);
    expect(none / n).toBeLessThan(0.44);
  });
});
