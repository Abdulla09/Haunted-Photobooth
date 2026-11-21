/**
 * Pure helpers of the Blood red background (bg_bloodred.frag.glsl): a flat,
 * saturated red field with a soft vignette, a faint darker floor and fine
 * film grain that grows toward the bottom of the frame, re-seeded on twos.
 * No GL imports, so everything here runs in Vitest.
 */
import { hexToVec3, type Vec3 } from '../app/palette.ts';

/** Field colour at the centre (#D80F1A) and in the far corners (#7A060C). */
export const BLOOD_CENTRE: Vec3 = hexToVec3('#D80F1A');
export const BLOOD_EDGE: Vec3 = hexToVec3('#7A060C');

/** Grain amplitude (luminance, +-) at the top / bottom of the frame. */
export const GRAIN_TOP = 0.018;
export const GRAIN_BOTTOM = 0.11;

/**
 * Grain amplitude at frame height y01 (0 = bottom, 1 = top), mirrored in
 * the shader: GRAIN_TOP above mid height, rising smoothly (quadratic) to
 * GRAIN_BOTTOM at the bottom edge. Out-of-range / non-finite y is clamped
 * (NaN counts as the bottom).
 */
export function grainAmount(y01: number): number {
  const y = Number.isFinite(y01) ? Math.min(Math.max(y01, 0), 1) : 0;
  const k = Math.max(0, 1 - y / 0.6);
  return GRAIN_TOP + (GRAIN_BOTTOM - GRAIN_TOP) * k * k;
}

/**
 * Grain pattern offset (px) for a 12 fps frame index: a deterministic hash,
 * so the grain changes on every twos frame and holds in between. Non-finite
 * indices count as 0.
 */
export function grainSeed(twos: number): [number, number] {
  const i = Number.isFinite(twos) ? Math.floor(twos) : 0;
  const h = (n: number): number => {
    const s = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
    return s - Math.floor(s);
  };
  return [Math.floor(h(i) * 997), Math.floor(h(i + 0.5) * 991)];
}
