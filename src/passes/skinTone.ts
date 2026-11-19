/*
 * Per-pixel skin-tone test (TS mirror of skinScore() in
 * comic_figure.frag.glsl; keep the two in sync). Used only inside the head
 * zone's skin-aware regions (headZone.ts: the band around the head, under the
 * chin, the neck), so a broad YCbCr range is fine: it has to reject shirts
 * (white, grey, black, navy, saturated colours), not the whole world.
 *
 * Classic chroma box on 8-bit full-range BT.601 YCbCr: Cb 77..127,
 * Cr 133..173, each edge softened over SKIN_SOFT. Very dark pixels have no
 * usable chroma; in the shadow regions (under the jaw, the upper neck) they
 * count as skin via shadowScore().
 */

export const SKIN_TONE = {
  cb: [77, 127] as const,
  cr: [133, 173] as const,
  /** Smoothstep width at each edge of the box, 8-bit units. */
  soft: 6,
  /** Luminance (0..1) at or below shadow[0] is fully "shadow", none at or above shadow[1]. */
  shadow: [0.16, 0.28] as const,
};

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
}

/** Soft membership of v in [lo, hi], each edge widened by +-soft / 2. */
function box(v: number, lo: number, hi: number, soft: number): number {
  return smoothstep(lo - soft / 2, lo + soft / 2, v) * (1 - smoothstep(hi - soft / 2, hi + soft / 2, v));
}

/** BT.601 full-range Y (0..1), Cb, Cr (8-bit units) of an sRGB colour in 0..1. */
export function ycbcr(r: number, g: number, b: number): [number, number, number] {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 + 255 * (-0.168736 * r - 0.331264 * g + 0.5 * b);
  const cr = 128 + 255 * (0.5 * r - 0.418688 * g - 0.081312 * b);
  return [y, cb, cr];
}

/** 0..1: how much an sRGB colour (0..1) looks like skin. */
export function skinScore(r: number, g: number, b: number, cfg = SKIN_TONE): number {
  const [, cb, cr] = ycbcr(r, g, b);
  return box(cb, cfg.cb[0], cfg.cb[1], cfg.soft) * box(cr, cfg.cr[0], cfg.cr[1], cfg.soft);
}

/** 0..1: how dark (shadow-like) an sRGB colour (0..1) is. */
export function shadowScore(r: number, g: number, b: number, cfg = SKIN_TONE): number {
  const [y] = ycbcr(r, g, b);
  return 1 - smoothstep(cfg.shadow[0], cfg.shadow[1], y);
}
