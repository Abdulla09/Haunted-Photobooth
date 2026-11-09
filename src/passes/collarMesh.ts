/*
 * Procedural Spider-Noir popped trench-coat collar (pure, no GL).
 *
 * Collar space (cm): origin at the centre of the neck base, +Y up, +Z toward
 * the front (the camera), +X to the side. The mesh is symmetric about x = 0,
 * so it can be fed unchanged through the mirrored face matrix (see
 * inference/poseMath).
 *
 * The collar is a stand-up band around the back and sides of the neck, open
 * at the front. Arc parameter a in [-1, 1]: 0 = the back, +-1 = the front
 * points (angle phi from the front, +X side positive: phi = pi + a * (pi -
 * open)). Profile parameter u in [0, 1]: 0 = the base on the shoulders, 1 =
 * the top edge. The profile stands upright at the base and flares outward at
 * the top (angle ~ u^flarePow, up to flareBackDeg at the back and
 * flareSideDeg toward the front points), so the two sides spread like wings.
 * Near the front the flare turns sideways and the top corners end in sharp
 * wing tips out beside the cheeks, behind the face plane.
 *
 * It is a closed solid of thickness `thickness`: outer face (coat), inner
 * face (lining, black), top lip (coat), bottom edge (lining) and two end caps
 * (coat). Each part has its own vertices so the shading breaks crisply at the
 * edges; the parts meet on exactly equal positions, so the solid is
 * watertight once coincident vertices are welded.
 */

import { expAlpha } from '../inference/faceMath.ts';
import { composeMat4, decomposeMat4, quatSlerp } from '../inference/poseMath.ts';
import type { MeshData, V3 } from './fedoraMesh.ts';

export const COLLAR = {
  /** Arc samples (whole arc) and profile rows. */
  segments: 64,
  rows: 12,
  /** Neck-base ellipse the collar stands on (half extents, cm). */
  radiusX: 9.5,
  radiusZ: 9,
  /** Half-angle of the front opening, measured from the front (the front points sit beside the jaw, not in front of it). */
  openDeg: 60,
  /** Profile length at the back and at the front points. */
  heightBack: 24,
  heightFront: 20,
  /** The back height holds out to this fraction of the half arc. */
  holdBack: 0.1,
  /** Outward angle of the profile at the top edge: at the back and on the sides / front points (vertical at the base). */
  flareBackDeg: 25,
  flareSideDeg: 68,
  /** The side flare is reached between these fractions of the half arc. */
  flareFrom: 0.15,
  flareTo: 0.85,
  /** The profile angle grows as u^flarePow: upright stand, strongly flared top edge. */
  flarePow: 1.6,
  /** Near the front points the flare turns from the base normal toward pure sideways (+-X), by this much. */
  sideTurn: 0.85,
  thickness: 0.6,
  /** Wing tip: starts at this fraction of the half arc; extra outward reach of the top corner (cm). */
  tipStart: 0.7,
  tipOut: 3.2,
} as const;

export const MAT_COAT = 0;
export const MAT_LINING = 1;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Profile length at arc position a (|a| = 0 back, 1 front points). */
export function collarHeight(a: number): number {
  return mix(COLLAR.heightBack, COLLAR.heightFront, smoothstep(COLLAR.holdBack, 1, Math.abs(a)));
}

/** Outward angle of the profile at the top edge (radians) at arc position a. */
export function collarFlare(a: number): number {
  const C = COLLAR;
  const deg = mix(C.flareBackDeg, C.flareSideDeg, smoothstep(C.flareFrom, C.flareTo, Math.abs(a)));
  return (deg * Math.PI) / 180;
}

const PROFILE_STEPS = 32;

/**
 * Profile (outward, up) at length H, top flare fl and position u: the angle
 * from vertical grows as fl * v^flarePow along the profile (midpoint rule).
 */
function profile(H: number, fl: number, u: number): [number, number] {
  const n = Math.max(1, Math.ceil(PROFILE_STEPS * u));
  const dv = u / n;
  let out = 0, y = 0;
  for (let i = 0; i < n; i++) {
    const th = fl * ((i + 0.5) * dv) ** COLLAR.flarePow;
    out += Math.sin(th) * dv;
    y += Math.cos(th) * dv;
  }
  return [H * out, H * y];
}

/** Outer collar surface point at arc position a in [-1, 1] and profile position u in [0, 1]. */
export function collarSurface(a: number, u: number): V3 {
  const C = COLLAR;
  const open = (C.openDeg * Math.PI) / 180;
  const phi = Math.PI + a * (Math.PI - open);
  const s = Math.sin(phi), c = Math.cos(phi);
  const sa = Math.abs(a);
  let [out, y] = profile(collarHeight(a), collarFlare(a), u);
  // Wing tip: the top corner at the front points reaches further out, so it ends in a sharp point.
  out += C.tipOut * smoothstep(C.tipStart, 1, sa) ** 2 * u ** 3;
  // Flare direction: the base normal, turned toward pure sideways near the front points
  // (so the wings spread to the sides instead of reaching toward the face).
  const rn = norm([C.radiusZ * s, 0, C.radiusX * c]);
  const w = C.sideTurn * smoothstep(0.45, 1, sa);
  const side = s >= 0 ? 1 : -1;
  const dir = norm([mix(rn[0], side, w), 0, mix(rn[2], 0, w)]);
  return [C.radiusX * s + dir[0] * out, y, C.radiusZ * c + dir[2] * out];
}

/** Unit outward normal of the outer surface (pointing away from the neck). */
export function collarNormal(a: number, u: number): V3 {
  const e = 1e-4;
  const du = sub(collarSurface(a, Math.min(1, u + e)), collarSurface(a, Math.max(0, u - e)));
  const da = sub(collarSurface(Math.min(1, a + e), u), collarSurface(Math.max(-1, a - e), u));
  let n = norm(cross(du, da));
  const p = collarSurface(a, 0);
  if (n[0] * p[0] + n[2] * p[2] < 0) n = [-n[0], -n[1], -n[2]];
  return n;
}

/** Index/normal builder: quads are wound so their face normal agrees with a hint. */
class QuadBuilder {
  readonly pos: number[] = [];
  readonly mat: number[] = [];
  readonly idx: number[] = [];

  vertex(p: V3, m: number): number {
    this.pos.push(p[0], p[1], p[2]);
    this.mat.push(m);
    return this.pos.length / 3 - 1;
  }

  private p(i: number): V3 {
    return [this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]];
  }

  /** Quad a-b-c-d (a loop); flipped when its normal disagrees with `hint`. */
  quad(a: number, b: number, c: number, d: number, hint: V3): void {
    const pa = this.p(a);
    const n = cross(sub(this.p(b), pa), sub(this.p(c), pa));
    const n2 = cross(sub(this.p(c), pa), sub(this.p(d), pa));
    const f = dot(n, hint) + dot(n2, hint);
    if (f >= 0) this.idx.push(a, b, c, a, c, d);
    else this.idx.push(a, c, b, a, d, c);
  }

  /** Grid of rows x cols vertices (row-major ids), hint per quad from (row, col). */
  grid(ids: number[][], hint: (r: number, c: number) => V3): void {
    for (let r = 0; r + 1 < ids.length; r++) {
      for (let c = 0; c + 1 < ids[r].length; c++) {
        this.quad(ids[r][c], ids[r][c + 1], ids[r + 1][c + 1], ids[r + 1][c], hint(r, c));
      }
    }
  }

  finish(): MeshData {
    const positions = new Float32Array(this.pos);
    const normals = new Float32Array(positions.length);
    const I = this.idx;
    for (let i = 0; i < I.length; i += 3) {
      const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3;
      const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
      const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const v of [a, b, c]) {
        normals[v] += nx;
        normals[v + 1] += ny;
        normals[v + 2] += nz;
      }
    }
    for (let v = 0; v < normals.length; v += 3) {
      const l = Math.hypot(normals[v], normals[v + 1], normals[v + 2]) || 1;
      normals[v] /= l;
      normals[v + 1] /= l;
      normals[v + 2] /= l;
    }
    return { positions, normals, materials: new Float32Array(this.mat), indices: new Uint16Array(I) };
  }
}

/** Builds the closed collar solid in collar space (see the file comment). */
export function buildCollar(): MeshData {
  const C = COLLAR;
  const A = C.segments + 1;
  const U = C.rows + 1;
  const as = Array.from({ length: A }, (_, j) => -1 + (2 * j) / C.segments);
  const us = Array.from({ length: U }, (_, k) => k / C.rows);
  const outer: V3[][] = us.map((u) => as.map((a) => collarSurface(a, u)));
  const nrm: V3[][] = us.map((u) => as.map((a) => collarNormal(a, u)));
  const inner: V3[][] = outer.map((row, k) =>
    row.map((p, j): V3 => [p[0] - C.thickness * nrm[k][j][0], p[1] - C.thickness * nrm[k][j][1], p[2] - C.thickness * nrm[k][j][2]]),
  );
  const up = (j: number, k: number): V3 =>
    norm(sub(outer[Math.min(U - 1, k + 1)][j], outer[Math.max(0, k - 1)][j]));
  const along = (j: number, k: number): V3 =>
    norm(sub(outer[k][Math.min(A - 1, j + 1)], outer[k][Math.max(0, j - 1)]));
  const avg = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

  const b = new QuadBuilder();
  const ids = (pts: V3[][], m: number): number[][] => pts.map((row) => row.map((p) => b.vertex(p, m)));

  // Outer (coat) and inner (lining) faces.
  b.grid(ids(outer, MAT_COAT), (k, j) => avg(nrm[k][j], nrm[k + 1][j + 1]));
  b.grid(ids(inner, MAT_LINING), (k, j) => {
    const n = avg(nrm[k][j], nrm[k + 1][j + 1]);
    return [-n[0], -n[1], -n[2]];
  });
  // Top lip (coat) and bottom edge (lining): two rows, outer then inner.
  b.grid(ids([outer[U - 1], inner[U - 1]], MAT_COAT), (_r, j) => up(j, U - 1));
  b.grid(ids([outer[0], inner[0]], MAT_LINING), (_r, j) => {
    const v = up(j, 0);
    return [-v[0], -v[1], -v[2]];
  });
  // End caps at the front points (coat): columns outer / inner, rows bottom to top.
  for (const [j, sg] of [[0, -1], [A - 1, 1]] as const) {
    const pts = us.map((_u, k): V3[] => [outer[k][j], inner[k][j]]);
    b.grid(ids(pts, MAT_COAT), (k) => {
      const v = along(j, k);
      return [sg * v[0], sg * v[1], sg * v[2]];
    });
  }
  return b.finish();
}

/** Depth-only neck stand-in in collar space: elliptic cylinder (open ends), outward faces. */
export const NECK_PROXY = { center: [0, 0, -0.5] as const, radii: [6, 5.5] as const, y0: -2, y1: 16 };

export function buildNeckProxy(segments = 24): MeshData {
  const b = new QuadBuilder();
  const { center, radii, y0, y1 } = NECK_PROXY;
  const ring = (y: number): number[] =>
    Array.from({ length: segments + 1 }, (_, j) => {
      const t = (2 * Math.PI * (j % segments)) / segments;
      return b.vertex([center[0] + radii[0] * Math.sin(t), y, center[2] + radii[1] * Math.cos(t)], MAT_LINING);
    });
  const rows = [ring(y0), ring(y1)];
  b.grid(rows, (_r, j) => {
    const t = (2 * Math.PI * (j + 0.5)) / segments;
    return [Math.sin(t), 0, Math.cos(t)];
  });
  return b.finish();
}

// --- Placement ---

/** Collar anchoring. Tune here. */
export const COLLAR_PLACEMENT = {
  /** Fallback neck-base centre in canonical face space (cm) when there is no body pose. */
  faceOffset: [0, -13, -7] as readonly [number, number, number],
  /** Lift from the shoulder-joint midpoint to the neck base (cm, along the rolled up axis). */
  liftCm: 5,
  /** Minimum shoulder visibility to use the pose. */
  minVis: 0.5,
  /** Pose-derived centre farther than this (cm) from the face fallback is rejected (pose / face mismatch). */
  maxOffsetCm: 30,
  /** Clamp for yaw / roll from the shoulders (radians). */
  maxYaw: 0.7,
  maxRoll: 0.6,
  /** Placement smoothing time constant (ms); gaps longer than snapMs snap. */
  smoothMs: 80,
  snapMs: 500,
};

export interface ShoulderLike {
  x: number;
  y: number;
  z?: number;
  vis: number;
}

export interface CollarPose {
  /** Unit quaternion [x, y, z, w] (collar space -> mirrored camera space). */
  q: Float64Array;
  /** Neck-base centre, mirrored camera space (cm). */
  pos: Float64Array;
  scale: number;
}

export function createCollarPose(): CollarPose {
  return { q: new Float64Array([0, 0, 0, 1]), pos: new Float64Array(3), scale: 1 };
}

/** Applies a column-major 4x4 to point p. */
function applyMat4(m: ArrayLike<number>, p: ArrayLike<number>, out: Float64Array): Float64Array {
  for (let r = 0; r < 3; r++) out[r] = m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r];
  return out;
}

const scratchQ = new Float64Array(4);
const scratchP = new Float64Array(3);
const scratchF = new Float64Array(3);

/**
 * Target collar pose for this frame. `face` is the mirrored face matrix
 * (scale and depth always come from it). When both shoulders are visible,
 * the collar is centred between them (lifted to the neck base), unprojected
 * at the depth of the face fallback point, with roll from the shoulder tilt
 * and yaw from the shoulders' depth difference (MediaPipe z, roughly in
 * image-width units like x). Otherwise it is the fixed face-space offset,
 * oriented with the face. Returns false (out untouched) for a non-finite
 * face matrix. `aspect` = output width / height, `tanHalfFovY` of the face
 * projection.
 */
export function collarTarget(
  face: ArrayLike<number>,
  body: { valid: boolean; shoulderL: ShoulderLike; shoulderR: ShoulderLike } | null,
  aspect: number,
  tanHalfFovY: number,
  out: CollarPose,
): boolean {
  for (let i = 0; i < 16; i++) if (!Number.isFinite(face[i])) return false;
  const P = COLLAR_PLACEMENT;
  const scale = decomposeMat4(face, scratchQ, scratchP);
  const pf = applyMat4(face, P.faceOffset, scratchF);
  const depth = -pf[2];

  const L = body?.shoulderL;
  const R = body?.shoulderR;
  const useBody =
    !!body && body.valid && !!L && !!R &&
    L.vis >= P.minVis && R.vis >= P.minVis &&
    [L.x, L.y, R.x, R.y].every(Number.isFinite) &&
    R.x > L.x && depth > 1;
  if (useBody) {
    const ux = (x: number): number => (2 * x - 1) * depth * tanHalfFovY * aspect;
    const uy = (y: number): number => (1 - 2 * y) * depth * tanHalfFovY;
    const lx = ux(L.x), ly = uy(L.y), rx = ux(R.x), ry = uy(R.y);
    const roll = clamp(Math.atan2(ry - ly, rx - lx), -P.maxRoll, P.maxRoll);
    const dz = (R.z ?? 0) - (L.z ?? 0);
    const yaw = Number.isFinite(dz) ? clamp(Math.atan2(dz, R.x - L.x), -P.maxYaw, P.maxYaw) : 0;
    const lift = P.liftCm * scale;
    const cx = (lx + rx) / 2 - Math.sin(roll) * lift;
    const cy = (ly + ry) / 2 + Math.cos(roll) * lift;
    if (Math.hypot(cx - pf[0], cy - pf[1]) <= P.maxOffsetCm * scale) {
      // q = qz(roll) * qy(yaw).
      const hz = roll / 2, hy = yaw / 2;
      const sz = Math.sin(hz), cz = Math.cos(hz), sy = Math.sin(hy), cyq = Math.cos(hy);
      out.q[0] = -sz * sy;
      out.q[1] = cz * sy;
      out.q[2] = sz * cyq;
      out.q[3] = cz * cyq;
      out.pos[0] = cx;
      out.pos[1] = cy;
      out.pos[2] = -depth;
      out.scale = scale;
      return true;
    }
  }
  out.q.set(scratchQ);
  out.pos.set(pf);
  out.scale = scale;
  return true;
}

/** Smooths the collar pose toward targets (~80 ms); snaps on the first sample or after a gap. No allocation. */
export class CollarSmoother {
  readonly pose = createCollarPose();
  private lastMs = -Infinity;

  update(target: CollarPose, nowMs: number): CollarPose {
    const dt = nowMs - this.lastMs;
    const a = dt > COLLAR_PLACEMENT.snapMs || !(dt >= 0) ? 1 : expAlpha(dt, COLLAR_PLACEMENT.smoothMs);
    this.lastMs = nowMs;
    const p = this.pose;
    for (let i = 0; i < 3; i++) p.pos[i] += a * (target.pos[i] - p.pos[i]);
    p.scale += a * (target.scale - p.scale);
    if (a >= 1) p.q.set(target.q);
    else quatSlerp(p.q, target.q, a, p.q);
    return p;
  }

  /** Model matrix collar space -> mirrored camera space. */
  matrix(out: Float32Array): Float32Array {
    return composeMat4(this.pose.q, this.pose.pos, this.pose.scale, out);
  }
}
