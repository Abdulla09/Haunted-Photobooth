/*
 * Cervical spine motion (SkullPass, skull.vert.glsl). The real neck turns
 * less than the head: each spine vertex blends between the full head
 * transform (top, C1, attached to the skull) and a "body" transform at the
 * bottom (C7): the head's translation and scale, pivoting about the top of
 * the spine, but upright (no pitch) and keeping only a fraction of the
 * head's yaw and roll. The blend weight runs along the spine's height.
 *
 * Matrices are column-major 4x4 (camera cm), the mirrored face matrix
 * S M S of poseMath.ts (a proper rotation times a uniform scale).
 * Rotation convention: R = Ry(yaw) Rx(pitch) Rz(roll) in camera space
 * (x right, y up, z toward the viewer).
 */
export type V3 = readonly [number, number, number];

export const SPINE_MOTION = {
  /** Share of the head's yaw / roll the bottom of the spine keeps. */
  yawFollow: 0.25,
  rollFollow: 0.25,
  /** Share of the head's pitch (0 = upright). */
  pitchFollow: 0,
};

export interface HeadAngles {
  yaw: number;
  pitch: number;
  roll: number;
  /** Uniform scale of the linear part. */
  scale: number;
}

/** Yaw, pitch, roll (radians) and scale of a column-major 4x4's linear part (R = Ry Rx Rz). */
export function headAngles(m: ArrayLike<number>): HeadAngles {
  const scale = (Math.hypot(m[0], m[1], m[2]) + Math.hypot(m[4], m[5], m[6]) + Math.hypot(m[8], m[9], m[10])) / 3;
  const k = scale > 1e-12 ? 1 / scale : 0;
  // Row-major entries Rrc = m[c * 4 + r] / scale.
  const r02 = m[8] * k, r12 = m[9] * k, r22 = m[10] * k, r10 = m[1] * k, r11 = m[5] * k;
  return {
    yaw: Math.atan2(r02, r22),
    pitch: Math.asin(Math.min(Math.max(-r12, -1), 1)),
    roll: Math.atan2(r10, r11),
    scale,
  };
}

/** Row-major 3x3 of Ry(yaw) Rx(pitch) Rz(roll). */
export function eulerRot(yaw: number, pitch: number, roll: number): number[] {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
  // Ry * Rx
  const a = [cy, sy * sp, sy * cp, 0, cp, -sp, -sy, cy * sp, cy * cp];
  // (Ry Rx) * Rz
  const out = new Array<number>(9);
  for (let r = 0; r < 3; r++) {
    out[r * 3] = a[r * 3] * cr + a[r * 3 + 1] * sr;
    out[r * 3 + 1] = -a[r * 3] * sr + a[r * 3 + 1] * cr;
    out[r * 3 + 2] = a[r * 3 + 2];
  }
  return out;
}

/**
 * Body matrix for the bottom of the spine from the head matrix `m`
 * (canonical / model -> camera): same image of `pivot` (the spine's top, in
 * m's source space) and the same scale, rotation reduced to the followed
 * share of yaw / roll (and pitch). `fit` (optional, column-major 4x4) is
 * applied first: out = body(face) * fit with the pivot taken through fit,
 * so `m` is the face matrix and `pivot` is in model space.
 */
export function spineBodyMatrix(
  m: ArrayLike<number>,
  pivot: V3,
  out: Float32Array = new Float32Array(16),
  cfg = SPINE_MOTION,
  fit?: ArrayLike<number>,
): Float32Array {
  const c: V3 = fit ? apply(fit, pivot) : pivot;
  const a = headAngles(m);
  const R = eulerRot(a.yaw * cfg.yawFollow, a.pitch * cfg.pitchFollow, a.roll * cfg.rollFollow);
  const top = apply(m, c);
  const body = new Float32Array(16);
  for (let r = 0; r < 3; r++) {
    for (let k = 0; k < 3; k++) body[k * 4 + r] = a.scale * R[r * 3 + k];
    body[12 + r] = top[r] - a.scale * (R[r * 3] * c[0] + R[r * 3 + 1] * c[1] + R[r * 3 + 2] * c[2]);
  }
  body[15] = 1;
  if (!fit) {
    out.set(body);
    return out;
  }
  for (let col = 0; col < 4; col++) for (let r = 0; r < 4; r++) {
    out[col * 4 + r] = body[r] * fit[col * 4] + body[4 + r] * fit[col * 4 + 1] + body[8 + r] * fit[col * 4 + 2] + body[12 + r] * fit[col * 4 + 3];
  }
  return out;
}

/** Blend weight toward the body transform at model height y: 0 at (and above) the top, 1 at (and below) the bottom, smooth in between. */
export function spineWeight(y: number, topY: number, bottomY: number): number {
  const t = Math.min(Math.max((topY - y) / (topY - bottomY), 0), 1);
  return t * t * (3 - 2 * t);
}

/** Column-major 4x4 times a point. */
export function apply(m: ArrayLike<number>, p: V3): [number, number, number] {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}
