import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { filmFrame } from './filmMath.ts';

// PortalCompositePass sets uOffset = filmFrame(frame.twos).offset: the red border copy
// is shifted by +offset and the cyan copy by -offset.
const MAX_OFFSET_PX = 1.6;
const EPS = 1e-9;

/** Twos indices: any 32-bit integer, plus large non-negative counts a long session could reach. */
const twosArb = fc.oneof(fc.integer(), fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }));

describe('portal plate offset', () => {
  // Feature: portal-gesture, Property 29: Plate offset is bounded and changes only with the twos index
  it('is at most 1.6 px long, puts the copies at most 3.2 px apart, and depends only on the twos index', () => {
    /** **Validates: Requirements 11.5** */
    fc.assert(
      fc.property(twosArb, fc.array(twosArb, { maxLength: 8 }), (twos, others) => {
        const first = filmFrame(twos).offset;
        const [ox, oy] = first;
        expect(Number.isFinite(ox) && Number.isFinite(oy)).toBe(true);

        // Each offset (red +o, cyan -o) has length at most 1.6 px, so every component is too.
        expect(Math.hypot(ox, oy)).toBeLessThanOrEqual(MAX_OFFSET_PX + EPS);
        expect(Math.abs(ox)).toBeLessThanOrEqual(MAX_OFFSET_PX + EPS);
        expect(Math.abs(oy)).toBeLessThanOrEqual(MAX_OFFSET_PX + EPS);

        // Red copy at +o, cyan copy at -o: distance 2|o| <= 3.2 px.
        expect(Math.hypot(2 * ox, 2 * oy)).toBeLessThanOrEqual(2 * MAX_OFFSET_PX + EPS);

        // Calls with other indices in between do not change the result for the same index.
        for (const t of others) filmFrame(t);
        const again = filmFrame(twos).offset;
        expect(Object.is(again[0], ox)).toBe(true);
        expect(Object.is(again[1], oy)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });
});
