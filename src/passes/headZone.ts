/*
 * Head zone: the region where person pixels are treated as background by
 * ComicFigurePass (hair, ears, the back of the head and the neck are not
 * covered by the skull; SkullPass draws the skull on top of the hole).
 *
 * Built in 3D from the mirrored face matrix (the one SkullPass uses), so it
 * follows yaw, pitch and roll. Two kinds of hiding:
 *   - hard: inside the projected head ellipsoid (hair, ears, the back of the
 *     head) above the chin line, every person pixel is hidden; above the head
 *     centre the hard zone grows to crown radii (hair sticking up). The
 *     silhouette of an ellipsoid seen from the camera centre is a conic,
 *     here an ellipse (centre + 2x2 quadratic form). Below the chin line
 *     (a short band between two projected points) the ellipse turns soft;
 *   - soft (skin-aware): in a band just outside the head ellipse (ears that
 *     stick out, the jaw line), in the ellipse below the chin, and in a
 *     tapered neck capsule, only pixels whose camera colour looks like skin
 *     (or dark neck shadow in the upper neck) are hidden (skinTone.ts and
 *     comic_figure.frag.glsl); under the chin and in the neck, so is every
 *     pixel whose colour does not match the clothing sampled below the neck
 *     (clothTone.ts: dark neck skin in shadow, the inside of the collar).
 *     Shirts and collars stay comic-styled. The neck region is the
 *     capsule cut by a crew-neck-like neckline arc (high at the sides of the
 *     neck, dipping at the front) with the corners rounded, and it fades
 *     out over ~1 cm inside its boundary, so wherever the clothing test
 *     fails the hidden neck ends in a soft rounded neckline, never a box.
 *     Its top follows the head; its bottom hangs below the top along
 *     the camera's down axis (the real neck turns much less than the head).
 *
 * Zone space: the face projection without the aspect, x right, y up:
 * (f x / -z, f y / -z) for a camera-space point, f = 1 / tan(fovy / 2). That
 * is (ndc.x * aspect, ndc.y), so the shader gets it from uv as
 * (uv * 2 - 1) * (aspect, 1), and the shapes are round on screen.
 *
 * The canonical shapes are symmetric about x = 0, so the mirrored matrix
 * (S M S) can be applied to them directly (see poseMath.ts).
 *
 * zoneWeights() mirrors the shader's region weights (without the
 * screen-space antialiasing) for the tests.
 */
import { FACE_FOVY_RAD, FACE_NEAR } from './faceProjection.ts';

export type Vec3 = readonly [number, number, number];

export const HEAD_ZONE = {
  /** Head ellipsoid centre, canonical cm (behind the eyes, a little above them). */
  center: [0, 2.5, -4] as Vec3,
  /** Ellipsoid radii, canonical cm (x: ear to ear plus hair and ear margin, y: chin to crown plus hair, z: nose to the back of the head). */
  radii: [12, 13.5, 12.5] as Vec3,
  /** Chin line: hard hiding above chinTop, skin-aware below chinBottom (canonical y at chinZ, cm). */
  chinTop: -8.5,
  chinBottom: -10.5,
  chinZ: 2,
  /**
   * Crown cap: above the head centre (on screen) the hard zone reaches this many ellipse radii,
   * so hair sticking up above the ellipse is hidden too (blended in from crownUp[0] to crownUp[1]
   * of the upward direction cosine).
   */
  crown: 1.1,
  crownUp: [0.25, 0.65] as readonly [number, number],
  /** Skin-aware band outside the head ellipse, in ellipse radii: full to bandInner, gone at bandOuter. */
  bandInner: 1.06,
  bandOuter: 1.18,
  /** Neck capsule top: the head's pivot under the skull, canonical cm (on the ellipsoid's vertical axis). */
  neckTop: [0, -7, -4] as Vec3,
  /** Neck length below the top, cm, along the camera's down axis (unrotated): ends at the collar. */
  neckLength: 11,
  /** Neck radius at the top and the bottom, cm (tapered: narrow under the jaw, flaring toward the collar). */
  neckRadiusTop: 6,
  neckRadiusBottom: 7.25,
  /** Soft falloff width, cm, inside the neck region's boundary (sides and neckline). */
  neckFeather: 1,
  /**
   * Neckline: the neck region's lower boundary, a crew-neck-like arc in axis fractions,
   * t(u) = centre - (centre - side) u^2, u = lateral offset / bottom radius (clamped to 1):
   * high at the sides of the neck, dipping at the front. Below it the shirt is kept whatever
   * the clothing test says, so the region never ends in vertical capsule sides.
   */
  neckLineSide: 0.6,
  neckLineCentre: 0.97,
  /** Rounding radius, cm, where the neck sides meet the neckline (no corners). */
  neckCorner: 2.5,
  /** Dark neck shadow counts as skin above this fraction of the length (fully above shadowStart). */
  neckShadowStart: 0.35,
  neckShadowEnd: 0.6,
} as const;

export type HeadZoneConfig = typeof HEAD_ZONE;

/** Zone-space projection gain (f = 1 / tan(fovy / 2)). */
export const ZONE_F = 1 / Math.tan(FACE_FOVY_RAD / 2);

export interface HeadEllipse {
  /** Ellipse centre, zone space. */
  center: [number, number];
  /** Symmetric quadratic form (exx, exy, eyy): inside when d^T E d < 1, d = p - center. */
  e: [number, number, number];
  /** Chin line, zone space: hard above a, skin-aware below b (linear in between along a -> b). */
  chinA: [number, number];
  chinB: [number, number];
}

export interface NeckCapsule {
  /** Top and bottom of the axis, zone space. */
  a: [number, number];
  b: [number, number];
  /** Radius at the top and at the bottom, zone space. */
  ra: number;
  rb: number;
  /** Soft falloff width, zone space. */
  feather: number;
  /** One centimetre at the neck's depth, zone space. */
  cm: number;
}

export interface HeadZone {
  head: HeadEllipse | null;
  neck: NeckCapsule | null;
}

/** Camera-space point of a canonical point through a column-major 4x4. */
export function transformPoint(m: ArrayLike<number>, p: Vec3): [number, number, number] {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}

/** Zone-space position of a camera-space point; null at or behind the near plane. */
export function projectCam(c: Vec3, f = ZONE_F): [number, number] | null {
  const depth = -c[2];
  if (!(depth > FACE_NEAR)) return null;
  return [(f * c[0]) / depth, (f * c[1]) / depth];
}

/** Zone-space position of a canonical point through the face matrix. */
export function projectCanonical(m: ArrayLike<number>, p: Vec3, f = ZONE_F): [number, number] | null {
  return projectCam(transformPoint(m, p), f);
}

/** Inverse of a row-major 3x3; null when singular. */
function inv3(a: number[]): number[] | null {
  const [a0, a1, a2, a3, a4, a5, a6, a7, a8] = a;
  const c0 = a4 * a8 - a5 * a7, c1 = a5 * a6 - a3 * a8, c2 = a3 * a7 - a4 * a6;
  const det = a0 * c0 + a1 * c1 + a2 * c2;
  if (!(Math.abs(det) > 1e-12)) return null;
  const k = 1 / det;
  return [
    c0 * k, (a2 * a7 - a1 * a8) * k, (a1 * a5 - a2 * a4) * k,
    c1 * k, (a0 * a8 - a2 * a6) * k, (a2 * a3 - a0 * a5) * k,
    c2 * k, (a1 * a6 - a0 * a7) * k, (a0 * a4 - a1 * a3) * k,
  ];
}

/** Projected ellipse: centre + quadratic form. */
export interface Ellipse2 {
  center: [number, number];
  e: [number, number, number];
}

/**
 * Silhouette of the ellipsoid {c + R diag(radii) u : |u| <= 1} (camera space,
 * camera at the origin looking down -z) in zone space. A ray d hits it when
 * (d.w)^2 - kappa d^T W d >= 0 with W = (L L^T)^-1, L = R diag(radii),
 * w = W c, kappa = c^T W c - 1 (> 0: camera outside), i.e. d^T Q d <= 0,
 * Q = kappa W - w w^T. With d = (x / f, y / f, -1) that is a conic in (x, y);
 * null unless it is a bounded ellipse (the ellipsoid fully in front).
 */
export function projectEllipsoid(rot: number[], c: Vec3, radii: Vec3, f = ZONE_F): Ellipse2 | null {
  // L = rot * diag(radii) (row-major), W = L^-T L^-1.
  const L = [0, 1, 2].flatMap((r) => [0, 1, 2].map((k) => rot[r * 3 + k] * radii[k]));
  const Li = inv3(L);
  if (!Li) return null;
  const W: number[] = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    let s = 0;
    for (let k = 0; k < 3; k++) s += Li[k * 3 + i] * Li[k * 3 + j];
    W[i * 3 + j] = s;
  }
  const w = [0, 1, 2].map((i) => W[i * 3] * c[0] + W[i * 3 + 1] * c[1] + W[i * 3 + 2] * c[2]);
  const kappa = c[0] * w[0] + c[1] * w[1] + c[2] * w[2] - 1;
  if (!(kappa > 1e-9)) return null;
  const D = [1 / f, 1 / f, -1];
  const C = (i: number, j: number): number => D[i] * D[j] * (kappa * W[i * 3 + j] - w[i] * w[j]);
  const axx = C(0, 0), axy = C(0, 1), ayy = C(1, 1), bx = C(0, 2), by = C(1, 2), c0 = C(2, 2);
  const det = axx * ayy - axy * axy;
  if (!(det > 1e-18) || !(axx > 0)) return null;
  // Centre -A^-1 b; inside: (p - p0)^T A (p - p0) < k, k = b^T A^-1 b - c0.
  const px = -(ayy * bx - axy * by) / det;
  const py = -(axx * by - axy * bx) / det;
  const k = -(axx * px * px + 2 * axy * px * py + ayy * py * py + 2 * (bx * px + by * py) + c0);
  if (!(k > 1e-18)) return null;
  return { center: [px, py], e: [axx / k, axy / k, ayy / k] };
}

/** Row-major 3x3 rotation * uniform scale of a column-major 4x4. */
function linear3(m: ArrayLike<number>): number[] {
  return [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]];
}

/** The zone for a (mirrored) face matrix; null when the matrix is unusable. */
export function headZone(m: ArrayLike<number>, cfg: HeadZoneConfig = HEAD_ZONE, f = ZONE_F): HeadZone | null {
  for (let i = 0; i < 16; i++) if (!Number.isFinite(m[i])) return null;
  const R = linear3(m);
  const ell = projectEllipsoid(R, transformPoint(m, cfg.center), cfg.radii, f);
  const chinA = projectCanonical(m, [0, cfg.chinTop, cfg.chinZ], f);
  const chinB = projectCanonical(m, [0, cfg.chinBottom, cfg.chinZ], f);
  const head = ell && chinA && chinB ? { ...ell, chinA, chinB } : null;

  // Uniform scale: mean column length of the linear part.
  const s = (Math.hypot(m[0], m[1], m[2]) + Math.hypot(m[4], m[5], m[6]) + Math.hypot(m[8], m[9], m[10])) / 3;
  const top = transformPoint(m, cfg.neckTop);
  const bottom: Vec3 = [top[0], top[1] - s * cfg.neckLength, top[2]];
  const a = projectCam(top, f), b = projectCam(bottom, f);
  const k = (f * s) / -top[2];
  const neck = a && b && s > 1e-6
    ? { a, b, ra: k * cfg.neckRadiusTop, rb: k * cfg.neckRadiusBottom, feather: k * cfg.neckFeather, cm: k }
    : null;
  return head || neck ? { head, neck } : null;
}

const clamp01 = (v: number): number => Math.min(Math.max(v, 0), 1);
export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/** Ellipse radius (1 on the outline) of a zone-space point. */
export function ellipseRadius(h: Ellipse2, x: number, y: number): number {
  const dx = x - h.center[0], dy = y - h.center[1];
  return Math.sqrt(Math.max(h.e[0] * dx * dx + 2 * h.e[1] * dx * dy + h.e[2] * dy * dy, 0));
}

/** Hard-zone radius in ellipse radii: 1, growing to cfg.crown toward the top (screen up from the centre). */
export function crownScale(h: Ellipse2, x: number, y: number, cfg: HeadZoneConfig = HEAD_ZONE): number {
  const dx = x - h.center[0], dy = y - h.center[1];
  const l = Math.hypot(dx, dy);
  const up = l > 0 ? smoothstep(cfg.crownUp[0], cfg.crownUp[1], dy / l) : 0;
  return 1 + (cfg.crown - 1) * up;
}

/** True inside the head ellipse (hard edge). */
export function inHeadEllipse(h: Ellipse2, x: number, y: number): boolean {
  return ellipseRadius(h, x, y) < 1;
}

/** 0 above the chin line's top, 1 below its bottom, linear in between. */
export function chinParam(h: HeadEllipse, x: number, y: number): number {
  const abx = h.chinB[0] - h.chinA[0], aby = h.chinB[1] - h.chinA[1];
  const l2 = abx * abx + aby * aby;
  return l2 > 0 ? clamp01(((x - h.chinA[0]) * abx + (y - h.chinA[1]) * aby) / l2) : 0;
}

/** Polynomial smooth minimum of a and b with rounding radius k (exact min when they differ by more than k). */
export function smoothMin(a: number, b: number, k: number): number {
  if (!(k > 0)) return Math.min(a, b);
  const h = clamp01(0.5 + (0.5 * (b - a)) / k);
  return b + (a - b) * h - k * h * (1 - h);
}

/**
 * Signed distance (zone units, + inside) to the neck region's boundary: the
 * tapered capsule's sides intersected with the region above the neckline arc,
 * the corner between them rounded (smoothMin). t: axis parameter (0 top .. 1 bottom).
 */
export function neckDistance(n: NeckCapsule, x: number, y: number, cfg: HeadZoneConfig = HEAD_ZONE): { sd: number; t: number } {
  const abx = n.b[0] - n.a[0], aby = n.b[1] - n.a[1];
  const l2 = abx * abx + aby * aby;
  if (!(l2 > 0)) return { sd: -Infinity, t: 0 };
  const t = ((x - n.a[0]) * abx + (y - n.a[1]) * aby) / l2;
  const tc = clamp01(t);
  const r = n.ra + (n.rb - n.ra) * tc;
  const sdSide = r - Math.hypot(x - (n.a[0] + abx * tc), y - (n.a[1] + aby * tc));
  const sdLine = neckLineDistance(n, x, y, cfg);
  return { sd: smoothMin(sdSide, sdLine, cfg.neckCorner * n.cm), t };
}

/**
 * Signed distance (zone units, + above) to the neckline arc: axis distance
 * above t(u), divided by the arc's slope factor (~ Euclidean distance).
 * shoulder (axis fractions per bottom radius) continues the line beyond the
 * neck's sides (u > 1), sloping down over the shoulders; 0 keeps it flat
 * there (the neck region itself never reaches past u = 1).
 */
export function neckLineDistance(n: NeckCapsule, x: number, y: number, cfg: HeadZoneConfig = HEAD_ZONE, shoulder = 0): number {
  const abx = n.b[0] - n.a[0], aby = n.b[1] - n.a[1];
  const l2 = abx * abx + aby * aby;
  if (!(l2 > 0)) return -Infinity;
  const len = Math.sqrt(l2);
  const t = ((x - n.a[0]) * abx + (y - n.a[1]) * aby) / l2;
  const uRaw = Math.abs((x - n.a[0]) * aby - (y - n.a[1]) * abx) / len / n.rb;
  const u = Math.min(uRaw, 1);
  const dip = cfg.neckLineCentre - cfg.neckLineSide;
  let tLine = cfg.neckLineCentre - dip * u * u;
  let slope = u < 1 ? (2 * dip * u * len) / n.rb : 0;
  if (uRaw > 1 && shoulder > 0) {
    tLine += shoulder * (uRaw - 1);
    slope = (shoulder * len) / n.rb;
  }
  return ((tLine - t) * len) / Math.sqrt(1 + slope * slope);
}

/** Neck region weight and axis parameter t (0 top .. 1 bottom); the weight fades over the feather inside the boundary. */
export function neckWeight(n: NeckCapsule, x: number, y: number, cfg: HeadZoneConfig = HEAD_ZONE): { w: number; t: number } {
  const { sd, t } = neckDistance(n, x, y, cfg);
  return { w: smoothstep(0, Math.max(n.feather, 1e-9), sd), t };
}

export interface ZoneWeights {
  /** Every person pixel hidden (head ellipse above the chin). */
  hard: number;
  /** Skin-coloured pixels hidden (band around the head, the ellipse below the chin, the neck). */
  soft: number;
  /** Where dark (shadow) pixels count as skin too: under the chin and the upper neck. */
  shadow: number;
  /** Where every pixel not matching the clothing is hidden too (clothTone.ts): under the chin and the neck. */
  cloth: number;
}

/** Region weights at a zone-space point (the shader's, without antialiasing). */
export function zoneWeights(z: HeadZone, x: number, y: number, cfg: HeadZoneConfig = HEAD_ZONE): ZoneWeights {
  let hard = 0, soft = 0, shadow = 0, cloth = 0;
  if (z.head) {
    const r = ellipseRadius(z.head, x, y);
    const inside = r < crownScale(z.head, x, y, cfg) ? 1 : 0;
    const s = chinParam(z.head, x, y);
    hard = inside * (1 - s);
    soft = 1 - smoothstep(cfg.bandInner, cfg.bandOuter, r);
    shadow = inside * s;
    cloth = shadow;
  }
  if (z.neck) {
    const { w, t } = neckWeight(z.neck, x, y, cfg);
    soft = Math.max(soft, w);
    shadow = Math.max(shadow, w * (1 - smoothstep(cfg.neckShadowStart, cfg.neckShadowEnd, t)));
    cloth = Math.max(cloth, w);
  }
  return { hard, soft, shadow, cloth };
}

/** True when the zone-space point is hidden whatever its colour (hard zone). */
export function inHardZone(z: HeadZone, x: number, y: number): boolean {
  return zoneWeights(z, x, y).hard > 0.5;
}

/** True when skin-coloured pixels at the zone-space point are hidden (hard or soft zone). */
export function inSkinZone(z: HeadZone, x: number, y: number): boolean {
  const w = zoneWeights(z, x, y);
  return w.hard > 0.5 || w.soft > 0.5;
}
