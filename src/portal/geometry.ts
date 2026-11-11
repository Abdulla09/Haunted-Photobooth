/** Portal corner geometry: extraction, mirroring, space conversion, ordering, alignment, validation, point-in-quad. */
import type { Landmark } from '../inference/HandTracker.ts';

export interface Vec2 { readonly x: number; readonly y: number }
export type Quad = readonly [Vec2, Vec2, Vec2, Vec2];
export type QuadRejection = 'non-finite' | 'area' | 'aspect' | 'not-convex';
export type QuadCheck =
  | { readonly ok: true; readonly quad: Quad }
  | { readonly ok: false; readonly reason: QuadRejection };

export const INDEX_TIP = 8;
export const THUMB_TIP = 4;
const HAND_LANDMARKS = 21;

/** [hand0 index tip, hand0 thumb tip, hand1 index tip, hand1 thumb tip], x / y only (5.1). Requires 2 hands with ≥ 21 landmarks. */
export function extractCorners(hands: readonly (readonly Landmark[])[]): Quad | null {
  if (hands.length < 2) return null;
  const h0 = hands[0];
  const h1 = hands[1];
  if (!h0 || !h1 || h0.length < HAND_LANDMARKS || h1.length < HAND_LANDMARKS) return null;
  const pt = (l: Landmark): Vec2 => ({ x: l.x, y: l.y });
  return [pt(h0[INDEX_TIP]), pt(h0[THUMB_TIP]), pt(h1[INDEX_TIP]), pt(h1[THUMB_TIP])];
}

/** Mirror_Transform: (1 - x, y), no clamping (5.2). */
export function mirror(p: Vec2): Vec2 {
  return { x: 1 - p.x, y: p.y };
}

/** Screen_Space → GL_Space pixels: (x·w, (1 - y)·h) (5.4). */
export function toGl(p: Vec2, size: { w: number; h: number }): Vec2 {
  return { x: p.x * size.w, y: (1 - p.y) * size.h };
}

/** GL_Space pixels → Screen_Space: (x / w, 1 - y / h). */
export function fromGl(p: Vec2, size: { w: number; h: number }): Vec2 {
  return { x: p.x / size.w, y: 1 - p.y / size.h };
}

/** Twice the signed shoelace area. Positive = clockwise on screen in Screen_Space (y down). */
export function signedArea2(q: Quad): number {
  const [q0, q1, q2, q3] = q;
  return (q0.x * q1.y - q1.x * q0.y) + (q1.x * q2.y - q2.x * q1.y)
       + (q2.x * q3.y - q3.x * q2.y) + (q3.x * q0.y - q0.x * q3.y);
}

/** |signedArea2| / 2. */
export function quadArea(q: Quad): number {
  return Math.abs(signedArea2(q)) / 2;
}

/** Mean of the four corners, fixed summation order. */
export function centroid(q: Quad): Vec2 {
  return {
    x: (q[0].x + q[1].x + q[2].x + q[3].x) / 4,
    y: (q[0].y + q[1].y + q[2].y + q[3].y) / 4,
  };
}

/** c + s·(p − c) for every corner, c = centroid. */
export function scaleQuad(q: Quad, s: number): Quad {
  const c = centroid(q);
  const f = (p: Vec2): Vec2 => ({ x: c.x + s * (p.x - c.x), y: c.y + s * (p.y - c.y) });
  return [f(q[0]), f(q[1]), f(q[2]), f(q[3])];
}

/** Total order on doubles: NaN last, -0 before +0, otherwise numeric. */
function cmpTotal(a: number, b: number): number {
  const an = Number.isNaN(a);
  const bn = Number.isNaN(b);
  if (an || bn) return an === bn ? 0 : an ? 1 : -1;
  if (a < b) return -1;
  if (a > b) return 1;
  if (a === 0) {
    const az = Object.is(a, -0);
    const bz = Object.is(b, -0);
    if (az !== bz) return az ? -1 : 1;
  }
  return 0;
}

/**
 * Requirement 6: permutation in Convex_Order, positive area, first = min y then min x.
 * Deterministic for every permutation of the input; never throws; returns the input objects.
 */
export function orderCorners(points: readonly Vec2[]): Quad {
  // 1. Canonical order: total (y, x) sort, identical for every permutation.
  const canon = points.slice(0, 4).sort((a, b) => cmpTotal(a.y, b.y) || cmpTotal(a.x, b.x));
  // 2. Centroid of the canonical list (fixed summation order).
  const cx = (canon[0].x + canon[1].x + canon[2].x + canon[3].x) / 4;
  const cy = (canon[0].y + canon[1].y + canon[2].y + canon[3].y) / 4;
  // 3. Angle sort about the centroid (ascending = clockwise on screen, y down), ties by canonical index.
  const keyed = canon.map((p, i) => {
    const a = Math.atan2(p.y - cy, p.x - cx);
    return { p, i, a: Number.isNaN(a) ? Infinity : a };
  });
  keyed.sort((u, v) => (u.a < v.a ? -1 : u.a > v.a ? 1 : u.i - v.i));
  // 4. Rotate so the canonical first point leads.
  const start = keyed.findIndex((k) => k.i === 0);
  const at = (j: number): Vec2 => keyed[(start + j) % 4].p;
  return [at(0), at(1), at(2), at(3)];
}

/**
 * The cyclic rotation of `next` (winding kept) with the least summed squared distance to `prev`;
 * `next` when prev is null. Ties keep rotation 0.
 */
export function alignCycle(prev: Quad | null, next: Quad): Quad {
  if (prev === null) return next;
  let bestK = 0;
  let best = Infinity;
  for (let k = 0; k < 4; k++) {
    let cost = 0;
    for (let i = 0; i < 4; i++) {
      const n = next[(i + k) % 4];
      const dx = n.x - prev[i].x;
      const dy = n.y - prev[i].y;
      cost += dx * dx + dy * dy;
    }
    if (Number.isNaN(cost)) cost = Infinity;
    if (k === 0 || cost < best) {
      best = cost;
      bestK = k;
    }
  }
  if (bestK === 0) return next;
  const at = (i: number): Vec2 => next[(i + bestK) % 4];
  return [at(0), at(1), at(2), at(3)];
}

function cross3(o: Vec2, a: Vec2, b: Vec2): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function onSegment(a: Vec2, b: Vec2, p: Vec2): boolean {
  return Math.min(a.x, b.x) <= p.x && p.x <= Math.max(a.x, b.x)
      && Math.min(a.y, b.y) <= p.y && p.y <= Math.max(a.y, b.y);
}

/** Closed-segment intersection test for ab and cd. */
function segmentsIntersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const d1 = cross3(c, d, a);
  const d2 = cross3(c, d, b);
  const d3 = cross3(a, b, c);
  const d4 = cross3(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  if (d1 === 0 && onSegment(c, d, a)) return true;
  if (d2 === 0 && onSegment(c, d, b)) return true;
  if (d3 === 0 && onSegment(a, b, c)) return true;
  if (d4 === 0 && onSegment(a, b, d)) return true;
  return false;
}

/** Requirement 8: non-finite, area, aspect, not-convex, in that order. Returns the same Quad object on success. */
export function validateQuad(q: Quad, minArea: number, minAspect: number): QuadCheck {
  for (const p of q) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return { ok: false, reason: 'non-finite' };
  }
  if (!(quadArea(q) >= minArea)) return { ok: false, reason: 'area' };
  let minSide = Infinity;
  let maxSide = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < minSide) minSide = len;
    if (len > maxSide) maxSide = len;
  }
  if (!(minSide / maxSide >= minAspect)) return { ok: false, reason: 'aspect' };
  let pos = 0;
  let neg = 0;
  for (let i = 0; i < 4; i++) {
    const c = cross3(q[i], q[(i + 1) % 4], q[(i + 2) % 4]);
    if (c > 0) pos++;
    else if (c < 0) neg++;
    else return { ok: false, reason: 'not-convex' };
  }
  if (pos !== 4 && neg !== 4) return { ok: false, reason: 'not-convex' };
  if (segmentsIntersect(q[0], q[1], q[2], q[3]) || segmentsIntersect(q[1], q[2], q[3], q[0])) {
    return { ok: false, reason: 'not-convex' };
  }
  return { ok: true, quad: q };
}

/** Point_In_Quad_Test (10.4), double precision. False for zero or non-finite area. */
export function pointInQuad(p: Vec2, q: Quad): boolean {
  const area2 = signedArea2(q);
  if (!Number.isFinite(area2) || area2 === 0) return false;
  const s = Math.sign(area2);
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    if (!(s * ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) >= 0)) return false;
  }
  return true;
}

const identity = (v: number): number => v;

/**
 * Line-for-line transcription of point_in_quad.glsl; `f` rounds each intermediate
 * (identity = double, Math.fround = highp float). Inputs are rounded too (float uniforms).
 */
export function pointInQuadGlslRef(p: Vec2, q: Quad, f: (v: number) => number = identity): boolean {
  const v = (a: Vec2): Vec2 => ({ x: f(a.x), y: f(a.y) });
  const pp = v(p);
  const q0 = v(q[0]);
  const q1 = v(q[1]);
  const q2 = v(q[2]);
  const q3 = v(q[3]);
  // float pqCross(vec2 a, vec2 b, vec2 p) { return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x); }
  const pqCross = (a: Vec2, b: Vec2, c: Vec2): number =>
    f(f(f(b.x - a.x) * f(c.y - a.y)) - f(f(b.y - a.y) * f(c.x - a.x)));
  // float area2 = (q0.x * q1.y - q1.x * q0.y) + (q1.x * q2.y - q2.x * q1.y)
  //             + (q2.x * q3.y - q3.x * q2.y) + (q3.x * q0.y - q0.x * q3.y);
  const t0 = f(f(q0.x * q1.y) - f(q1.x * q0.y));
  const t1 = f(f(q1.x * q2.y) - f(q2.x * q1.y));
  const t2 = f(f(q2.x * q3.y) - f(q3.x * q2.y));
  const t3 = f(f(q3.x * q0.y) - f(q0.x * q3.y));
  const area2 = f(f(f(t0 + t1) + t2) + t3);
  // if (area2 == 0.0) return false;
  if (area2 === 0) return false;
  // float s = sign(area2);
  const s = Math.sign(area2);
  // return s * pqCross(q0, q1, p) >= 0.0 && s * pqCross(q1, q2, p) >= 0.0
  //     && s * pqCross(q2, q3, p) >= 0.0 && s * pqCross(q3, q0, p) >= 0.0;
  return f(s * pqCross(q0, q1, pp)) >= 0 && f(s * pqCross(q1, q2, pp)) >= 0
      && f(s * pqCross(q2, q3, pp)) >= 0 && f(s * pqCross(q3, q0, pp)) >= 0;
}

/**
 * Canonical copy of src/shaders/point_in_quad.glsl for the source-lock test (10.5).
 * Compare with `normalizeGlsl` on both sides; edit together with pointInQuadGlslRef.
 */
export const POINT_IN_QUAD_GLSL_CANONICAL = `
float pqCross(vec2 a, vec2 b, vec2 p) { return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x); }
bool pointInQuad(vec2 p, vec2 q0, vec2 q1, vec2 q2, vec2 q3) {
  float area2 = (q0.x * q1.y - q1.x * q0.y) + (q1.x * q2.y - q2.x * q1.y)
              + (q2.x * q3.y - q3.x * q2.y) + (q3.x * q0.y - q0.x * q3.y);
  if (area2 == 0.0) return false;
  float s = sign(area2);
  return s * pqCross(q0, q1, p) >= 0.0 && s * pqCross(q1, q2, p) >= 0.0
      && s * pqCross(q2, q3, p) >= 0.0 && s * pqCross(q3, q0, p) >= 0.0;
}
float segDist(vec2 p, vec2 a, vec2 b) {
  vec2 ab = b - a;
  float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
  return length(p - a - t * ab);
}
`;

/** Strips `//` and block comments and all whitespace, for the source-lock comparison. */
export function normalizeGlsl(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').replace(/\s+/g, '');
}
