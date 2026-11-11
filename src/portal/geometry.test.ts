// @vitest-environment node
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Landmark } from '../inference/HandTracker.ts';
import {
  alignCycle,
  centroid,
  extractCorners,
  fromGl,
  INDEX_TIP,
  mirror,
  normalizeGlsl,
  orderCorners,
  POINT_IN_QUAD_GLSL_CANONICAL,
  pointInQuad,
  pointInQuadGlslRef,
  scaleQuad,
  signedArea2,
  THUMB_TIP,
  toGl,
  validateQuad,
  type Quad,
  type Vec2,
} from './geometry.ts';

// ---------------------------------------------------------------------------
// Shared arbitraries
// ---------------------------------------------------------------------------

const RUNS = { numRuns: 200 };
/** Per-test timeout for the heaviest property blocks, which can pass Vitest's 5 s default under load. */
const HEAVY_TIMEOUT_MS = 20_000;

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
  }, HEAVY_TIMEOUT_MS);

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

// ---------------------------------------------------------------------------
// Property 8
// ---------------------------------------------------------------------------

/** Special doubles the orderer must pass through untouched. */
const specialCoord = fc.constantFrom(Number.NaN, Infinity, -Infinity, -0, 0);

/** Finite doubles mixed with NaN, ±Infinity and ±0. */
const anyCoord = fc.oneof(finiteCoord, specialCoord, fc.double());

/** A point whose coordinates may be NaN, ±Infinity or -0. */
const anyPoint: fc.Arbitrary<Vec2> = fc.record({ x: anyCoord, y: anyCoord });

/** A point in a moderate range, so derived points stay finite. */
const midCoord = fc.double({ min: -10, max: 10, noNaN: true });
const midPoint: fc.Arbitrary<Vec2> = fc.record({ x: midCoord, y: midCoord });

/** Four distinct point objects with finite coordinates. */
const randomFour = fc.array(finitePoint, { minLength: 4, maxLength: 4 });

/** Four points with at least one NaN / ±Infinity / -0 coordinate. */
const specialFour = fc
  .tuple(fc.array(anyPoint, { minLength: 4, maxLength: 4 }), fc.nat(3), fc.boolean(), specialCoord)
  .map(([pts, i, onX, c]) => pts.map((p, j) => (j === i ? (onX ? { x: c, y: p.y } : { x: p.x, y: c }) : p)));

/** Four points on one line (some may coincide). */
const collinearFour = fc
  .tuple(midPoint, midPoint, fc.array(fc.double({ min: -2, max: 2, noNaN: true }), { minLength: 4, maxLength: 4 }))
  .map(([a, d, ts]) => ts.map((t) => ({ x: a.x + t * d.x, y: a.y + t * d.y })));

/** Four points where two or more are separate objects with the same coordinates. */
const coincidentFour = fc
  .tuple(fc.array(anyPoint, { minLength: 4, maxLength: 4 }), fc.nat(3), fc.nat(3))
  .map(([pts, from, to]) => pts.map((p, j) => (j === to ? { x: pts[from].x, y: pts[from].y } : p)));

/** A triangle plus a fourth point inside or on it (convex combination). */
const interiorFour = fc
  .tuple(
    fc.array(midPoint, { minLength: 3, maxLength: 3 }),
    fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 3, maxLength: 3 }),
    fc.nat(3),
  )
  .map(([tri, ws, slot]) => {
    const sum = ws[0] + ws[1] + ws[2];
    const w = ws.map((v) => (sum === 0 ? 1 / 3 : v / sum));
    const inner = {
      x: w[0] * tri[0].x + w[1] * tri[1].x + w[2] * tri[2].x,
      y: w[0] * tri[0].y + w[1] * tri[1].y + w[2] * tri[2].y,
    };
    const out = [...tri];
    out.splice(slot, 0, inner);
    return out;
  });

/** Every input shape named by Property 8. */
const anyFour: fc.Arbitrary<Vec2[]> = fc.oneof(randomFour, specialFour, collinearFour, coincidentFour, interiorFour);

/** Number of times `obj` occurs in `list` by reference. */
function countRef(list: readonly Vec2[], obj: Vec2): number {
  let n = 0;
  for (const p of list) if (p === obj) n++;
  return n;
}

describe('Property 8: corner ordering preserves the input', () => {
  // Feature: portal-gesture, Property 8: Corner ordering preserves the input
  it('returns a new array holding a permutation of the input objects and leaves the input unchanged', () => {
    fc.assert(
      fc.property(anyFour, fc.boolean(), (pts, shareRef) => {
        // Optionally reuse one object twice to exercise reference multisets.
        const input = shareRef ? [pts[0], pts[1], pts[2], pts[0]] : pts;
        const refs = [...input];
        const coords = input.map((p) => ({ x: p.x, y: p.y }));

        let out: readonly Vec2[] = [];
        expect(() => {
          out = orderCorners(input);
        }).not.toThrow();

        expect(out).not.toBe(input);
        expect(out).toHaveLength(4);
        for (const p of out) expect(countRef(out, p)).toBe(countRef(input, p));
        for (const p of input) expect(countRef(out, p)).toBe(countRef(input, p));

        // Input list and its points are unmodified, bit for bit.
        expect(input).toHaveLength(4);
        for (let i = 0; i < 4; i++) {
          expect(input[i]).toBe(refs[i]);
          expectSamePoint(input[i], coords[i]);
        }

        // Each returned point keeps its input coordinates bit for bit.
        for (const p of out) {
          const i = refs.indexOf(p);
          expectSamePoint(p, coords[i]);
        }
      }),
      RUNS,
    );
  });

  it('passes NaN / ±Infinity through and the result is rejected as non-finite (6.7)', () => {
    fc.assert(
      fc.property(specialFour, (pts) => {
        const hasNonFinite = pts.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y));
        const out = orderCorners(pts);
        if (hasNonFinite) expect(validateQuad(out, 0, 0)).toEqual({ ok: false, reason: 'non-finite' });
      }),
      RUNS,
    );
  });

  it('keeps -0 and NaN coordinates on the returned objects', () => {
    const a = { x: -0, y: 0 };
    const b = { x: Number.NaN, y: 1 };
    const c = { x: 1, y: -0 };
    const d = { x: -0, y: -0 };
    const input = [a, b, c, d];
    const out = orderCorners(input);
    expect([...out].sort((u, v) => input.indexOf(u) - input.indexOf(v))).toEqual(input);
    expect(Object.is(a.x, -0) && Object.is(c.y, -0) && Object.is(d.x, -0) && Object.is(d.y, -0)).toBe(true);
    expect(Number.isNaN(b.x)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Property 9
// ---------------------------------------------------------------------------

/** All 24 permutations of the indices 0..3. */
const PERMS_4: readonly (readonly number[])[] = (() => {
  const out: number[][] = [];
  const rec = (prefix: number[], rest: number[]): void => {
    if (rest.length === 0) out.push(prefix);
    rest.forEach((v, i) => rec([...prefix, v], [...rest.slice(0, i), ...rest.slice(i + 1)]));
  };
  rec([], [0, 1, 2, 3]);
  return out;
})();

/** True when no two of the points share both coordinates (Object.is). */
function coordsDistinct(pts: readonly Vec2[]): boolean {
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      if (Object.is(pts[i].x, pts[j].x) && Object.is(pts[i].y, pts[j].y)) return false;
    }
  }
  return true;
}

/**
 * Equality notion: separate objects with equal coordinates are interchangeable, so they may
 * trade places between permutations. The sequence is therefore compared by coordinates
 * (element-wise Object.is, which tells -0 from +0 and matches NaN), as the design states.
 * When all four points have distinct coordinates, the returned objects themselves must also
 * be the same and in the same order.
 */
describe('Property 9: corner ordering is confluent', () => {
  // Feature: portal-gesture, Property 9: Corner ordering is confluent
  it('returns the identical sequence for every permutation of the same four points', () => {
    fc.assert(
      fc.property(anyFour, (pts) => {
        const ref = orderCorners(pts);
        const distinct = coordsDistinct(pts);
        for (const perm of PERMS_4) {
          const out = orderCorners(perm.map((i) => pts[i]));
          for (let k = 0; k < 4; k++) {
            expectSamePoint(out[k], ref[k]);
            if (distinct) expect(out[k]).toBe(ref[k]);
          }
        }
      }),
      RUNS,
    );
  }, HEAVY_TIMEOUT_MS);

  it('starts every permutation at the point with the smallest y, then the smallest x (6.1)', () => {
    // NaN has no numeric "smallest"; its place is fixed by the total order and covered above.
    const finiteFour = anyFour.filter((ps) => ps.every((p) => !Number.isNaN(p.x) && !Number.isNaN(p.y)));
    fc.assert(
      fc.property(finiteFour, fc.constantFrom(...PERMS_4), (pts, perm) => {
        const out = orderCorners(perm.map((i) => pts[i]));
        // Design: numeric order with -0 before +0 (so (Inf, -0) precedes (0, 0)).
        const less = (a: number, b: number): boolean => a < b || (a === 0 && b === 0 && Object.is(a, -0) && !Object.is(b, -0));
        let first = pts[0];
        for (const p of pts) {
          if (less(p.y, first.y) || (Object.is(p.y, first.y) && less(p.x, first.x))) first = p;
        }
        expectSamePoint(out[0], first);
      }),
      RUNS,
    );
  });
});

// ---------------------------------------------------------------------------
// Property 10
// ---------------------------------------------------------------------------

/** Cross product of (b - a) and (c - b): the turn at b. */
function turn(a: Vec2, b: Vec2, c: Vec2): number {
  return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
}

/** Orientation of c relative to segment a→b. */
function orient(a: Vec2, b: Vec2, c: Vec2): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

/** True when closed segments p1p2 and p3p4 touch or cross. */
function segmentsIntersect(p1: Vec2, p2: Vec2, p3: Vec2, p4: Vec2): boolean {
  const d1 = orient(p3, p4, p1);
  const d2 = orient(p3, p4, p2);
  const d3 = orient(p1, p2, p3);
  const d4 = orient(p1, p2, p4);
  return Math.sign(d1) * Math.sign(d2) <= 0 && Math.sign(d3) * Math.sign(d4) <= 0;
}

/** True when every triple of the points is clearly non-collinear (sine of the angle ≥ 1e-3). */
function noNearCollinearTriple(pts: readonly Vec2[]): boolean {
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      if (j === i) continue;
      for (let k = j + 1; k < 4; k++) {
        if (k === i) continue;
        const a = pts[i];
        const u = { x: pts[j].x - a.x, y: pts[j].y - a.y };
        const v = { x: pts[k].x - a.x, y: pts[k].y - a.y };
        const lu = Math.hypot(u.x, u.y);
        const lv = Math.hypot(v.x, v.y);
        if (!(lu > 1e-6 && lv > 1e-6)) return false;
        if (Math.abs(u.x * v.y - u.y * v.x) / (lu * lv) < 1e-3) return false;
      }
    }
  }
  return true;
}

/**
 * Convex quads per the design: four sorted random angles on a randomly scaled, rotated and
 * translated ellipse, near-collinear triples rejected, then shuffled into random input order.
 */
const convexQuad: fc.Arbitrary<Vec2[]> = fc
  .record({
    // Angles and radii come from integers: fc.double clusters at the range ends and near 0,
    // which would make almost every sample a near-collinear reject.
    ticks: fc.uniqueArray(fc.integer({ min: 0, max: 35_999 }), { minLength: 4, maxLength: 4 }),
    rxT: fc.integer({ min: 2, max: 200 }),
    ryT: fc.integer({ min: 2, max: 200 }),
    rotT: fc.integer({ min: 0, max: 35_999 }),
    cx: fc.double({ min: -1, max: 2, noNaN: true }),
    cy: fc.double({ min: -1, max: 2, noNaN: true }),
  })
  .map(({ ticks, rxT, ryT, rotT, cx, cy }) => {
    const toRad = (t: number): number => (t / 36_000) * 2 * Math.PI;
    const angles = ticks.map(toRad);
    const rx = rxT / 100;
    const ry = ryT / 100;
    const rot = toRad(rotT);
    const cr = Math.cos(rot);
    const sr = Math.sin(rot);
    return [...angles]
      .sort((a, b) => a - b)
      .map((t) => {
        const ex = rx * Math.cos(t);
        const ey = ry * Math.sin(t);
        return { x: cx + ex * cr - ey * sr, y: cy + ex * sr + ey * cr };
      });
  })
  .filter(noNearCollinearTriple)
  .chain((pts) => fc.constantFrom(...PERMS_4).map((perm) => perm.map((i) => pts[i])));

describe('Property 10: convex input gives a clockwise simple quad starting at the top', () => {
  // Feature: portal-gesture, Property 10: Convex input gives a clockwise simple quad starting at the top
  it('returns a positive-area, all-right-turn, simple quad whose first point has the smallest y then x', () => {
    fc.assert(
      fc.property(convexQuad, (pts) => {
        const q = orderCorners(pts);

        // 6.1: strictly positive shoelace sum (clockwise on screen, y down).
        expect(signedArea2(q)).toBeGreaterThan(0);

        // 6.2: all four consecutive edge cross products strictly positive.
        for (let i = 0; i < 4; i++) {
          expect(turn(q[i], q[(i + 1) % 4], q[(i + 2) % 4])).toBeGreaterThan(0);
        }

        // 6.2: opposite edges do not intersect.
        expect(segmentsIntersect(q[0], q[1], q[2], q[3])).toBe(false);
        expect(segmentsIntersect(q[1], q[2], q[3], q[0])).toBe(false);

        // 6.1: first point has the smallest y, ties by smallest x.
        let first = pts[0];
        for (const p of pts) if (p.y < first.y || (p.y === first.y && p.x < first.x)) first = p;
        expect(q[0]).toBe(first);
      }),
      RUNS,
    );
  });

  it('orders a unit square given in scrambled order as TL, TR, BR, BL', () => {
    const tl = { x: 0, y: 0 };
    const tr = { x: 1, y: 0 };
    const br = { x: 1, y: 1 };
    const bl = { x: 0, y: 1 };
    expect(orderCorners([br, tl, bl, tr])).toEqual([tl, tr, br, bl]);
  });
});

// ---------------------------------------------------------------------------
// Property 31
// ---------------------------------------------------------------------------

/** Summed squared distance from `q` to `prev`, corner by corner (same summation order as alignCycle). */
function cycleCost(prev: Quad, q: Quad): number {
  let cost = 0;
  for (let i = 0; i < 4; i++) {
    const dx = q[i].x - prev[i].x;
    const dy = q[i].y - prev[i].y;
    cost += dx * dx + dy * dy;
  }
  return Number.isNaN(cost) ? Infinity : cost;
}

/** Rotation k of `q`: element i is q[(i + k) % 4]. */
function rotate(q: Quad, k: number): Quad {
  return [q[k % 4], q[(1 + k) % 4], q[(2 + k) % 4], q[(3 + k) % 4]];
}

/** The rotation index k with out[i] === q[(i + k) % 4] for all i, or -1. */
function rotationIndex(q: Quad, out: Quad): number {
  for (let k = 0; k < 4; k++) {
    if ([0, 1, 2, 3].every((i) => out[i] === q[(i + k) % 4])) return k;
  }
  return -1;
}

/** A Convex_Order quad (output of the Corner_Orderer on a convex input). */
const orderedConvexQuad: fc.Arbitrary<Quad> = convexQuad.map((pts) => orderCorners(pts));

/** Integer-derived point in [-1, 2] x [-1, 2] (step 1e-4). */
const gridPoint: fc.Arbitrary<Vec2> = fc
  .record({ xi: fc.integer({ min: -10_000, max: 20_000 }), yi: fc.integer({ min: -10_000, max: 20_000 }) })
  .map(({ xi, yi }) => ({ x: xi / 10_000, y: yi / 10_000 }));

/** Any previous quad: a Convex_Order quad or four arbitrary points. */
const anyPrevQuad: fc.Arbitrary<Quad> = fc.oneof(
  orderedConvexQuad,
  fc.tuple(gridPoint, gridPoint, gridPoint, gridPoint).map((ps): Quad => [ps[0], ps[1], ps[2], ps[3]]),
);

/** Length of the shortest side of a quad. */
function shortestSide(q: Quad): number {
  let s = Infinity;
  for (let i = 0; i < 4; i++) s = Math.min(s, Math.hypot(q[(i + 1) % 4].x - q[i].x, q[(i + 1) % 4].y - q[i].y));
  return s;
}

describe('Property 31: cycle alignment keeps the cycle and picks the closest rotation', () => {
  // Feature: portal-gesture, Property 31: Cycle alignment keeps the cycle and picks the closest rotation
  it('returns a cyclic rotation of next with the least summed squared distance, ties keeping rotation 0', () => {
    fc.assert(
      fc.property(anyPrevQuad, orderedConvexQuad, (prev, next) => {
        const out = alignCycle(prev, next);
        const k = rotationIndex(next, out);
        expect(k).toBeGreaterThanOrEqual(0);

        // Same winding: the shoelace sign is unchanged.
        expect(Math.sign(signedArea2(out))).toBe(Math.sign(signedArea2(next)));

        const costs = [0, 1, 2, 3].map((j) => cycleCost(prev, rotate(next, j)));
        const best = Math.min(...costs);
        expect(cycleCost(prev, out)).toBeLessThanOrEqual(best);

        // Ties keep rotation 0, which is next itself.
        if (costs[0] <= best) expect(out).toBe(next);
      }),
      RUNS,
    );
  });

  it('returns next itself when prev is null', () => {
    fc.assert(
      fc.property(orderedConvexQuad, (next) => {
        expect(alignCycle(null, next)).toBe(next);
      }),
      RUNS,
    );
  });

  it('keeps rotation 0 on exact ties (all rotations equally far)', () => {
    // Integer rectangles around an integer centre: every rotation costs exactly 4 * (a² + b²).
    const rect = fc.record({
      cx: fc.integer({ min: -50, max: 50 }),
      cy: fc.integer({ min: -50, max: 50 }),
      a: fc.integer({ min: 1, max: 50 }),
      b: fc.integer({ min: 1, max: 50 }),
    });
    fc.assert(
      fc.property(rect, ({ cx, cy, a, b }) => {
        const next: Quad = [
          { x: cx - a, y: cy - b },
          { x: cx + a, y: cy - b },
          { x: cx + a, y: cy + b },
          { x: cx - a, y: cy + b },
        ];
        const c = { x: cx, y: cy };
        expect(alignCycle([c, c, c, c], next)).toBe(next);
      }),
      RUNS,
    );
  });

  it('undoes a rotation by k plus noise below a quarter of the shortest side, matching prev position by position', () => {
    const noise = fc.array(
      fc.record({ r: fc.integer({ min: 0, max: 990 }), t: fc.integer({ min: 0, max: 35_999 }) }),
      { minLength: 4, maxLength: 4 },
    );
    fc.assert(
      fc.property(orderedConvexQuad, fc.integer({ min: 0, max: 3 }), noise, (prev, k, ns) => {
        const quarter = shortestSide(prev) / 4;
        // next[i] is prev[(i + k) % 4] moved by less than a quarter of the shortest side.
        const next: Quad = rotate(prev, k).map((p, i) => {
          const r = (ns[i].r / 1000) * quarter;
          const t = (ns[i].t / 36_000) * 2 * Math.PI;
          return { x: p.x + r * Math.cos(t), y: p.y + r * Math.sin(t) };
        }) as unknown as Quad;

        const out = alignCycle(prev, next);
        for (let i = 0; i < 4; i++) {
          expect(out[i]).toBe(next[(i - k + 4) % 4]);
          expect(Math.hypot(out[i].x - prev[i].x, out[i].y - prev[i].y)).toBeLessThan(quarter);
        }
      }),
      RUNS,
    );
  });
});

// ---------------------------------------------------------------------------
// Property 17
// ---------------------------------------------------------------------------

type RefResult = 'ok' | 'non-finite' | 'area' | 'aspect' | 'not-convex';

/**
 * Independent reference for Requirement 8: non-finite → area → aspect → not-convex.
 * Limits are inclusive (a value equal to the limit is not rejected).
 */
function referenceValidate(q: Quad, minArea: number, minAspect: number): RefResult {
  // 8.4: any NaN / ±Infinity coordinate, checked before everything else.
  if (q.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return 'non-finite';

  // 8.1: shoelace area, rejected only when strictly below the limit.
  let s = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    s += a.x * b.y - b.x * a.y;
  }
  const area = Math.abs(s) / 2;
  if (Number.isNaN(area) || area < minArea) return 'area';

  // 8.2: shortest / longest side, rejected only when strictly below the limit.
  const sides = [0, 1, 2, 3].map((i) => Math.hypot(q[(i + 1) % 4].x - q[i].x, q[(i + 1) % 4].y - q[i].y));
  const ratio = Math.min(...sides) / Math.max(...sides);
  if (Number.isNaN(ratio) || ratio < minAspect) return 'aspect';

  // 8.3: every turn non-zero with one common sign, and no opposite edges touching or crossing.
  const signs = [0, 1, 2, 3].map((i) => Math.sign(turn(q[i], q[(i + 1) % 4], q[(i + 2) % 4])));
  if (signs.some((v) => v === 0)) return 'not-convex';
  if (!signs.every((v) => v === signs[0])) return 'not-convex';
  if (segmentsIntersect(q[0], q[1], q[2], q[3]) || segmentsIntersect(q[1], q[2], q[3], q[0])) return 'not-convex';
  return 'ok';
}

/** Dyadic grid point (step 1/256 in [-1, 2]): sums and products stay exact in doubles. */
const dyadicPoint: fc.Arbitrary<Vec2> = fc
  .record({ xi: fc.integer({ min: -256, max: 512 }), yi: fc.integer({ min: -256, max: 512 }) })
  .map(({ xi, yi }) => ({ x: xi / 256, y: yi / 256 }));

/** Four arbitrary dyadic points: covers bow-ties, collinear and coincident corners. */
const dyadicQuad: fc.Arbitrary<Quad> = fc
  .tuple(dyadicPoint, dyadicPoint, dyadicPoint, dyadicPoint)
  .map((ps): Quad => [ps[0], ps[1], ps[2], ps[3]]);

/** Four arbitrary grid points (step 1e-4, inexact). */
const gridQuad: fc.Arbitrary<Quad> = fc
  .tuple(gridPoint, gridPoint, gridPoint, gridPoint)
  .map((ps): Quad => [ps[0], ps[1], ps[2], ps[3]]);

/** A Convex_Order quad with two adjacent corners swapped: a bow-tie. */
const bowTieQuad: fc.Arbitrary<Quad> = fc
  .tuple(orderedConvexQuad, fc.nat(3))
  .map(([q, i]) => {
    const out = [...q];
    const j = (i + 1) % 4;
    [out[i], out[j]] = [out[j], out[i]];
    return out as unknown as Quad;
  });

/** A Convex_Order quad shrunk about its first corner by 2^-k (k in 4..12): tiny quads. */
const tinyQuad: fc.Arbitrary<Quad> = fc
  .tuple(orderedConvexQuad, fc.integer({ min: 4, max: 12 }))
  .map(([q, k]) => {
    const f = 2 ** -k;
    const o = q[0];
    return q.map((p) => ({ x: o.x + (p.x - o.x) * f, y: o.y + (p.y - o.y) * f })) as unknown as Quad;
  });

/** Axis-aligned rectangle with power-of-two sides at a dyadic origin, in Convex_Order (TL, TR, BR, BL). */
const pow2Rect = fc
  .record({
    xi: fc.integer({ min: 0, max: 64 }),
    yi: fc.integer({ min: 0, max: 64 }),
    a: fc.integer({ min: 0, max: 6 }),
    b: fc.integer({ min: 0, max: 10 }),
    swap: fc.boolean(),
  })
  .map(({ xi, yi, a, b, swap }) => {
    const x0 = xi / 64;
    const y0 = yi / 64;
    const w = 2 ** -(swap ? b : a);
    const h = 2 ** -(swap ? a : b);
    const q: Quad = [
      { x: x0, y: y0 },
      { x: x0 + w, y: y0 },
      { x: x0 + w, y: y0 + h },
      { x: x0, y: y0 + h },
    ];
    return { q, area: w * h, ratio: Math.min(w, h) / Math.max(w, h) };
  });

/** A quad with one coordinate replaced by NaN or ±Infinity. */
const nonFiniteQuad: fc.Arbitrary<Quad> = fc
  .tuple(
    fc.oneof(orderedConvexQuad, dyadicQuad),
    fc.nat(3),
    fc.boolean(),
    fc.constantFrom(Number.NaN, Infinity, -Infinity),
  )
  .map(([q, i, onX, v]) => q.map((p, j) => (j === i ? (onX ? { x: v, y: p.y } : { x: p.x, y: v }) : p)) as unknown as Quad);

/** Min_Quad_Area in [0.001, 0.25] and Min_Aspect_Ratio in [0.05, 1.0], integer-derived. */
const minAreaArb = fc.integer({ min: 1, max: 250 }).map((n) => n / 1000);
const minAspectArb = fc.integer({ min: 50, max: 1000 }).map((n) => n / 1000);

/** A quad and limits, including rectangles sitting exactly on (or just past) a limit. */
const validatorCase: fc.Arbitrary<{ q: Quad; minArea: number; minAspect: number }> = fc.oneof(
  fc.record({
    q: fc.oneof(orderedConvexQuad, convexQuad.map((p): Quad => [p[0], p[1], p[2], p[3]]), bowTieQuad, tinyQuad, dyadicQuad, gridQuad, nonFiniteQuad),
    minArea: minAreaArb,
    minAspect: minAspectArb,
  }),
  // Thin and exact-limit rectangles: limits drawn at, just above, or randomly around the exact values.
  fc
    .tuple(pow2Rect, fc.constantFrom('at', 'above', 'random'), fc.constantFrom('at', 'above', 'random'), minAreaArb, minAspectArb)
    .map(([r, am, rm, ra, rr]) => {
      const pick = (mode: string, exact: number, rand: number): number =>
        mode === 'at' ? exact : mode === 'above' ? exact * (1 + Number.EPSILON) : rand;
      return { q: r.q, minArea: pick(am, r.area, ra), minAspect: pick(rm, r.ratio, rr) };
    }),
);

describe('Property 17: validator matches the reference rules', () => {
  // Feature: portal-gesture, Property 17: Validator matches the reference rules
  it('accepts or rejects exactly as the reference, with the same reason, returning the same quad on success', () => {
    fc.assert(
      fc.property(validatorCase, ({ q, minArea, minAspect }) => {
        const coords = q.map((p) => ({ x: p.x, y: p.y }));
        const expected = referenceValidate(q, minArea, minAspect);
        const res = validateQuad(q, minArea, minAspect);
        if (expected === 'ok') {
          expect(res.ok).toBe(true);
          if (res.ok) expect(res.quad).toBe(q);
        } else {
          expect(res).toEqual({ ok: false, reason: expected });
        }
        // 8.8: corners are untouched.
        for (let i = 0; i < 4; i++) expectSamePoint(q[i], coords[i]);
      }),
      { numRuns: 500 },
    );
  });

  it('does not reject a rectangle whose area and aspect equal the limits exactly', () => {
    fc.assert(
      fc.property(pow2Rect, ({ q, area, ratio }) => {
        // Exactness check: the shoelace area of these rectangles is the exact product w * h.
        expect(Math.abs(signedArea2(q)) / 2).toBe(area);
        const res = validateQuad(q, area, ratio);
        expect(res.ok).toBe(true);
        if (res.ok) expect(res.quad).toBe(q);
        expect(validateQuad(q, area * (1 + Number.EPSILON), ratio)).toEqual({ ok: false, reason: 'area' });
        if (ratio < 1) expect(validateQuad(q, area, ratio * (1 + Number.EPSILON))).toEqual({ ok: false, reason: 'aspect' });
      }),
      RUNS,
    );
  });

  it('checks non-finite before area, area before aspect, aspect before convexity', () => {
    // Bow-tie that is also tiny and thin, with a NaN: non-finite wins.
    const nan: Quad = [{ x: 0, y: 0 }, { x: Number.NaN, y: 0 }, { x: 0, y: 1e-6 }, { x: 1e-3, y: 1e-6 }];
    expect(validateQuad(nan, 0.02, 0.25)).toEqual({ ok: false, reason: 'non-finite' });
    // Tiny, thin bow-tie: area wins.
    const tiny: Quad = [{ x: 0, y: 0 }, { x: 1e-3, y: 1e-6 }, { x: 1e-3, y: 0 }, { x: 0, y: 1e-6 }];
    expect(validateQuad(tiny, 0.02, 0.25)).toEqual({ ok: false, reason: 'area' });
    // Large, thin, non-convex (one reflex corner): aspect wins.
    const thin: Quad = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0.5, y: 0.02 }, { x: 0, y: 0.1 }];
    expect(validateQuad(thin, 0.02, 0.25)).toEqual({ ok: false, reason: 'aspect' });
    // Bow-tie of good size (area 0.2) and aspect (≈ 0.42): not-convex.
    const bow: Quad = [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 0 }, { x: 0, y: 0.6 }];
    expect(validateQuad(bow, 0.02, 0.25)).toEqual({ ok: false, reason: 'not-convex' });
  });
});

// ---------------------------------------------------------------------------
// Property 23
// ---------------------------------------------------------------------------

/** Reversed corner order: [q0, q3, q2, q1] (same cycle, opposite winding). */
function reverseQuad(q: Quad): Quad {
  return [q[0], q[3], q[2], q[1]];
}

/** The quad in all 8 corner orders: 4 rotations of each winding. */
function allOrders(q: Quad): Quad[] {
  const out: Quad[] = [];
  for (const w of [q, reverseQuad(q)]) for (let k = 0; k < 4; k++) out.push(rotate(w, k));
  return out;
}

/** Point a + (b - a) * t / 256 on segment a→b, t in [0, 256]. Exact for dyadic a, b. */
function onSegment(a: Vec2, b: Vec2, t: number): Vec2 {
  return { x: a.x + ((b.x - a.x) * t) / 256, y: a.y + ((b.y - a.y) * t) / 256 };
}

/** Four collinear dyadic points (some may coincide): exact zero area. */
const collinearDyadicQuad: fc.Arbitrary<Quad> = fc
  .tuple(dyadicPoint, dyadicPoint, fc.array(fc.integer({ min: -256, max: 256 }), { minLength: 4, maxLength: 4 }))
  .map(([a, b, ts]) => ts.map((t) => onSegment(a, b, t)) as unknown as Quad);

describe('Property 23: Point_In_Quad_Test is winding-independent and edge-inclusive', () => {
  // Feature: portal-gesture, Property 23: Point_In_Quad_Test is winding-independent and edge-inclusive
  it('gives the same result for every rotation and both windings of an exact (dyadic) quad', () => {
    fc.assert(
      fc.property(fc.oneof(dyadicQuad, pow2Rect.map((r) => r.q)), dyadicPoint, (q, p) => {
        const expected = pointInQuad(p, q);
        for (const o of allOrders(q)) expect(pointInQuad(p, o)).toBe(expected);
      }),
      { numRuns: 500 },
    );
  });

  it('gives the same result for every corner order of a convex quad when the point is not on an edge', () => {
    fc.assert(
      fc.property(orderedConvexQuad, gridPoint, (q, p) => {
        // Points within 1e-9 of an edge line may round differently per winding; skip only the comparison.
        const nearEdge = [0, 1, 2, 3].some((i) => Math.abs(orient(q[i], q[(i + 1) % 4], p)) < 1e-9);
        const expected = pointInQuad(p, q);
        if (!nearEdge) for (const o of allOrders(q)) expect(pointInQuad(p, o)).toBe(expected);
        // Corners lie on two edges and are always inside, in every order.
        for (const o of allOrders(q)) for (const c of q) expect(pointInQuad(c, o)).toBe(true);
      }),
      RUNS,
    );
  });

  it('counts corners, edge midpoints and every exact edge point of a dyadic rectangle as inside', () => {
    fc.assert(
      fc.property(pow2Rect, fc.nat(3), fc.integer({ min: 0, max: 256 }), ({ q }, edge, t) => {
        const a = q[edge];
        const b = q[(edge + 1) % 4];
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const pts = [a, b, mid, onSegment(a, b, t)];
        for (const o of allOrders(q)) for (const p of pts) expect(pointInQuad(p, o)).toBe(true);
        // Just outside the edge (by 2^-20 along the outward normal) is outside.
        const cx = (q[0].x + q[2].x) / 2;
        const cy = (q[0].y + q[2].y) / 2;
        const d = 2 ** -20;
        const out = {
          x: mid.x + (mid.x === cx ? 0 : Math.sign(mid.x - cx) * d),
          y: mid.y + (mid.y === cy ? 0 : Math.sign(mid.y - cy) * d),
        };
        for (const o of allOrders(q)) expect(pointInQuad(out, o)).toBe(false);
      }),
      RUNS,
    );
  });

  it('counts exact edge points of any convex dyadic quad as inside', () => {
    // Snap a convex quad to the 1/256 grid; keep it only when it stays strictly convex (exact arithmetic).
    const snapped = orderedConvexQuad.map(
      (q) => q.map((p) => ({ x: Math.round(p.x * 256) / 256, y: Math.round(p.y * 256) / 256 })) as unknown as Quad,
    );
    fc.assert(
      fc.property(snapped, fc.nat(3), fc.integer({ min: 0, max: 256 }), (q, edge, t) => {
        const convex = [0, 1, 2, 3].every((i) => turn(q[i], q[(i + 1) % 4], q[(i + 2) % 4]) > 0);
        if (!convex) return;
        const p = onSegment(q[edge], q[(edge + 1) % 4], t);
        for (const o of allOrders(q)) expect(pointInQuad(p, o)).toBe(true);
      }),
      RUNS,
    );
  });

  it('returns false for every point of a zero-area quad, including scaleQuad(q, 0) (10.8)', () => {
    fc.assert(
      fc.property(
        fc.oneof(orderedConvexQuad.map((q) => scaleQuad(q, 0)), collinearDyadicQuad),
        fc.oneof(dyadicPoint, gridPoint),
        fc.nat(3),
        (q, p, k) => {
          expect(signedArea2(q)).toBe(0);
          for (const o of allOrders(q)) {
            expect(pointInQuad(p, o)).toBe(false);
            // Not even the quad's own corners.
            expect(pointInQuad(q[k], o)).toBe(false);
          }
        },
      ),
      RUNS,
    );
  });
});

// ---------------------------------------------------------------------------
// Property 24
// ---------------------------------------------------------------------------

interface GlSize { readonly w: number; readonly h: number }

/**
 * A strictly convex quad in GL_Space pixels with every corner in [-w, 2w] x [-h, 2h]: four sorted
 * angles on a rotated ellipse built in canvas units (x / w, y / h), then scaled by (w, h). The
 * ellipse fits in a disc of radius r whose centre keeps the disc inside [-1, 2]^2. Integer-derived.
 */
function glConvexQuad(size: GlSize): fc.Arbitrary<Quad> {
  return fc
    .record({
      ticks: fc.uniqueArray(fc.integer({ min: 0, max: 35_999 }), { minLength: 4, maxLength: 4 }),
      rT: fc.integer({ min: 1, max: 1500 }),
      ryT: fc.integer({ min: 1, max: 100 }),
      rotT: fc.integer({ min: 0, max: 35_999 }),
      cxT: fc.integer({ min: 0, max: 1000 }),
      cyT: fc.integer({ min: 0, max: 1000 }),
    })
    .map(({ ticks, rT, ryT, rotT, cxT, cyT }) => {
      const toRad = (t: number): number => (t / 36_000) * 2 * Math.PI;
      const r = rT / 1000;
      const rx = r;
      const ry = (r * ryT) / 100;
      const cx = -1 + r + ((3 - 2 * r) * cxT) / 1000;
      const cy = -1 + r + ((3 - 2 * r) * cyT) / 1000;
      const cr = Math.cos(toRad(rotT));
      const sr = Math.sin(toRad(rotT));
      return [...ticks]
        .sort((a, b) => a - b)
        .map((t) => {
          const ex = rx * Math.cos(toRad(t));
          const ey = ry * Math.sin(toRad(t));
          return { x: (cx + ex * cr - ey * sr) * size.w, y: (cy + ex * sr + ey * cr) * size.h };
        }) as unknown as Quad;
    });
}

/**
 * Sample points in [-w, 2w] x [-h, 2h]: uniform on a 1/64 px grid, inside the quad (integer
 * convex weights), or offset from an edge by 2·band to 2000·band along the edge normal.
 */
function glSamplePoint(size: GlSize, q: Quad, band: number): fc.Arbitrary<Vec2> {
  const clampRange = (p: Vec2): Vec2 => ({
    x: Math.min(2 * size.w, Math.max(-size.w, p.x)),
    y: Math.min(2 * size.h, Math.max(-size.h, p.y)),
  });
  const uniform = fc
    .record({ nx: fc.integer({ min: 0, max: 3 * size.w * 64 }), ny: fc.integer({ min: 0, max: 3 * size.h * 64 }) })
    .map(({ nx, ny }) => ({ x: -size.w + nx / 64, y: -size.h + ny / 64 }));
  const interior = fc
    .array(fc.integer({ min: 0, max: 1000 }), { minLength: 4, maxLength: 4 })
    .map((ws) => {
      const sum = ws[0] + ws[1] + ws[2] + ws[3] || 1;
      let x = 0;
      let y = 0;
      for (let i = 0; i < 4; i++) {
        x += (q[i].x * ws[i]) / sum;
        y += (q[i].y * ws[i]) / sum;
      }
      return clampRange({ x, y });
    });
  const nearEdge = fc
    .record({ edge: fc.nat(3), t: fc.integer({ min: 0, max: 1024 }), m: fc.integer({ min: 100, max: 100_000 }), out: fc.boolean() })
    .map(({ edge, t, m, out }) => {
      const a = q[edge];
      const b = q[(edge + 1) % 4];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const off = ((out ? 1 : -1) * band * m) / 50;
      return clampRange({ x: a.x + (dx * t) / 1024 - (dy / len) * off, y: a.y + (dy * t) / 1024 + (dx / len) * off });
    });
  return fc.oneof(uniform, interior, nearEdge);
}

/** A canvas up to maxW x maxH, a strictly convex quad on it and a sample point clear of every edge line by band. */
function glCase(maxW: number, maxH: number, band: number): fc.Arbitrary<{ q: Quad; p: Vec2 }> {
  return fc
    .record({ w: fc.integer({ min: 16, max: maxW }), h: fc.integer({ min: 16, max: maxH }) })
    .chain((size) => glConvexQuad(size).chain((q) => glSamplePoint(size, q, band).map((p) => ({ q, p }))));
}

/** True when q is strictly convex (all four turns have the same non-zero sign, double precision). */
function strictlyConvex(q: Quad): boolean {
  const t = [0, 1, 2, 3].map((i) => turn(q[i], q[(i + 1) % 4], q[(i + 2) % 4]));
  return t.every((v) => v > 0) || t.every((v) => v < 0);
}

/** Smallest distance from p to the four edge lines of q (double precision). */
function edgeLineDistance(p: Vec2, q: Quad): number {
  let d = Infinity;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    d = Math.min(d, Math.abs(orient(a, b, p)) / Math.hypot(b.x - a.x, b.y - a.y));
  }
  return d;
}

describe('Property 24: TypeScript and GLSL Point_In_Quad_Test agree', () => {
  // Feature: portal-gesture, Property 24: TypeScript and GLSL Point_In_Quad_Test agree
  it('double transcription equals pointInQuad beyond 1e-4 px of every edge line, in every corner order', () => {
    fc.assert(
      fc.property(glCase(3840, 2160, 1e-4), ({ q, p }) => {
        fc.pre(strictlyConvex(q) && edgeLineDistance(p, q) >= 1e-4);
        for (const o of allOrders(q)) expect(pointInQuadGlslRef(p, o)).toBe(pointInQuad(p, o));
      }),
      { numRuns: 500 },
    );
  });

  it('float32 (Math.fround) transcription equals pointInQuad beyond 1e-2 px for canvases up to 1280 x 720', () => {
    fc.assert(
      fc.property(glCase(1280, 720, 1e-2), ({ q, p }) => {
        fc.pre(strictlyConvex(q) && edgeLineDistance(p, q) >= 1e-2);
        for (const o of allOrders(q)) expect(pointInQuadGlslRef(p, o, Math.fround)).toBe(pointInQuad(p, o));
      }),
      { numRuns: 500 },
    );
  });

  it('source lock: point_in_quad.glsl matches the canonical copy beside pointInQuadGlslRef', () => {
    const src = readFileSync(new URL('../shaders/point_in_quad.glsl', import.meta.url), 'utf8');
    expect(normalizeGlsl(src)).toBe(normalizeGlsl(POINT_IN_QUAD_GLSL_CANONICAL));
    // The normaliser removes comments and whitespace only.
    expect(normalizeGlsl('a /* x */ b // y\n  c')).toBe('abc');
  });
});

// ---------------------------------------------------------------------------
// Property 25
// ---------------------------------------------------------------------------

/** Axis-aligned bounding box of a quad. */
function bbox(q: Quad): { minX: number; maxX: number; minY: number; maxY: number } {
  const xs = q.map((p) => p.x);
  const ys = q.map((p) => p.y);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

/**
 * A point strictly outside the bounding box of q: past one side by m · 2^-e (m in 1..1000, e in
 * 0..40, so from about 1e-12 up to 1000 box units), with the other coordinate anywhere from one box
 * size before to one box size past the box (1/1000 steps). Integer-derived.
 */
function outsideBoxPoint(q: Quad): fc.Arbitrary<Vec2> {
  const b = bbox(q);
  const w = b.maxX - b.minX;
  const h = b.maxY - b.minY;
  return fc
    .record({
      side: fc.nat(3),
      m: fc.integer({ min: 1, max: 1000 }),
      e: fc.integer({ min: 0, max: 40 }),
      t: fc.integer({ min: -1000, max: 2000 }),
    })
    .map(({ side, m, e, t }) => {
      const scale = side < 2 ? w : h;
      const off = m * 2 ** -e * Math.max(scale, 1e-6);
      const ox = b.minX + (w * t) / 1000;
      const oy = b.minY + (h * t) / 1000;
      if (side === 0) return { x: b.minX - off, y: oy };
      if (side === 1) return { x: b.maxX + off, y: oy };
      if (side === 2) return { x: ox, y: b.minY - off };
      return { x: ox, y: b.maxY + off };
    })
    .filter((p) => p.x < b.minX || p.x > b.maxX || p.y < b.minY || p.y > b.maxY);
}

/** Non-zero-area convex quads: Convex_Order quads, GL_Space quads on canvases up to 3840 x 2160, dyadic rectangles. */
const nonZeroConvexQuad: fc.Arbitrary<Quad> = fc.oneof(
  orderedConvexQuad,
  fc
    .record({ w: fc.integer({ min: 16, max: 3840 }), h: fc.integer({ min: 16, max: 2160 }) })
    .chain((size) => glConvexQuad(size)),
  pow2Rect.map((r) => r.q),
);

describe('Property 25: Centroid inside, outside the bounding box outside', () => {
  // Feature: portal-gesture, Property 25: Centroid inside, outside the bounding box outside
  it('pointInQuad(centroid(q), q) is true for every corner order of a non-zero-area convex quad', () => {
    fc.assert(
      fc.property(nonZeroConvexQuad, (q) => {
        fc.pre(strictlyConvex(q) && signedArea2(q) !== 0);
        for (const o of allOrders(q)) expect(pointInQuad(centroid(o), o)).toBe(true);
      }),
      { numRuns: 500 },
    );
  });

  it('pointInQuad is false for every point strictly outside the axis-aligned bounding box, in every corner order', () => {
    fc.assert(
      fc.property(
        nonZeroConvexQuad.chain((q) => outsideBoxPoint(q).map((p) => ({ q, p }))),
        ({ q, p }) => {
          fc.pre(strictlyConvex(q) && signedArea2(q) !== 0);
          for (const o of allOrders(q)) expect(pointInQuad(p, o)).toBe(false);
        },
      ),
      { numRuns: 500 },
    );
  });
});
