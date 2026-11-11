import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Landmark } from '../inference/HandTracker.ts';
import { extractCorners, fromGl, INDEX_TIP, mirror, THUMB_TIP, toGl, type Vec2 } from './geometry.ts';

// ---------------------------------------------------------------------------
// Shared arbitraries
// ---------------------------------------------------------------------------

const RUNS = { numRuns: 200 };

/** Any finite double, including values far outside [0, 1] and -0. */
const finiteCoord = fc.double({ noNaN: true, noDefaultInfinity: true });

/** A point with finite coordinates. */
const finitePoint: fc.Arbitrary<Vec2> = fc.record({ x: finiteCoord, y: finiteCoord });

/** A landmark with finite x, y, z. */
const finiteLandmark: fc.Arbitrary<Landmark> = fc.record({ x: finiteCoord, y: finiteCoord, z: finiteCoord });

/** A hand of 21 to 25 finite landmarks (MediaPipe gives 21; extra entries must be ignored). */
const finiteHand: fc.Arbitrary<Landmark[]> = fc.array(finiteLandmark, { minLength: 21, maxLength: 25 });

/** Two or three tracked hands; only hands 0 and 1 are used. */
const twoOrMoreHands: fc.Arbitrary<Landmark[][]> = fc.array(finiteHand, { minLength: 2, maxLength: 3 });

/** Deep copy of a hand list. */
function cloneHands(hands: readonly (readonly Landmark[])[]): Landmark[][] {
  return hands.map((h) => h.map((l) => ({ x: l.x, y: l.y, z: l.z })));
}

/** Coordinate equality that tells -0 from +0 and accepts NaN === NaN. */
function expectSamePoint(actual: Vec2, expected: Vec2): void {
  expect(Object.is(actual.x, expected.x)).toBe(true);
  expect(Object.is(actual.y, expected.y)).toBe(true);
}

// ---------------------------------------------------------------------------
// Property 5
// ---------------------------------------------------------------------------

describe('Property 5: corner extraction and mirroring', () => {
  // Feature: portal-gesture, Property 5: Corner extraction and mirroring
  it('returns (1 - x, y) of landmarks 8 and 4 of hand 0 then hand 1, unclamped and independent of z', () => {
    fc.assert(
      fc.property(twoOrMoreHands, fc.array(finiteCoord, { minLength: 50, maxLength: 50 }), (hands, zs) => {
        const before = cloneHands(hands);
        const corners = extractCorners(hands);
        expect(corners).not.toBeNull();
        if (corners === null) return;
        const screen = corners.map(mirror);

        const src = [hands[0][INDEX_TIP], hands[0][THUMB_TIP], hands[1][INDEX_TIP], hands[1][THUMB_TIP]];
        expect(screen).toHaveLength(4);
        for (let i = 0; i < 4; i++) {
          expectSamePoint(screen[i], { x: 1 - src[i].x, y: src[i].y });
          expect(Object.keys(corners[i]).sort()).toEqual(['x', 'y']);
        }

        // Input is not mutated.
        expect(hands).toEqual(before);

        // Changing every z leaves the result unchanged.
        let k = 0;
        const rez = hands.map((h) => h.map((l) => ({ x: l.x, y: l.y, z: zs[k++ % zs.length] })));
        const again = extractCorners(rez);
        expect(again).not.toBeNull();
        if (again === null) return;
        for (let i = 0; i < 4; i++) expectSamePoint(mirror(again[i]), screen[i]);
      }),
      RUNS,
    );
  });

  it('mirror maps any finite point to (1 - x, y) without clamping', () => {
    fc.assert(
      fc.property(finitePoint, (p) => {
        expectSamePoint(mirror(p), { x: 1 - p.x, y: p.y });
      }),
      RUNS,
    );
  });

  it('returns null with fewer than two hands or a hand shorter than 21 landmarks', () => {
    fc.assert(
      fc.property(
        finiteHand,
        fc.array(finiteLandmark, { minLength: 0, maxLength: 20 }),
        fc.boolean(),
        (good, short, shortFirst) => {
          expect(extractCorners([])).toBeNull();
          expect(extractCorners([good])).toBeNull();
          expect(extractCorners(shortFirst ? [short, good] : [good, short])).toBeNull();
        },
      ),
      RUNS,
    );
  });
});

// ---------------------------------------------------------------------------
// Property 6
// ---------------------------------------------------------------------------

/** A point in the unit square [0, 1] x [0, 1]. */
const unitPoint: fc.Arbitrary<Vec2> = fc.record({
  x: fc.double({ min: 0, max: 1, noNaN: true }),
  y: fc.double({ min: 0, max: 1, noNaN: true }),
});

describe('Property 6: mirror is an involution', () => {
  // Feature: portal-gesture, Property 6: Mirror is an involution
  it('mirror(mirror(p)) equals p within 1e-12 for any point in the unit square', () => {
    fc.assert(
      fc.property(unitPoint, (p) => {
        const back = mirror(mirror(p));
        expect(Math.abs(back.x - p.x)).toBeLessThanOrEqual(1e-12);
        expect(Math.abs(back.y - p.y)).toBeLessThanOrEqual(1e-12);
      }),
      RUNS,
    );
  });
});

// ---------------------------------------------------------------------------
// Property 7
// ---------------------------------------------------------------------------

/** A canvas size from 1 x 1 to 4096 x 4096 pixels. */
const canvasSize: fc.Arbitrary<{ w: number; h: number }> = fc.record({
  w: fc.integer({ min: 1, max: 4096 }),
  h: fc.integer({ min: 1, max: 4096 }),
});

describe('Property 7: Screen_Space and GL_Space round trip', () => {
  // Feature: portal-gesture, Property 7: Screen_Space and GL_Space round trip
  it('fromGl(toGl(p, size), size) equals p within 1e-6 and toGl(p) is (x * w, (1 - y) * h)', () => {
    fc.assert(
      fc.property(unitPoint, canvasSize, (p, size) => {
        const gl = toGl(p, size);
        expect(Math.abs(gl.x - p.x * size.w)).toBeLessThanOrEqual(1e-6);
        expect(Math.abs(gl.y - (1 - p.y) * size.h)).toBeLessThanOrEqual(1e-6);

        const back = fromGl(gl, size);
        expect(Math.abs(back.x - p.x)).toBeLessThanOrEqual(1e-6);
        expect(Math.abs(back.y - p.y)).toBeLessThanOrEqual(1e-6);
      }),
      RUNS,
    );
  });
});
