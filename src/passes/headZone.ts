/*
 * Head zone: the region where person pixels are treated as background by
 * ComicFigurePass (hair, ears, the back of the head and the neck are not
 * covered by the skull; SkullPass draws the skull on top of the hole).
 *
 * Built in 3D from the mirrored face matrix (the one SkullPass uses), so it
 * follows yaw, pitch and roll:
 *   - head: an ellipsoid in canonical face space (cm) around the whole head,
 *     hair and the back of the head included, projected exactly: the
 *     silhouette of an ellipsoid seen from the camera centre is a conic,
 *     here an ellipse (centre + 2x2 quadratic form);
 *   - neck: a cylinder from the head's pivot under the skull down to the
 *     collar, with a round top and a flat bottom. The top follows the head;
 *     the bottom hangs below the top along the camera's down axis (the head
 *     translation and scale, not its rotation), because the real neck turns
 *     much less than the head.
 *
 * Zone space: the face projection without the aspect, x right, y up:
 * (f x / -z, f y / -z) for a camera-space point, f = 1 / tan(fovy / 2). That
 * is (ndc.x * aspect, ndc.y), so the shader gets it from uv as
 * (uv * 2 - 1) * (aspect, 1), and the shapes are round on screen.
 *
 * The canonical shapes are symmetric about x = 0, so the mirrored matrix
 * (S M S) can be applied to them directly (see poseMath.ts).
 */
import { FACE_FOVY_RAD, FACE_NEAR } from './faceProjection.ts';

export type Vec3 = readonly [number, number, number];

export const HEAD_ZONE = {
  /** Head ellipsoid centre, canonical cm (behind the eyes, a little above them). */
  center: [0, 2.5, -4] as Vec3,
  /** Ellipsoid radii, canonical cm (x: ear to ear plus hair, y: chin to crown plus hair, z: nose to the back of the head). */
  radii: [11, 13.5, 12.5] as Vec3,
  /** Neck top: the head's pivot under the skull, canonical cm (on the ellipsoid's vertical axis, so a yaw about it leaves it in place). */
  neckTop: [0, -7, -4] as Vec3,
  /** Neck length below the top, cm, along the camera's down axis (unrotated): ends near the collar. */
  neckLength: 10,
  /** Neck radius, cm. */
  neckRadius: 7,
} as const;

export type HeadZoneConfig = typeof HEAD_ZONE;

/** Zone-space projection gain (f = 1 / tan(fovy / 2)). */
export const ZONE_F = 1 / Math.tan(FACE_FOVY_RAD / 2);

export interface HeadEllipse {
  /** Ellipse centre, zone space. */
  center: [number, number];
  /** Symmetric quadratic form (exx, exy, eyy): inside when d^T E d < 1, d = p - center. */
  e: [number, number, number];
}

export interface NeckCylinder {
  /** Top (round end) and bottom (flat end), zone space. */
  a: [number, number];
  b: [number, number];
  /** Radius at the top and at the bottom, zone space. */
  ra: number;
  rb: number;
}

export interface HeadZone {
  head: HeadEllipse | null;
  neck: NeckCylinder | null;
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

/**
 * Silhouette of the ellipsoid {c + R diag(radii) u : |u| <= 1} (camera space,
 * camera at the origin looking down -z) in zone space. A ray d hits it when
 * (d.w)^2 - kappa d^T W d >= 0 with W = (L L^T)^-1, L = R diag(radii),
 * w = W c, kappa = c^T W c - 1 (> 0: camera outside), i.e. d^T Q d <= 0,
 * Q = kappa W - w w^T. With d = (x / f, y / f, -1) that is a conic in (x, y);
 * null unless it is a bounded ellipse (the ellipsoid fully in front).
 */
export function projectEllipsoid(rot: number[], c: Vec3, radii: Vec3, f = ZONE_F): HeadEllipse | null {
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
  const head = projectEllipsoid(R, transformPoint(m, cfg.center), cfg.radii, f);

  // Uniform scale: mean column length of the linear part.
  const s = (Math.hypot(m[0], m[1], m[2]) + Math.hypot(m[4], m[5], m[6]) + Math.hypot(m[8], m[9], m[10])) / 3;
  const top = transformPoint(m, cfg.neckTop);
  const bottom: Vec3 = [top[0], top[1] - s * cfg.neckLength, top[2]];
  const a = projectCam(top, f), b = projectCam(bottom, f);
  const neck = a && b && s > 1e-6
    ? { a, b, ra: (f * s * cfg.neckRadius) / -top[2], rb: (f * s * cfg.neckRadius) / -bottom[2] }
    : null;
  return head || neck ? { head, neck } : null;
}

/** True inside the head ellipse (hard edge). */
export function inHeadEllipse(h: HeadEllipse, x: number, y: number): boolean {
  const dx = x - h.center[0], dy = y - h.center[1];
  return h.e[0] * dx * dx + 2 * h.e[1] * dx * dy + h.e[2] * dy * dy < 1;
}

/** True inside the neck cylinder (round top, flat bottom; the shader's test, hard edge). */
export function inNeck(n: NeckCylinder, x: number, y: number): boolean {
  const abx = n.b[0] - n.a[0], aby = n.b[1] - n.a[1];
  const l2 = abx * abx + aby * aby;
  if (!(l2 > 0)) return false;
  const t = ((x - n.a[0]) * abx + (y - n.a[1]) * aby) / l2;
  if (t >= 1) return false;
  const tc = Math.max(t, 0);
  const r = n.ra + (n.rb - n.ra) * tc;
  return Math.hypot(x - (n.a[0] + abx * tc), y - (n.a[1] + aby * tc)) < r;
}

/** True when the zone-space point is inside the head or the neck. */
export function inHeadZone(z: HeadZone, x: number, y: number): boolean {
  return (z.head !== null && inHeadEllipse(z.head, x, y)) || (z.neck !== null && inNeck(z.neck, x, y));
}
