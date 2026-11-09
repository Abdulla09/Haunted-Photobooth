import { expAlpha } from './faceMath';
import type { Landmark } from './HandTracker';

/*
 * Pure helpers for the richer face data (landmarks, transformation matrix,
 * blendshapes) and the body pose. Everything here works in the app's mirrored
 * screen convention: normalized x mirrored (1 - x), y down.
 *
 * Matrix convention
 * -----------------
 * MediaPipe's facial transformation matrix M (column-major, 4x4) maps a point
 * of the canonical face model (cm, right-handed, +X = the subject's left /
 * image right, +Y up, +Z out of the face toward the camera) into MediaPipe's
 * metric camera space (cm, camera at the origin looking down -Z, +X image
 * right, +Y up) for the UNMIRRORED image.
 *
 * The app shows the image mirrored, i.e. camera-space x is negated. We store
 *
 *     matrix = S * M * S,   S = diag(-1, 1, 1, 1)
 *
 * (every element whose row or column, but not both, is the x axis is negated;
 * tx flips sign). Pre-multiplying by S mirrors the camera space; the extra
 * post-multiplication by S mirrors the model space too, which fixes the
 * winding: the result is a proper rigid transform (det(R) = +1), so meshes
 * keep their CCW front faces, no gl.frontFace flip is needed, and the
 * rotation stays a real rotation that can be slerped. For a canonical vertex
 * v, the mirrored on-screen position of v is matrix * (S * v); for a mesh that
 * is symmetric about x = 0 (the canonical face, a mask, a hat) S * v is just
 * the opposite vertex, so the mesh can be fed unchanged. After mirroring,
 * model +X points toward the subject's right, which is screen-right.
 *
 * Project it like MediaPipe does: perspective, vertical FOV 63 degrees, the
 * aspect of the inference input (= video aspect), near 1, far 10000. Since
 * x was negated in camera space, the projected x is already mirrored.
 */

export const FACE_LANDMARK_COUNT = 478;

export const BLEND_NAMES = [
  'jawOpen',
  'eyeBlinkLeft',
  'eyeBlinkRight',
  'eyeSquintLeft',
  'eyeSquintRight',
  'browDownLeft',
  'browDownRight',
  'browInnerUp',
] as const;
export type BlendName = (typeof BLEND_NAMES)[number];
/** MediaPipe blendshape scores 0..1, names unchanged (Left = the subject's left = screen-left in the mirrored view). */
export type FaceBlend = Record<BlendName, number>;

export interface FaceState {
  valid: boolean;
  /** 478 * 3 floats: x mirrored (1 - x), y down, z as given by MediaPipe. */
  landmarks: Float32Array;
  /** Column-major 4x4, S * M * S with S = diag(-1, 1, 1, 1); see the convention above. */
  matrix: Float32Array;
  blend: FaceBlend;
}

export const BODY_JOINTS = [
  'shoulderL',
  'shoulderR',
  'elbowL',
  'elbowR',
  'wristL',
  'wristR',
  'hipL',
  'hipR',
  'nose',
] as const;
export type JointName = (typeof BODY_JOINTS)[number];

export interface Joint {
  /** Normalized, mirrored (1 - x). */
  x: number;
  /** Normalized, y down. */
  y: number;
  /** MediaPipe relative depth (smaller = closer; roughly image-width units like x); 0 when not given. */
  z: number;
  /** MediaPipe visibility 0..1. */
  vis: number;
}

/** L / R = screen-left / screen-right after mirroring. */
export type BodyState = { valid: boolean } & Record<JointName, Joint>;

/**
 * MediaPipe pose indices, anatomical (11 = the subject's left shoulder). For a
 * person facing the camera, the subject's left appears on the screen-left of
 * the mirrored view, so anatomical left maps to screen-left.
 */
export const POSE_INDEX: Readonly<Record<JointName, number>> = {
  shoulderL: 11,
  shoulderR: 12,
  elbowL: 13,
  elbowR: 14,
  wristL: 15,
  wristR: 16,
  hipL: 23,
  hipR: 24,
  nose: 0,
};

export const FACE_SMOOTHING_MS = { landmarks: 45, blend: 40, translation: 60, rotation: 70 } as const;
export const BODY_SMOOTHING_MS = 70;

export type Quat = Float32Array | Float64Array | number[];

export function createBlend(): FaceBlend {
  const b = {} as FaceBlend;
  for (const n of BLEND_NAMES) b[n] = 0;
  return b;
}

export function identityMat4(out: Float32Array = new Float32Array(16)): Float32Array {
  out.fill(0);
  out[0] = out[5] = out[10] = out[15] = 1;
  return out;
}

export function createFaceState(): FaceState {
  return {
    valid: false,
    landmarks: new Float32Array(FACE_LANDMARK_COUNT * 3),
    matrix: identityMat4(),
    blend: createBlend(),
  };
}

export function createBodyState(): BodyState {
  const b = { valid: false } as BodyState;
  for (const j of BODY_JOINTS) b[j] = { x: 0.5, y: 0.5, z: 0, vis: 0 };
  return b;
}

/** out = S * m * S with S = diag(-1, 1, 1, 1). Column-major; `out` may alias `m`. Applying it twice is the identity. */
export function mirrorMat4X(m: ArrayLike<number>, out: Float32Array): Float32Array {
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      const i = c * 4 + r;
      out[i] = (r === 0) !== (c === 0) ? -m[i] : m[i];
    }
  }
  return out;
}

/**
 * Writes mirrored landmarks (1 - x, y, z) into `out` (478 * 3). Returns false
 * (leaving `out` untouched) when fewer than 478 landmarks are given.
 */
export function mirrorLandmarks(src: ArrayLike<Landmark> | null | undefined, out: Float32Array): boolean {
  const n = out.length / 3;
  if (!src || src.length < n) return false;
  for (let i = 0; i < n; i++) {
    const p = src[i];
    out[i * 3] = 1 - p.x;
    out[i * 3 + 1] = p.y;
    out[i * 3 + 2] = p.z;
  }
  return true;
}

/**
 * Quaternion [x, y, z, w] from the rotation part of a column-major 4x4 whose
 * upper 3x3 columns are already orthonormal (Shepperd's method).
 */
export function quatFromRotationMat4(m: ArrayLike<number>, out: Quat): Quat {
  const m00 = m[0], m10 = m[1], m20 = m[2];
  const m01 = m[4], m11 = m[5], m21 = m[6];
  const m02 = m[8], m12 = m[9], m22 = m[10];
  const tr = m00 + m11 + m22;
  let x: number, y: number, z: number, w: number;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    w = 0.25 / s;
    x = (m21 - m12) * s;
    y = (m02 - m20) * s;
    z = (m10 - m01) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    w = (m21 - m12) / s;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = 0.25 * s;
    z = (m12 + m21) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = 0.25 * s;
  }
  return quatNormalize(x, y, z, w, out);
}

function quatNormalize(x: number, y: number, z: number, w: number, out: Quat): Quat {
  const len = Math.hypot(x, y, z, w);
  if (!(len > 1e-12)) {
    out[0] = out[1] = out[2] = 0;
    out[3] = 1;
    return out;
  }
  out[0] = x / len;
  out[1] = y / len;
  out[2] = z / len;
  out[3] = w / len;
  return out;
}

/** Scratch for decomposition (module-level, no per-call allocation). */
const scratchRot = new Float64Array(16);

/**
 * Splits a rigid (optionally uniformly scaled) column-major 4x4 into a unit
 * quaternion, a translation and the mean column scale (returned). Assumes
 * det(R) > 0, which holds for MediaPipe's matrix and for its S * M * S mirror.
 */
export function decomposeMat4(m: ArrayLike<number>, outQuat: Quat, outPos: Quat): number {
  let scaleSum = 0;
  for (let c = 0; c < 3; c++) {
    const a = m[c * 4], b = m[c * 4 + 1], d = m[c * 4 + 2];
    const len = Math.hypot(a, b, d) || 1;
    scaleSum += len;
    scratchRot[c * 4] = a / len;
    scratchRot[c * 4 + 1] = b / len;
    scratchRot[c * 4 + 2] = d / len;
  }
  quatFromRotationMat4(scratchRot, outQuat);
  outPos[0] = m[12];
  outPos[1] = m[13];
  outPos[2] = m[14];
  return scaleSum / 3;
}

/** Column-major 4x4 = T(pos) * R(q) * uniform scale. */
export function composeMat4(q: ArrayLike<number>, pos: ArrayLike<number>, scale: number, out: Float32Array): Float32Array {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const xx = x * x, yy = y * y, zz = z * z;
  const xy = x * y, xz = x * z, yz = y * z;
  const wx = w * x, wy = w * y, wz = w * z;
  out[0] = (1 - 2 * (yy + zz)) * scale;
  out[1] = 2 * (xy + wz) * scale;
  out[2] = 2 * (xz - wy) * scale;
  out[3] = 0;
  out[4] = 2 * (xy - wz) * scale;
  out[5] = (1 - 2 * (xx + zz)) * scale;
  out[6] = 2 * (yz + wx) * scale;
  out[7] = 0;
  out[8] = 2 * (xz + wy) * scale;
  out[9] = 2 * (yz - wx) * scale;
  out[10] = (1 - 2 * (xx + yy)) * scale;
  out[11] = 0;
  out[12] = pos[0];
  out[13] = pos[1];
  out[14] = pos[2];
  out[15] = 1;
  return out;
}

/** Shortest-path spherical interpolation of unit quaternions; result normalized. `out` may alias `a` or `b`. */
export function quatSlerp(a: ArrayLike<number>, b: ArrayLike<number>, t: number, out: Quat): Quat {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3];
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let dot = ax * bx + ay * by + az * bz + aw * bw;
  if (dot < 0) {
    dot = -dot;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  let s0: number, s1: number;
  if (dot > 0.9995) {
    s0 = 1 - t;
    s1 = t;
  } else {
    const theta = Math.acos(Math.min(1, dot));
    const sin = Math.sin(theta);
    s0 = Math.sin((1 - t) * theta) / sin;
    s1 = Math.sin(t * theta) / sin;
  }
  return quatNormalize(s0 * ax + s1 * bx, s0 * ay + s1 * by, s0 * az + s1 * bz, s0 * aw + s1 * bw, out);
}

/**
 * Smoothed face state. `setTarget` takes an already mirrored target; `step`
 * moves the public `state` toward it with frame-rate-independent exponential
 * smoothing (rotation by slerp). An invalid state snaps. No allocation after
 * construction.
 */
export class FaceSmoother {
  readonly state: FaceState = createFaceState();
  private readonly target: FaceState = createFaceState();
  private readonly tq = new Float64Array(4);
  private readonly tp = new Float64Array(3);
  private ts = 1;
  private readonly q = new Float64Array([0, 0, 0, 1]);
  private readonly p = new Float64Array(3);
  private s = 1;
  private hasTarget = false;

  /** Mirrors and stores a new raw sample. Returns false when the sample is unusable. */
  setRawTarget(landmarks: ArrayLike<Landmark> | null | undefined, matrix: ArrayLike<number> | null | undefined, blend: Partial<FaceBlend>): boolean {
    if (!matrix || matrix.length < 16 || !mirrorLandmarks(landmarks, this.target.landmarks)) {
      this.hasTarget = false;
      return false;
    }
    mirrorMat4X(matrix, this.target.matrix);
    this.ts = decomposeMat4(this.target.matrix, this.tq, this.tp);
    for (const n of BLEND_NAMES) {
      const v = blend[n] ?? 0;
      this.target.blend[n] = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
    }
    this.hasTarget = true;
    return true;
  }

  /** Advances toward the target. Returns false (state untouched) when no target is set. */
  step(dtMs: number): boolean {
    if (!this.hasTarget) return false;
    const st = this.state;
    const tg = this.target;
    const snap = !st.valid;
    const al = snap ? 1 : expAlpha(dtMs, FACE_SMOOTHING_MS.landmarks);
    const ab = snap ? 1 : expAlpha(dtMs, FACE_SMOOTHING_MS.blend);
    const at = snap ? 1 : expAlpha(dtMs, FACE_SMOOTHING_MS.translation);
    const ar = snap ? 1 : expAlpha(dtMs, FACE_SMOOTHING_MS.rotation);
    const L = st.landmarks;
    const TL = tg.landmarks;
    for (let i = 0; i < L.length; i++) L[i] += al * (TL[i] - L[i]);
    for (const n of BLEND_NAMES) st.blend[n] += ab * (tg.blend[n] - st.blend[n]);
    for (let i = 0; i < 3; i++) this.p[i] += at * (this.tp[i] - this.p[i]);
    this.s += at * (this.ts - this.s);
    quatSlerp(this.q, this.tq, ar, this.q);
    composeMat4(this.q, this.p, this.s, st.matrix);
    st.valid = true;
    return true;
  }

  invalidate(): void {
    this.state.valid = false;
  }
}

/**
 * Maps unmirrored MediaPipe pose landmarks (33) into `out` in the mirrored
 * convention. Returns false (out untouched) for missing input.
 */
export function bodyFromPoseLandmarks(
  lm: ArrayLike<{ x: number; y: number; z?: number; visibility?: number }> | null | undefined,
  out: BodyState,
): boolean {
  if (!lm || lm.length < 25) return false;
  for (const j of BODY_JOINTS) {
    const p = lm[POSE_INDEX[j]];
    const o = out[j];
    o.x = 1 - p.x;
    o.y = p.y;
    o.z = Number.isFinite(p.z) ? (p.z as number) : 0;
    o.vis = Number.isFinite(p.visibility) ? Math.min(1, Math.max(0, p.visibility as number)) : 0;
  }
  out.valid = true;
  return true;
}

/** Smooths `state` toward a valid `target` (~70 ms per axis); an invalid state snaps. */
export function smoothBody(state: BodyState, target: BodyState, dtMs: number): void {
  if (!target.valid) return;
  const a = state.valid ? expAlpha(dtMs, BODY_SMOOTHING_MS) : 1;
  for (const j of BODY_JOINTS) {
    const s = state[j];
    const t = target[j];
    s.x += a * (t.x - s.x);
    s.y += a * (t.y - s.y);
    s.z += a * (t.z - s.z);
    s.vis += a * (t.vis - s.vis);
  }
  state.valid = true;
}
