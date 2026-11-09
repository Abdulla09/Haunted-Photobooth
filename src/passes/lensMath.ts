import { expAlpha } from '../inference/faceMath.ts';
import type { FaceBlend } from '../inference/poseMath.ts';

/*
 * Goggle lens frames from the mirrored face landmarks.
 *
 * Which eye is which after mirroring
 * ----------------------------------
 * MediaPipe numbers the face mesh anatomically: 33 / 133 are the outer /
 * inner corners of the subject's RIGHT eye, 263 / 362 those of the subject's
 * LEFT eye. In the raw camera image the subject's right eye is on the image
 * left; the app mirrors x (1 - x), so after mirroring
 *
 *   screen-left eye  = subject's left  = 263 (outer) / 362 (inner), blend *Left
 *   screen-right eye = subject's right =  33 (outer) / 133 (inner), blend *Right
 *
 * (the opposite of a naive "33 is on the left" reading; it matches the
 * Left = screen-left blendshape convention in inference/poseMath.ts).
 *
 * Only the two corners are used, never the eyelids, so blinking does not
 * move or resize a lens.
 */

/** Lens order: [screen-left, screen-right]. */
export const LENS_EYES = [
  { outer: 263, inner: 362, squint: 'eyeSquintLeft', side: -1 },
  { outer: 33, inner: 133, squint: 'eyeSquintRight', side: 1 },
] as const;

/** Time constant of the per-frame lens smoothing. */
export const LENS_SMOOTHING_MS = 60;
/** Lower bound of the yaw foreshortening factor. */
export const LENS_MIN_FORESHORTEN = 0.35;
/** Lens height lost at full squint. */
export const LENS_SQUINT_HEIGHT_LOSS = 0.1;

export interface LensFrame {
  /** Centre (midpoint of the eye corners) in output px, GL convention (origin bottom-left, y up). */
  cx: number;
  cy: number;
  /** Unit x axis in px space, pointing from the inner to the OUTER corner. */
  ax: number;
  ay: number;
  /** Unit y axis (lens "up"): the perpendicular of (ax, ay) on the forehead side. */
  ux: number;
  uy: number;
  /** Angle of the x axis, atan2(ay, ax), radians. */
  angle: number;
  /** Corner distance in px (px space is aspect-correct). */
  width: number;
  /** x foreshortening, clamp(cos(yaw), 0.35, 1) on the far lens, 1 on the near lens. */
  foreshorten: number;
  /** Height scale, 1 - 0.1 * squint. */
  heightScale: number;
  /** -1 = screen-left lens, +1 = screen-right lens. */
  side: number;
}

export function createLensFrame(side: number): LensFrame {
  return { cx: 0, cy: 0, ax: side, ay: 0, ux: 0, uy: 1, angle: side < 0 ? Math.PI : 0, width: 0, foreshorten: 1, heightScale: 1, side };
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/**
 * Head yaw in radians from the mirrored face matrix (column-major S * M * S):
 * the angle of the face's forward axis (model +Z, column 2) about the
 * vertical. Positive = the nose turns toward screen-right.
 */
export function yawFromMatrix(m: ArrayLike<number>): number {
  return Math.atan2(m[8], m[10]);
}

/**
 * Foreshortening for a lens on `side` (-1 screen-left, +1 screen-right).
 * When the nose turns toward a side, the eye on that side rotates away from
 * the camera (far lens, cos(yaw)); the other eye turns toward it (near lens, 1).
 */
export function lensForeshorten(yaw: number, side: number): number {
  if (!Number.isFinite(yaw) || yaw * side <= 0) return 1;
  return clamp(Math.cos(yaw), LENS_MIN_FORESHORTEN, 1);
}

/** Fills the right-handed / mirrored up axis and the angle from (ax, ay). */
function finishAxes(f: LensFrame): void {
  // Screen-right lens: up = CCW perpendicular; screen-left lens (x points left): CW perpendicular.
  // Both end up pointing to the forehead, so the two lenses are mirror images.
  if (f.side > 0) {
    f.ux = -f.ay;
    f.uy = f.ax;
  } else {
    f.ux = f.ay;
    f.uy = -f.ax;
  }
  f.angle = Math.atan2(f.ay, f.ax);
}

/** Per-eye centre x/y, axis x/y, width (no allocation per call). */
const scratch = new Float64Array(10);

/**
 * Raw (unsmoothed) lens frames for a w x h output from mirrored landmarks
 * (x mirrored, y down, normalized; 3 floats each). Returns false (out
 * untouched) for a degenerate or non-finite input.
 */
export function lensFramesFromFace(
  landmarks: ArrayLike<number>,
  matrix: ArrayLike<number>,
  blend: Pick<FaceBlend, 'eyeSquintLeft' | 'eyeSquintRight'>,
  w: number,
  h: number,
  out: [LensFrame, LensFrame],
): boolean {
  if (!(w > 0) || !(h > 0)) return false;
  const yaw = yawFromMatrix(matrix);
  const vals = scratch;
  for (let e = 0; e < 2; e++) {
    const eye = LENS_EYES[e];
    const ox = landmarks[eye.outer * 3] * w;
    const oy = (1 - landmarks[eye.outer * 3 + 1]) * h;
    const ix = landmarks[eye.inner * 3] * w;
    const iy = (1 - landmarks[eye.inner * 3 + 1]) * h;
    const dx = ox - ix;
    const dy = oy - iy;
    const width = Math.hypot(dx, dy);
    if (![ox, oy, ix, iy].every(Number.isFinite) || !(width > 1e-6)) return false;
    vals[e * 5] = (ox + ix) / 2;
    vals[e * 5 + 1] = (oy + iy) / 2;
    vals[e * 5 + 2] = dx / width;
    vals[e * 5 + 3] = dy / width;
    vals[e * 5 + 4] = width;
  }
  for (let i = 0; i < 2; i++) {
    const f = out[i];
    const eye = LENS_EYES[i];
    f.side = eye.side;
    f.cx = vals[i * 5];
    f.cy = vals[i * 5 + 1];
    f.ax = vals[i * 5 + 2];
    f.ay = vals[i * 5 + 3];
    f.width = vals[i * 5 + 4];
    f.foreshorten = lensForeshorten(yaw, eye.side);
    const sq = blend[eye.squint];
    f.heightScale = 1 - LENS_SQUINT_HEIGHT_LOSS * (Number.isFinite(sq) ? clamp(sq, 0, 1) : 0);
    finishAxes(f);
  }
  return true;
}

/**
 * Frame-rate-independent exponential smoothing of both lens frames toward a
 * raw target (time constant LENS_SMOOTHING_MS). The axis is smoothed as a
 * vector and renormalized, so there is no angle wrap. The first update after
 * construction or `reset` snaps. No allocation per update.
 */
export class LensSmoother {
  readonly frames: [LensFrame, LensFrame] = [createLensFrame(-1), createLensFrame(1)];
  private readonly target: [LensFrame, LensFrame] = [createLensFrame(-1), createLensFrame(1)];
  private valid = false;

  get isValid(): boolean {
    return this.valid;
  }

  reset(): void {
    this.valid = false;
  }

  /** Returns false (frames untouched) when the face gives no usable lens frames. */
  update(
    landmarks: ArrayLike<number>,
    matrix: ArrayLike<number>,
    blend: Pick<FaceBlend, 'eyeSquintLeft' | 'eyeSquintRight'>,
    w: number,
    h: number,
    dtMs: number,
  ): boolean {
    if (!lensFramesFromFace(landmarks, matrix, blend, w, h, this.target)) return false;
    const a = this.valid ? expAlpha(dtMs, LENS_SMOOTHING_MS) : 1;
    for (let i = 0; i < 2; i++) {
      const s = this.frames[i];
      const t = this.target[i];
      s.cx += a * (t.cx - s.cx);
      s.cy += a * (t.cy - s.cy);
      s.width += a * (t.width - s.width);
      s.foreshorten += a * (t.foreshorten - s.foreshorten);
      s.heightScale += a * (t.heightScale - s.heightScale);
      let ax = s.ax + a * (t.ax - s.ax);
      let ay = s.ay + a * (t.ay - s.ay);
      const len = Math.hypot(ax, ay);
      if (len > 1e-6) {
        ax /= len;
        ay /= len;
      } else {
        ax = t.ax;
        ay = t.ay;
      }
      s.ax = ax;
      s.ay = ay;
      s.side = t.side;
      finishAxes(s);
    }
    this.valid = true;
    return true;
  }
}
