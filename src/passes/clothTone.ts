/*
 * Clothing-colour test for the neck (TS mirror of skin_cloth.glsl; keep the
 * two in sync). The skin box (skinTone.ts) misses dark, low-saturation neck
 * skin in shadow and the dark inside of a collar opening, so inside the neck
 * region a pixel is also hidden when its colour is far from every clothing
 * reference colour. The references are camera colours sampled each frame at
 * a few points of the shirt just below the neck capsule and at the shoulders
 * (clothSamplePoints); a sample counts only on the person mask and when it
 * does not look like skin (clothRefValid).
 *
 * Distance between two colours: a shading-tolerant one, so a shirt in its own
 * shade still matches its lit part: luminance as a weighted log ratio, and
 * the BT.601 chroma divided by the luminance (both with a small offset so
 * near-black pixels stay stable). The match is soft (smoothstep on the
 * smallest distance to any reference).
 *
 * The shader evaluates this for neck pixels and for the spine (where the
 * matching shirt hides the spine, so the spine ends at the collar).
 */
import type { NeckCapsule } from './headZone.ts';
import { shadowScore, skinScore, ycbcr } from './skinTone.ts';

export type Rgb = readonly [number, number, number];

export const CLOTH_TONE = {
  /**
   * Weight of the log luminance ratio (shading tolerance): lumaWeight when the pixel is lighter
   * than the reference, lumaWeightDarker when it is darker (a pixel much darker than any sampled
   * clothing is more likely shadowed neck skin or the inside of the collar than the shirt).
   */
  lumaWeight: 0.25,
  lumaWeightDarker: 0.45,
  /**
   * Light neutral references (white / grey fabric: luminance from lightRef[0] to lightRef[1]
   * and neutral): shaded fabric is much darker than its lit part, so the darker weight is
   * lightDarker[0] down to a log ratio of lightKnee and lightDarker[1] beyond (the dark inside of
   * the collar and greyish neck skin in shadow are still far).
   */
  lightRef: [0.5, 0.7] as const,
  lightDarker: [0.3, 0.6] as const,
  lightKnee: 0.7,
  /**
   * Neutral: saturation (chroma length / (luminance + offset)) fully neutral below neutral[0],
   * not above neutral[1]. Warm-lit white fabric falls inside the broad skin box; in the neck
   * a neutral pixel matching the clothing is not skin, and a neutral sample is a valid reference.
   */
  neutral: [0.06, 0.09] as const,
  /** Luminance offset for the log ratio and the chroma normalization. */
  offset: 0.03,
  /** Distance: full match below match[0], none above match[1]. */
  match: [0.2, 0.3] as const,
  /**
   * Spatial coherence: a pixel whose neighbours belowCm cm further down the neck axis all match
   * the clothing is the shirt when it matches at looseScale times the match distances.
   */
  belowCm: [0.4, 0.8, 1.3] as const,
  looseScale: 1.6,
  /** A reference counts when the mask is above this and its skin score below skinMax (or it is neutral). */
  maskMin: 0.5,
  skinMax: 0.5,
};

/** Reference sample points: offsets from the capsule bottom (along: axis lengths down; side: bottom radii). */
export const CLOTH_POINTS: ReadonlyArray<{ along: number; side: number }> = [
  { along: 0.35, side: 0 },
  { along: 0.6, side: 0 },
  { along: 0.15, side: -1.3 },
  { along: 0.15, side: 1.3 },
  { along: 0.05, side: -2.2 },
  { along: 0.05, side: 2.2 },
  { along: 0.45, side: -1.6 },
  { along: 0.45, side: 1.6 },
  // Just below the collar, close to the axis (the shirt front between jacket lapels).
  { along: 0.1, side: -0.7 },
  { along: 0.1, side: 0.7 },
  { along: 0.25, side: -0.9 },
  { along: 0.25, side: 0.9 },
];
export const CLOTH_REFS = CLOTH_POINTS.length;
/** All points unused. */
export const NO_CLOTH_POINTS: Float32Array = new Float32Array(CLOTH_REFS * 2).fill(-1);

/** Shading-tolerant distance of pixel colour a from reference colour b (sRGB 0..1; not symmetric in luminance). */
function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
}

/** 0..1: how neutral (unsaturated) a colour is, shading-normalized. */
export function neutralScore(c: Rgb, cfg = CLOTH_TONE): number {
  const [y, cb, cr] = ycbcr(c[0], c[1], c[2]);
  const sat = Math.hypot(cb - 128, cr - 128) / 255 / (y + cfg.offset);
  return 1 - smoothstep(cfg.neutral[0], cfg.neutral[1], sat);
}

/** 0..1: how much a reference is light neutral fabric (white / light grey). */
export function lightRefScore(c: Rgb, cfg = CLOTH_TONE): number {
  const [y] = ycbcr(c[0], c[1], c[2]);
  return smoothstep(cfg.lightRef[0], cfg.lightRef[1], y) * neutralScore(c, cfg);
}

export function clothDistance(a: Rgb, b: Rgb, cfg = CLOTH_TONE): number {
  const [ya, cba, cra] = ycbcr(a[0], a[1], a[2]);
  const [yb, cbb, crb] = ycbcr(b[0], b[1], b[2]);
  const ka = ya + cfg.offset, kb = yb + cfg.offset;
  const lr = Math.log(ka / kb);
  let dl = cfg.lumaWeight * lr;
  if (lr < 0) {
    const light = lightRefScore(b, cfg);
    const w1 = cfg.lumaWeightDarker + (cfg.lightDarker[0] - cfg.lumaWeightDarker) * light;
    const w2 = cfg.lumaWeightDarker + (cfg.lightDarker[1] - cfg.lumaWeightDarker) * light;
    dl = w1 * Math.min(-lr, cfg.lightKnee) + w2 * Math.max(-lr - cfg.lightKnee, 0);
  }
  const dcb = (cba - 128) / 255 / ka - (cbb - 128) / 255 / kb;
  const dcr = (cra - 128) / 255 / ka - (crb - 128) / 255 / kb;
  return Math.hypot(dl, dcb, dcr);
}

/** True when a sampled colour (with its mask value) can serve as a clothing reference. */
export function clothRefValid(c: Rgb, mask: number, cfg = CLOTH_TONE): boolean {
  return mask > cfg.maskMin && (skinScore(c[0], c[1], c[2]) < cfg.skinMax || neutralScore(c, cfg) > 0.5);
}

/** 0..1: how well a colour matches the closest clothing reference (0 without references); scale widens the match distances. */
export function clothMatch(c: Rgb, refs: readonly Rgb[], cfg = CLOTH_TONE, scale = 1): number {
  let d = Infinity;
  for (const r of refs) d = Math.min(d, clothDistance(c, r, cfg));
  return 1 - smoothstep(cfg.match[0] * scale, cfg.match[1] * scale, d);
}

/**
 * 0..1 hide score of a person pixel in the head zone's skin-aware region
 * (before the region weight): skin, or dark where shadowW says shadows are
 * neck, or (where clothW says the neck is) not matching the clothing.
 * Where clothW applies, a neutral pixel matching the clothing is not skin
 * (warm-lit white fabric), and below (0..1: the smallest clothing match of
 * the pixels just below, CLOTH_TONE.belowCm) lets a pixel connected to the
 * shirt match at the loose distances.
 */
export function neckHideScore(c: Rgb, refs: readonly Rgb[], shadowW: number, clothW: number, below = 0, cfg = CLOTH_TONE): number {
  const m = clothMatch(c, refs, cfg);
  // Full discount wherever clothW > 0 (the region weight multiplies the score later; scaling by it too would peak in the feather).
  const skin = skinScore(c[0], c[1], c[2]) * (clothW > 0 ? 1 - neutralScore(c, cfg) * m : 1);
  const dark = shadowW * shadowScore(c[0], c[1], c[2]);
  const match = Math.max(m, below * clothMatch(c, refs, cfg, cfg.looseScale));
  const notCloth = clothW * (1 - match);
  return Math.max(skin, dark, notCloth);
}

/**
 * Reference points for a neck capsule, as camera-texture uv (unmirrored,
 * top-row-first, as the shaders sample uVideo / uMask): CLOTH_POINTS below
 * the capsule bottom along its axis and sideways. Points outside the frame
 * are (-1, -1) (unused). Flat array of CLOTH_REFS (x, y) pairs.
 */
export function clothSamplePoints(n: NeckCapsule, aspect: number): Float32Array {
  const out = new Float32Array(CLOTH_REFS * 2).fill(-1);
  const ux = n.b[0] - n.a[0], uy = n.b[1] - n.a[1];
  const len = Math.hypot(ux, uy);
  if (!(len > 0) || !(aspect > 0)) return out;
  const dx = ux / len, dy = uy / len; // down the axis
  const sx = -dy, sy = dx; // sideways
  CLOTH_POINTS.forEach((p, i) => {
    const zx = n.b[0] + dx * p.along * len + sx * p.side * n.rb;
    const zy = n.b[1] + dy * p.along * len + sy * p.side * n.rb;
    const u = (zx / aspect + 1) / 2, v = (zy + 1) / 2; // display uv, y up
    if (u > 0.01 && u < 0.99 && v > 0.01 && v < 0.99) {
      out[i * 2] = 1 - u;
      out[i * 2 + 1] = 1 - v;
    }
  });
  return out;
}
