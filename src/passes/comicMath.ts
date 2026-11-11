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

/** Sunburst ray count of comic_bg.frag.glsl. */
export const SUNBURST_RAYS = 22;
/** Burst centre (uv, y up) when no face is tracked: upper centre. */
export const BURST_FALLBACK_UV: readonly [number, number] = [0.5, 0.64];

/**
 * Burst centre in uv (x right, y up) from a head pose in the personCenter
 * convention (normalized, y down). Falls back to the upper centre.
 */
export function burstCenterUv(head: { valid: boolean; x: number; y: number }): [number, number] {
  if (!head.valid || !Number.isFinite(head.x) || !Number.isFinite(head.y)) {
    return [BURST_FALLBACK_UV[0], BURST_FALLBACK_UV[1]];
  }
  const c = (v: number) => Math.min(1, Math.max(0, v));
  return [c(head.x), c(1 - head.y)];
}

/**
 * Sunburst ray index parity, as in comic_bg.frag.glsl: the angle around the
 * centre split into `rays` equal wedges; returns 1 on light wedges, 0 on dark.
 */
export function sunburstLight(dx: number, dy: number, rays = SUNBURST_RAYS): number {
  const turn = Math.atan2(dy, dx) / (2 * Math.PI) + 0.5; // [0, 1]
  const phase = turn * rays;
  const f = phase - Math.floor(phase);
  return Math.abs(f - 0.5) < 0.25 ? 1 : 0;
}
