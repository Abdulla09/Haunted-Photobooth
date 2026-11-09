import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { shouldRenderTwos, twosIndex } from './twos.ts';

describe('twosIndex', () => {
  it('advances every 1000 / 12 ms', () => {
    expect(twosIndex(0)).toBe(0);
    expect(twosIndex(83)).toBe(0);
    expect(twosIndex(84)).toBe(1);
    expect(twosIndex(999.9)).toBe(11);
    expect(twosIndex(1000)).toBe(12);
    expect(twosIndex(250)).toBe(3); // exact boundary: 3 * 83.33.. = 250
  });

  it('matches floor(nowMs / (1000 / 12)) away from boundaries and never decreases', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1e7, noNaN: true }), fc.double({ min: 0, max: 1e4, noNaN: true }), (t, dt) => {
        const ref = (t * 12) / 1000;
        if (Math.abs(ref - Math.round(ref)) > 1e-6) expect(twosIndex(t)).toBe(Math.floor(t / (1000 / 12)));
        expect(twosIndex(t + dt)).toBeGreaterThanOrEqual(twosIndex(t));
      }),
    );
  });
});

describe('shouldRenderTwos', () => {
  it('renders when nothing is held', () => {
    expect(shouldRenderTwos(null, 12345)).toBe(true);
  });

  it('holds within a twos frame and renders on the next one', () => {
    const idx = twosIndex(1000);
    expect(shouldRenderTwos(idx, 1000)).toBe(false);
    expect(shouldRenderTwos(idx, 1083)).toBe(false);
    expect(shouldRenderTwos(idx, 1084)).toBe(true);
  });

  it('renders about 12 times per second at a 60 Hz display rate', () => {
    let last: number | null = null;
    let renders = 0;
    for (let i = 0; i < 600; i++) {
      const now = 5000 + i * (1000 / 60);
      if (shouldRenderTwos(last, now)) {
        renders++;
        last = twosIndex(now);
      }
    }
    expect(renders).toBeGreaterThanOrEqual(120);
    expect(renders).toBeLessThanOrEqual(121);
  });
});
