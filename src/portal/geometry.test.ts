import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Landmark } from '../inference/HandTracker.ts';
import {
  alignCycle,
  extractCorners,
  fromGl,
  INDEX_TIP,
  mirror,
  orderCorners,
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
  });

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
