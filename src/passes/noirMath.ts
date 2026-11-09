/** Halftone screen period in output px: fine, but never below 4 px. */
export const HALFTONE_MIN_CELL_PX = 4;
export const HALFTONE_CELLS_PER_HEIGHT = 135;

export function halftoneCellPx(h: number): number {
  return Math.max(HALFTONE_MIN_CELL_PX, h / HALFTONE_CELLS_PER_HEIGHT);
}

/** Head shading sphere radius as a fraction of head.size (forehead-to-chin, frame-height units). */
export const HEAD_SPHERE_SCALE = 0.55;
/** Below this radius the sphere normal is not used. */
export const MIN_HEAD_SPHERE_PX = 4;
/** head.yaw (in [-1, 1]) -> sphere turn angle in radians. */
export const HEAD_YAW_MAX_RAD = 0.7;

export interface HeadLike {
  valid: boolean;
  x: number;
  y: number;
  size: number;
  roll: number;
  yaw: number;
}

export interface HeadSphere {
  /** Centre in GL pixel coordinates (origin bottom-left, y up). */
  centerPx: [number, number];
  radiusPx: number;
  /** cos / sin of roll (CCW, y up). */
  cos: number;
  sin: number;
  /** Turn about the head's vertical axis, radians (+ = toward screen right). */
  yawRad: number;
}

/** Shading sphere for a w x h output, or null when the head is invalid or too small. */
export function headSphere(head: HeadLike, w: number, h: number): HeadSphere | null {
  if (!head.valid || !(w > 0) || !(h > 0)) return null;
  const { x, y, size, roll, yaw } = head;
  if (![x, y, size, roll, yaw].every(Number.isFinite)) return null;
  const radiusPx = HEAD_SPHERE_SCALE * size * h;
  if (!(radiusPx >= MIN_HEAD_SPHERE_PX)) return null;
  const yawRad = Math.max(-1, Math.min(1, yaw)) * HEAD_YAW_MAX_RAD;
  return { centerPx: [x * w, (1 - y) * h], radiusPx, cos: Math.cos(roll), sin: Math.sin(roll), yawRad };
}

/**
 * Standard deviation of blur9.frag.glsl in taps (weights 0.227, 0.195,
 * 0.122, 0.054, 0.016): sqrt(2 * sum(w_i * i^2)).
 */
export const BLUR9_SIGMA_TAPS = Math.sqrt(
  2 * (0.1945945946 * 1 + 0.1216216216 * 4 + 0.0540540541 * 9 + 0.0162162162 * 16),
);

/** Gaussian sigma (same units as radius) of `passes` separable blur9 rounds with outermost tap `radius`. */
export function blur9Sigma(radius: number, passes = 1): number {
  return (radius / 4) * BLUR9_SIGMA_TAPS * Math.sqrt(passes);
}
