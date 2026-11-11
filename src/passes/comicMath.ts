/** Halftone screen period in output px: fine, but never below 4 px. */
export const HALFTONE_MIN_CELL_PX = 4;
export const HALFTONE_CELLS_PER_HEIGHT = 135;

export function halftoneCellPx(h: number): number {
  return Math.max(HALFTONE_MIN_CELL_PX, h / HALFTONE_CELLS_PER_HEIGHT);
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
