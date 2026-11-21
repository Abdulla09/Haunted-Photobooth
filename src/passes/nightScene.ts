/**
 * Pure framing helpers shared by the procedural backgrounds (bg_moonlit,
 * bg_graveyard, bg_hellfire, bg_cursedtv .frag.glsl). No GL imports, so
 * everything here runs in Vitest.
 *
 * Units: "frame heights" (fh), the output height = 1, y up, like the shaders.
 */
import type { PortalView } from '../portal/PortalController.ts';

/**
 * Bounding box of the (unscaled) portal quad in uv (x right, y up):
 * [x0, y0, x1, y1], clamped to [0, 1]; the whole frame without a quad. The
 * night scenery (trees, ground, stones) is framed by it so it stays inside
 * the portal wherever the user holds it.
 */
export function portalBoxUv(view: Pick<PortalView, 'quad'>): [number, number, number, number] {
  const q = view.quad;
  if (!q) return [0, 0, 1, 1];
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
  for (const p of q) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return [0, 0, 1, 1];
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, 1 - p.y); y1 = Math.max(y1, 1 - p.y);
  }
  const c = (v: number) => Math.min(1, Math.max(0, v));
  x0 = c(x0); x1 = c(x1); y0 = c(y0); y1 = c(y1);
  if (x1 - x0 < 1e-3 || y1 - y0 < 1e-3) return [0, 0, 1, 1];
  return [x0, y0, x1, y1];
}

/** Head-scaled radius (haze behind the head, Hellfire halo) per head size (forehead-to-chin). */
export const MOON_PER_HEAD = 0.95;
/** Moon radius without a tracked face, and the clamp range, fh. */
export const MOON_FALLBACK_FH = 0.25;
export const MOON_MIN_FH = 0.15;
export const MOON_MAX_FH = 0.45;

/**
 * Head-scaled radius in fh: a little wider than the skull's cranium, so the
 * haze / halo behind the head frames it at any distance from the camera.
 */
export function moonRadiusFh(head: { valid: boolean; size: number }): number {
  if (!head.valid || !Number.isFinite(head.size) || head.size <= 0) return MOON_FALLBACK_FH;
  return Math.min(MOON_MAX_FH, Math.max(MOON_MIN_FH, head.size * MOON_PER_HEAD));
}
