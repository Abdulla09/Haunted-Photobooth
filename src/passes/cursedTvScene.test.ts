import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  GHOST_FRAMES,
  GHOST_KINDS,
  GHOST_PERIOD,
  ghostUniform,
  HOLD_JITTER,
  HOLD_SLIP,
  HOLD_SLIP_PERIOD,
  holdOffset,
} from './cursedTvScene.ts';

describe('ghostUniform', () => {
  it('shows one kind in one window of GHOST_FRAMES per period, beside the person', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 200_000 }), (k) => {
        const shown: number[] = [];
        const kinds = new Set<number>();
        for (let t = k * GHOST_PERIOD; t < (k + 1) * GHOST_PERIOD; t++) {
          const g = ghostUniform(t);
          expect(ghostUniform(t)).toEqual(g);
          const [kind, s, x] = g;
          expect(Number.isInteger(kind) && kind >= 0 && kind < GHOST_KINDS).toBe(true);
          expect(s).toBeGreaterThanOrEqual(0);
          expect(s).toBeLessThanOrEqual(1);
          expect((x >= 0.12 && x <= 0.3) || (x >= 0.7 && x <= 0.88)).toBe(true);
          expect(kind === 0).toBe(s === 0);
          if (kind > 0) {
            shown.push(t);
            kinds.add(kind);
          }
        }
        expect(shown.length).toBeGreaterThanOrEqual(1);
        expect(shown[shown.length - 1] - shown[0]).toBeLessThan(GHOST_FRAMES);
        expect(kinds.size).toBe(1);
      }),
    );
  });
  it('is rare and safe for non-finite input', () => {
    let shown = 0;
    const N = GHOST_PERIOD * 100;
    for (let t = 0; t < N; t++) if (ghostUniform(t)[0] > 0) shown++;
    expect(shown / N).toBeLessThanOrEqual(GHOST_FRAMES / GHOST_PERIOD);
    expect(ghostUniform(NaN).every(Number.isFinite)).toBe(true);
  });
});

describe('holdOffset', () => {
  it('jitters a little every frame and slips exactly once per period', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 200_000 }), (k) => {
        let slips = 0;
        for (let t = k * HOLD_SLIP_PERIOD; t < (k + 1) * HOLD_SLIP_PERIOD; t++) {
          const o = holdOffset(t);
          expect(holdOffset(t)).toBe(o);
          expect(o).toBeGreaterThanOrEqual(-HOLD_JITTER - 1e-9);
          expect(o).toBeLessThanOrEqual(HOLD_SLIP + HOLD_JITTER + 1e-9);
          if (o > HOLD_JITTER + 1e-9) slips++;
        }
        expect(slips).toBe(1);
      }),
    );
  });
  it('is safe for non-finite input', () => {
    expect(Number.isFinite(holdOffset(NaN))).toBe(true);
  });
});
