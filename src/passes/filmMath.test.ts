import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MASK_IDS } from '../app/sceneOptions.ts';
import { filmFrame, PRINT_JITTER_PX, PRINT_OFFSET_PX, SHADOW_NAVY, SHADOW_NAVY_STALKER, shadowNavyFor } from './filmMath.ts';

describe('shadowNavyFor', () => {
  it('lifts blacks much less for the stalker and keeps the other masks unchanged', () => {
    expect(shadowNavyFor('stalker')).toBe(SHADOW_NAVY_STALKER);
    expect(SHADOW_NAVY_STALKER).toBeLessThan(SHADOW_NAVY / 3);
    for (const m of MASK_IDS) if (m !== 'stalker') expect(shadowNavyFor(m)).toBe(SHADOW_NAVY);
  });
});

describe('filmFrame', () => {
  it('is deterministic per twos frame', () => {
    expect(filmFrame(1234)).toEqual(filmFrame(1234));
    expect(filmFrame(1234).seed).not.toBe(filmFrame(1235).seed);
  });

  it('keeps the seed and the print offset in range', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 30 }), (twos) => {
        const f = filmFrame(twos);
        expect(Number.isInteger(f.seed) && f.seed >= 0 && f.seed < 2 ** 31).toBe(true);
        const r = Math.hypot(f.offset[0], f.offset[1]);
        expect(r).toBeLessThanOrEqual(PRINT_OFFSET_PX + PRINT_JITTER_PX + 1e-9);
        expect(r).toBeGreaterThanOrEqual(PRINT_OFFSET_PX - PRINT_JITTER_PX - 1e-9);
      }),
    );
  });
});
