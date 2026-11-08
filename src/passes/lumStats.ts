/** Luminance range of the person region, in display-referred [0, 1]. */
export interface LumRange {
  lo: number;
  hi: number;
}

/** Used without a segmenter, before the first sample, or with too few person pixels. */
export const DEFAULT_LUM_RANGE: LumRange = { lo: 0.08, hi: 0.78 };

/** Low / high percentiles of the person pixels. */
export const LUM_LO_PERCENTILE = 0.05;
export const LUM_HI_PERCENTILE = 0.95;
/** Minimum stretch span: keeps flat/low-contrast images from amplifying noise. */
export const MIN_LUM_SPAN = 0.2;
/** Fewer qualifying samples than this falls back to the default range. */
export const MIN_PERSON_SAMPLES = 24;
/** Mask byte (G channel) at or above this counts as a person sample. */
const MASK_THRESHOLD = 128;

function quantile(sorted: Float32Array, n: number, p: number): number {
  const idx = p * (n - 1);
  const i = Math.floor(idx);
  const j = Math.min(n - 1, i + 1);
  return sorted[i] + (sorted[j] - sorted[i]) * (idx - i);
}

/**
 * Robust person luminance range from RGBA8 samples (R = luminance,
 * G = mask). Returns null when fewer than MIN_PERSON_SAMPLES qualify.
 * `scratch` must hold at least `pixels.length / 4` floats.
 */
export function lumRangeFromSamples(
  pixels: Uint8Array,
  scratch: Float32Array = new Float32Array(pixels.length >> 2),
): LumRange | null {
  let n = 0;
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 1] >= MASK_THRESHOLD) scratch[n++] = pixels[i] / 255;
  }
  if (n < MIN_PERSON_SAMPLES) return null;
  const sorted = scratch.subarray(0, n).sort();
  let lo = quantile(sorted, n, LUM_LO_PERCENTILE);
  let hi = quantile(sorted, n, LUM_HI_PERCENTILE);
  if (hi - lo < MIN_LUM_SPAN) {
    const mid = (lo + hi) / 2;
    lo = Math.max(0, Math.min(1 - MIN_LUM_SPAN, mid - MIN_LUM_SPAN / 2));
    hi = lo + MIN_LUM_SPAN;
  }
  return { lo, hi };
}

/** Exponential smoothing step toward `target` (t in [0, 1]). */
export function smoothRange(prev: LumRange, target: LumRange, t: number): LumRange {
  return { lo: prev.lo + (target.lo - prev.lo) * t, hi: prev.hi + (target.hi - prev.hi) * t };
}
