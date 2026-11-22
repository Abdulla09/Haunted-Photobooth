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
  /** Slack: the centre line sags this far along n (cm) in the middle of the arc (full wraps: toward the front). */
  sag: number;
  /** Width lost toward the face front, 0..1 (gaps between the strips there). */
  narrow: number;
}

/*
 * Decay features (rest model cm, mirrored canonical space: the wearer's left
 * eye is at -x). The builder carves them into the wrap mesh
 * (scripts/build-procedural-mummy.mjs FEATURES, stored in the header); the
 * shader shades them.
 */
/** The glowing eyeball: centre xyz, radius; socket carve radius; gaze (model, unit-ish). */
export const GLOW_EYE = { centre: [-3.15, 2.62, 3.85] as V3, radius: 1.5, socket: 2.0, gaze: [0.04, -0.03, 1] as V3 };
/** The other eye: a dark slit (ellipsoid centre, radii). */
export const SLIT_EYE = { centre: [3.15, 2.62, 4.3] as V3, radii: [1.45, 0.3, 1.1] as V3 };
/** The always-open mouth cavity (ellipsoid centre, radii). */
export const MOUTH = { centre: [0, -4.3, 4.5] as V3, radii: [2.3, 1.3, 2.5] as V3 };
/** The collapsed nasal cavity: two ellipsoids at centre.x -/+ spread. */
export const NOSE = { centre: [0, -1.35, 6.3] as V3, radii: [0.55, 1.1, 1.4] as V3, spread: 0.3 };
/** The lip line (rest y): the binding splits there, the lower part follows the jaw. */
export const MOUTH_Y = -4.28;
/**
 * Neck base (rest model y, cm): below .x the flared, bandaged base is drawn
 * down to just over the shirt's crew-neck line (neckBase.ts, the line where
 * the figure hides the neck); .y unused; without a segmenter it fades out
 * between .z and .w instead.
 */
export const MUMMY_NECK_BASE: readonly [number, number, number, number] = [-9.5, 0, -15.8, -18.6];
/** The neck hangs from the neck pivot (neckBase.ts hangPoint): rigid with the head above rest y [0], upright on the shoulders below [1]. */
export const MUMMY_HANG: readonly [number, number] = [-10.5, -16];
/** Shoulder strips: extra bands over the flared base (y range, tilt about z, narrowing), crossing the neck bands. */
export const SHOULDER_BANDS: ReadonlyArray<readonly [number, number, number, number]> = [
  [-20.2, -15.6, -0.24, 0.1],
  [-24.5, -19.4, 0.1, 0],
];
/** Neck wrap tilt (radians about z): the neck bands spiral down diagonally. */
export const NECK_TILT = 0.28;

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const norm3 = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot3 = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** The arc reference direction: +z (the face front) projected into the strip plane (+y when n is along z). */
function frontRef(n: V3): V3 {
  const a: V3 = Math.abs(n[2]) < 0.95 ? [0, 0, 1] : [0, 1, 0];
  const k = dot3(a, n);
  return norm3([a[0] - n[0] * k, a[1] - n[1] * k, a[2] - n[2] * k]);
}

/** Full wrap covering rest y lo..hi through the head centre axis, tilted about x / z. */
function band(lo: number, hi: number, tiltX = 0, tiltZ = 0, narrow = 0, sag = 0): Strip {
  const n = norm3([-Math.sin(tiltZ), Math.cos(tiltX) * Math.cos(tiltZ), Math.sin(tiltX)]);
  const q: V3 = [0, (lo + hi) / 2 - STRIP_CENTER[1], 0];
  return { n, o: dot3(q, n), w: (hi - lo) * n[1], u: frontRef(n), a0: -Math.PI, a1: Math.PI, sag, narrow };
}

/** Partial wrap centred at the back (angle pi from the front), leaving `open` radians at the front. */
function backBand(lo: number, hi: number, open: number, tiltX = 0): Strip {
  const s = band(lo, hi, tiltX);
  return { ...s, a0: open / 2, a1: TAU - open / 2 };
}

/**
 * A strip crossing the face through rest point p, running at `deg` degrees
 * in the face plane (0 = horizontal, + = rising toward +x), `span` radians of
 * arc centred on p's direction (+ shift), tipped `tip` radians so its plane is
 * not through the view axis.
 */
function across(p: V3, deg: number, w: number, span: number, sag = 0, tip = 0, shift = 0): Strip {
  const d: V3 = [Math.cos(deg * DEG), Math.sin(deg * DEG), 0];
  let n = norm3(cross(d, [0, 0, 1]));
  n = norm3([n[0], n[1], n[2] + Math.tan(tip)]);
  const u0 = frontRef(n);
  const q = sub3(p, STRIP_CENTER);
  const v = cross(n, u0);
  const ap = Math.atan2(dot3(q, v), dot3(q, u0)) + shift;
  return { n, o: dot3(q, n), w, u: u0, a0: ap - span / 2, a1: ap + span / 2, sag, narrow: 0 };
}

interface StripLocal {
  q: V3;
  /** Signed distance from the (sagged) centre plane, cm. */
  across: number;
  /** Angle from a0. */
  ang: number;
  /** In-plane direction's z (1 = facing the front). */
  front: number;
}

function local(s: Strip, p: V3): StripLocal {
  const q = sub3(p, STRIP_CENTER);
  const v = cross(s.n, s.u);
  const a = Math.atan2(dot3(q, v), dot3(q, s.u));
  const ang = (((a - s.a0) % TAU) + TAU) % TAU;
  const k = dot3(q, s.n);
  const qp: V3 = [q[0] - s.n[0] * k, q[1] - s.n[1] * k, q[2] - s.n[2] * k];
  const front = qp[2] / Math.max(Math.hypot(qp[0], qp[1], qp[2]), 1e-6);
  const full = s.a1 - s.a0 >= TAU - 1e-3;
  const sagF = full ? 0.5 + 0.5 * front : Math.sin(Math.PI * Math.min(Math.max(ang / (s.a1 - s.a0), 0), 1));
  return { q, across: k - s.o - s.sag * sagF, ang, front };
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Half-width of strip s where its in-plane direction has z = front (the shader's formula, before the ragged edge). */
export function stripHalfWidth(s: Strip, front: number): number {
  return 0.5 * s.w * (1 - s.narrow * smooth(0.3, 0.9, front));
}

/** Signed distance from the strip's (sagged) centre plane, cm. */
export function stripAcross(s: Strip, p: V3): number {
  return local(s, p).across;
}

/** Angle of p around the strip axis, in [a0, a0 + 2 pi). */
export function stripAngle(s: Strip, p: V3): number {
  return s.a0 + local(s, p).ang;
}

export function stripCovers(s: Strip, p: V3): boolean {
  const l = local(s, p);
  if (Math.abs(l.across) > stripHalfWidth(s, l.front)) return false;
  return s.a1 - s.a0 >= TAU - 1e-3 || l.ang <= s.a1 - s.a0;
}

/** Index of the topmost strip covering p, or -1 (the decayed flesh shows). */
export function topStrip(strips: readonly Strip[], p: V3): number {
  for (let i = strips.length - 1; i >= 0; i--) if (stripCovers(strips[i], p)) return i;
  return -1;
}

/** Face-front points no strip covers: the glowing eye, the mouth, the nasal cavity, the inner end of the slit eye. */
export const KEEP_OPEN: readonly V3[] = [
  [GLOW_EYE.centre[0], GLOW_EYE.centre[1], 5.0],
  [GLOW_EYE.centre[0] - 0.8, GLOW_EYE.centre[1] + 0.3, 4.6],
  [0, MOUTH.centre[1], 6.0],
  [-1.2, MOUTH.centre[1], 5.8],
  [1.2, MOUTH.centre[1], 5.8],
  [0, NOSE.centre[1], 6.5],
  [SLIT_EYE.centre[0] - 0.9, SLIT_EYE.centre[1] + 0.1, 4.4],
];
/** A face-front point the slack strip covers: the outer half of the slit eye. */
export const SLIT_COVERED: V3 = [SLIT_EYE.centre[0] + 0.8, SLIT_EYE.centre[1], 4.2];

export const BACK_DIAGONALS = 5;

/**
 * The strip list, deterministic for a seed (bottom first): full base wraps
 * around the head and spiralling down the neck, narrowing at the front so the
 * decayed flesh shows between them; partial bands behind the eyes and mouth;
 * two bands over the flared neck base and the shoulders; hand-placed strips crossing the face at many angles (one slack strip over
 * the slit eye); a few random diagonals over the back. Strips later in the
 * list lie on top.
 */
export function buildStrips(seed = 0x4d554d59): Strip[] {
  const rnd = mulberry32(seed);
  const r = (a: number, b: number): number => a + (b - a) * rnd();
  const tilt = (): number => r(-0.05, 0.05);
  const neck = (lo: number, hi: number): Strip => band(lo, hi, tilt(), NECK_TILT + tilt() * 0.5, 0.1);
  const base: Strip[] = [
    band(11.0, 16.8, tilt(), tilt()),
    band(7.2, 11.6, tilt(), tilt(), 0.4, -0.2),
    band(4.1, 7.9, tilt(), tilt(), 0.5, -0.15),
    backBand(1.2, 4.6, 1.5, tilt()),
    band(-1.2, 1.6, tilt(), tilt(), 0.55),
    band(-3.7, -0.9, tilt(), tilt() + 0.06, 0.72, -0.2),
    backBand(-5.6, -3.0, 1.35),
    band(-8.4, -5.0, tilt(), tilt(), 0.45),
    neck(-11.0, -5.8),
    neck(-14.3, -10.2),
    neck(-17.6, -13.5),
    neck(-22.0, -16.8),
  ];
  for (let i = base.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [base[i], base[j]] = [base[j], base[i]];
  }
  const back: Strip[] = [];
  for (let tries = 0; back.length < BACK_DIAGONALS && tries < 2000; tries++) {
    const ny = r(0.35, 0.85) * (rnd() < 0.5 ? -1 : 1);
    const az = r(Math.PI * 0.6, Math.PI * 1.4); // normals pointing to the back / sides: the strip crosses the back
    const h = Math.sqrt(1 - ny * ny);
    const n = norm3([h * Math.sin(az), ny, h * Math.cos(az)]);
    const s: Strip = { n, o: r(-3.5, 3.5), w: r(3.0, 4.2), u: frontRef(n), a0: 0, a1: 0, sag: r(-0.3, 0.3), narrow: 0 };
    const a = r(-Math.PI, Math.PI);
    s.a0 = a;
    s.a1 = a + r(2.4, 4.6);
    if (KEEP_OPEN.some((p) => stripCovers(s, p))) continue;
    back.push(s);
  }
  const face: Strip[] = [
    across([-2.0, 9.6, 5.0], 12, 2.8, 2.5, 0.2),
    across([1.4, 6.6, 6.0], -34, 2.5, 2.3, 0, 0.1),
    across([0.8, 0.9, 7.0], -52, 2.5, 1.9, -0.25, -0.05),
    across([-4.7, -5.0, 3.8], 66, 2.3, 1.0, 0.3),
    across([4.7, -4.6, 3.6], -72, 2.1, 1.5, -0.2),
    across([0, -7.2, 5.0], 18, 2.5, 2.3, 0.15),
    across([0.3, -2.75, 6.4], -6, 1.4, 0.9, -0.1),
    // the slack strip over the slit eye: rising toward the outside, drooping in the middle
    across([4.2, 2.3, 4.2], 27, 2.2, 0.8, 0.4),
  ];
  const shoulders = SHOULDER_BANDS.map(([lo, hi, tz, nw]) => band(lo, hi, 0, tz, nw));
  return [...base, ...shoulders, ...back, ...face];
}

/** Packs strips for the shader: per strip vec4 (n, o), vec4 (u, w), vec4 (a0, a1, sag, narrow). */
export function packStrips(strips: readonly Strip[], out = new Float32Array(strips.length * 12)): Float32Array {
  strips.forEach((s, i) => {
    out.set([s.n[0], s.n[1], s.n[2], s.o, s.u[0], s.u[1], s.u[2], s.w, s.a0, s.a1, s.sag, s.narrow], i * 12);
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
