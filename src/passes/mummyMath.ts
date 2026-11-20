import { mulberry32 } from '../app/rng.ts';
import type { V3 } from './maskFit.ts';

/*
 * Mummy mask helpers (MummyPass). The wrap mesh (public/models/mummy.*,
 * scripts/build-procedural-mummy.mjs) lives in the mirrored canonical face
 * space; its front is bound to the 468 canonical landmarks (rest positions in
 * the asset header, already mirrored: landmark i sits at (-x, y, z) of the
 * canonical model). Per frame liveDeltas() turns the smoothed live landmarks
 * into model-space offsets of each landmark from where the rigid face matrix
 * puts it; the vertex shader moves every bound vertex by its weighted
 * landmark offsets, so the bandaged face follows the jaw, mouth and brows.
 *
 * The bandage strips are not geometry: the fragment shader evaluates a strip
 * field on the rest surface. Each strip is a band around the head between two
 * parallel planes (normal n, centre offset o from STRIP_CENTER, width w),
 * limited to an arc of angles around n (a0 .. a1, measured from u toward
 * n x u); strips later in the list lie on top.
 */

/** Strip field centre (canonical cm, inside the head at eye height). */
export const STRIP_CENTER: V3 = [0, 2, -4];

export interface Strip {
  n: V3;
  o: number;
  w: number;
  /** Arc reference direction (unit, perpendicular to n). */
  u: V3;
  /** Arc start and end, radians (a1 - a0 >= 2 pi: a full wrap). */
  a0: number;
  a1: number;
}

/** Front-of-face band edges (rest y at the face front, cm): the eye slit and the mouth slit between them. */
export const EYE_SLIT: readonly [number, number] = [2.4, 2.95];
export const MOUTH_SLIT: readonly [number, number] = [-4.45, -4.1];
/** Mouth slit half-width at rest, cm. */
export const MOUTH_HALF_W = 2.0;
/**
 * Neck tuck (rest model y, cm): below .x the neck wrap starts to vanish where
 * the camera shows clothing in front of it, fully below .y; .z .. .w: the
 * wrap's bottom end fades out regardless (under the collar).
 */
export const NECK_TUCK: readonly [number, number, number, number] = [-10.6, -12.2, -18.5, -20.8];
/** Neck wrap tilt (radians about z): the neck bands spiral down diagonally. */
export const NECK_TILT = 0.28;

const TAU = Math.PI * 2;
const norm3 = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot3 = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** A reference direction perpendicular to n. */
function perp(n: V3): V3 {
  const a: V3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1];
  return norm3(cross(a, n));
}

/** Horizontal band covering rest y lo..hi through the head centre axis, tilted about x / z. */
function band(lo: number, hi: number, tiltX = 0, tiltZ = 0): Strip {
  const n = norm3([-Math.sin(tiltZ), Math.cos(tiltX) * Math.cos(tiltZ), Math.sin(tiltX)]);
  const mid: V3 = [0, (lo + hi) / 2, STRIP_CENTER[2]];
  const q: V3 = [mid[0] - STRIP_CENTER[0], mid[1] - STRIP_CENTER[1], mid[2] - STRIP_CENTER[2]];
  return { n, o: dot3(q, n), w: (hi - lo) * n[1], u: perp(n), a0: -Math.PI, a1: Math.PI };
}

/** Signed distance from the strip's centre plane, cm. */
export function stripAcross(s: Strip, p: V3): number {
  const q: V3 = [p[0] - STRIP_CENTER[0], p[1] - STRIP_CENTER[1], p[2] - STRIP_CENTER[2]];
  return dot3(q, s.n) - s.o;
}

/** Angle of p around the strip axis, in [a0, a0 + 2 pi). */
export function stripAngle(s: Strip, p: V3): number {
  const q: V3 = [p[0] - STRIP_CENTER[0], p[1] - STRIP_CENTER[1], p[2] - STRIP_CENTER[2]];
  const v = cross(s.n, s.u);
  const a = Math.atan2(dot3(q, v), dot3(q, s.u));
  return s.a0 + ((((a - s.a0) % TAU) + TAU) % TAU);
}

export function stripCovers(s: Strip, p: V3): boolean {
  if (Math.abs(stripAcross(s, p)) > s.w / 2) return false;
  return s.a1 - s.a0 >= TAU || stripAngle(s, p) <= s.a1;
}

/** Index of the topmost strip covering p, or -1. */
export function topStrip(strips: readonly Strip[], p: V3): number {
  for (let i = strips.length - 1; i >= 0; i--) if (stripCovers(strips[i], p)) return i;
  return -1;
}

/** Face-front points the diagonal strips must leave open (the eye and mouth slits). */
export const KEEP_OPEN: readonly V3[] = [
  ...[1.2, 2.2, 3.2, 4.2, 5.0].flatMap((x): V3[] => [[x, 2.65, 4.2], [-x, 2.65, 4.2]]),
  ...[-2.6, -1.3, 0, 1.3, 2.6].map((x): V3 => [x, -4.28, 5.6]),
];

export const DIAGONAL_COUNT = 9;

/**
 * The strip list, deterministic for a seed: a filler band behind each slit
 * (lowest), the horizontal base wraps in a shuffled order (so neighbouring
 * edges overlap either way), then DIAGONAL_COUNT diagonal / partial strips on
 * top that keep the eye and mouth slits open.
 */
export function buildStrips(seed = 0x4d554d59): Strip[] {
  const rnd = mulberry32(seed);
  const r = (a: number, b: number): number => a + (b - a) * rnd();
  const fillers = [band(EYE_SLIT[0] - 0.3, EYE_SLIT[1] + 0.3), band(MOUTH_SLIT[0] - 0.3, MOUTH_SLIT[1] + 0.3)];
  // Base wraps: edges exactly on the slits at the front (flat there), tilted elsewhere.
  // Tilts stay small (an edge moves ~8 sin(tilt) cm at the back / sides); neighbours overlap ~0.7 cm.
  const tilt = (): number => r(-0.04, 0.04);
  // The neck bands are parallel diagonals (a spiral wrap), each ~3.8 cm wide, overlapping ~0.8 cm.
  const neck = (lo: number, hi: number): Strip => band(lo, hi, tilt(), NECK_TILT + tilt() * 0.5);
  const base: Strip[] = [
    band(EYE_SLIT[1], 6.4),
    band(5.7, 9.4, tilt(), tilt()),
    band(8.7, 12.3, tilt(), tilt()),
    band(11.5, 16.5, tilt()),
    band(-0.7, EYE_SLIT[0]),
    band(MOUTH_SLIT[1], -0.3),
    band(-8.0, MOUTH_SLIT[0]),
    neck(-11.0, -5.8),
    neck(-14.3, -10.2),
    neck(-17.6, -13.5),
    neck(-22.0, -16.8),
  ];
  for (let i = base.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [base[i], base[j]] = [base[j], base[i]];
  }
  const diag: Strip[] = [];
  for (let tries = 0; diag.length < DIAGONAL_COUNT && tries < 2000; tries++) {
    const ny = r(0.35, 0.85) * (rnd() < 0.5 ? -1 : 1);
    const az = r(0, TAU);
    const h = Math.sqrt(1 - ny * ny);
    const n = norm3([h * Math.cos(az), ny, h * Math.sin(az)]);
    const u = perp(n);
    const full = rnd() < 0.3;
    const a0 = r(-Math.PI, Math.PI);
    const s: Strip = { n, o: r(-4.5, 4.5), w: r(3.4, 4.4), u, a0, a1: full ? a0 + TAU : a0 + r(2.6, 5.2) };
    if (KEEP_OPEN.some((p) => stripCovers(s, p))) continue;
    diag.push(s);
  }
  return [...fillers, ...base, ...diag];
}

/** Packs strips for the shader: per strip vec4 (n, o), vec4 (u, w), vec4 (a0, a1, 0, 0). */
export function packStrips(strips: readonly Strip[], out = new Float32Array(strips.length * 12)): Float32Array {
  strips.forEach((s, i) => {
    out.set([s.n[0], s.n[1], s.n[2], s.o, s.u[0], s.u[1], s.u[2], s.w, s.a0, s.a1, 0, 0], i * 12);
  });
  return out;
}

// ---------------------------------------------------------------- live landmark offsets

export const MUMMY_LANDMARKS = 468;
/** Landmarks that barely move with expressions: eye corners, nose bridge and tip, forehead. */
export const STABLE_LANDMARKS = [33, 133, 263, 362, 6, 168, 197, 1, 9, 151] as const;
/** Each landmark offset is clamped to this length, cm. */
export const MAX_DELTA_CM = 2.6;
/** RMS stable-landmark residual (cm) at which the live offsets start / finish fading out (matrix and landmarks disagree). */
export const GATE_CM: readonly [number, number] = [1.2, 2.2];

/**
 * Model-space offsets (out: 468 * 4, w = 0) of the live landmarks from the
 * rigidly posed rest landmarks. `landmarks`: the smoothed mirrored
 * normalized landmarks (x right, y down); `matrix`: the mirrored face matrix
 * (model -> camera cm); projection: vertical fov `fovyRad`, `aspect` w / h.
 * Each live landmark is unprojected at the depth of its rigid position (the
 * offsets lie in the image plane), mapped back to model space, recentred on
 * the stable landmarks' mean offset, clamped to MAX_DELTA_CM and faded out
 * when the stable landmarks disagree with the matrix (GATE_CM). Returns the
 * gate 0..1 (0 = all offsets zero).
 */
export function liveDeltas(
  landmarks: ArrayLike<number>,
  matrix: ArrayLike<number>,
  rest: ArrayLike<number>,
  aspect: number,
  fovyRad: number,
  out: Float32Array,
): number {
  out.fill(0);
  const m = matrix;
  const s2 = m[0] * m[0] + m[1] * m[1] + m[2] * m[2];
  const f = 1 / Math.tan(fovyRad / 2);
  if (!(s2 > 1e-12) || !(aspect > 0) || !Number.isFinite(f)) return 0;
  for (let i = 0; i < MUMMY_LANDMARKS; i++) {
    const rx = rest[i * 3], ry = rest[i * 3 + 1], rz = rest[i * 3 + 2];
    const px = m[0] * rx + m[4] * ry + m[8] * rz + m[12];
    const py = m[1] * rx + m[5] * ry + m[9] * rz + m[13];
    const pz = m[2] * rx + m[6] * ry + m[10] * rz + m[14];
    const lu = landmarks[i * 3], lv = landmarks[i * 3 + 1];
    if (!(pz < -1) || !Number.isFinite(lu) || !Number.isFinite(lv)) continue;
    const X = ((2 * lu - 1) * -pz * aspect) / f;
    const Y = ((1 - 2 * lv) * -pz) / f;
    const dx = X - px, dy = Y - py;
    // model delta = R^T d / s = M3^T d / s^2 (M3 = s R)
    out[i * 4] = (m[0] * dx + m[1] * dy) / s2;
    out[i * 4 + 1] = (m[4] * dx + m[5] * dy) / s2;
    out[i * 4 + 2] = (m[8] * dx + m[9] * dy) / s2;
  }
  let mx = 0, my = 0, mz = 0;
  for (const i of STABLE_LANDMARKS) {
    mx += out[i * 4];
    my += out[i * 4 + 1];
    mz += out[i * 4 + 2];
  }
  const k = STABLE_LANDMARKS.length;
  mx /= k;
  my /= k;
  mz /= k;
  let ss = 0;
  for (const i of STABLE_LANDMARKS) ss += out[i * 4] ** 2 + out[i * 4 + 1] ** 2 + out[i * 4 + 2] ** 2;
  const rms = Math.sqrt(ss / k);
  const t = Math.min(Math.max((GATE_CM[1] - rms) / (GATE_CM[1] - GATE_CM[0]), 0), 1);
  const gate = Number.isFinite(rms) ? t * t * (3 - 2 * t) : 0;
  for (let i = 0; i < MUMMY_LANDMARKS; i++) {
    let x = out[i * 4] - mx, y = out[i * 4 + 1] - my, z = out[i * 4 + 2] - mz;
    const l = Math.hypot(x, y, z);
    const c = l > MAX_DELTA_CM ? MAX_DELTA_CM / l : 1;
    x *= c * gate;
    y *= c * gate;
    z *= c * gate;
    out[i * 4] = Number.isFinite(x) ? x : 0;
    out[i * 4 + 1] = Number.isFinite(y) ? y : 0;
    out[i * 4 + 2] = Number.isFinite(z) ? z : 0;
  }
  return gate;
}

/** A vertex's offset: the weighted sum of its landmarks' offsets (the vertex shader's formula). */
export function bindOffset(deltas: ArrayLike<number>, joints: ArrayLike<number>, weights: ArrayLike<number>): [number, number, number] {
  const o: [number, number, number] = [0, 0, 0];
  for (let k = 0; k < 4; k++) for (let c = 0; c < 3; c++) o[c] += weights[k] * deltas[joints[k] * 4 + c];
  return o;
}
