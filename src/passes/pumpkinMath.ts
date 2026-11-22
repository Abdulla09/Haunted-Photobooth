import { MASK_FIT, type V3 } from './maskFit.ts';

/*
 * Jack-o'-lantern fit and candle (PumpkinPass). The pumpkin is modelled in
 * canonical face space (scripts/build-procedural-pumpkin.mjs) and its anchors
 * are the carved features on the outer skin, in front of the face. Each
 * canonical skin landmark is moved onto where its carved feature should sit
 * (forward to the pumpkin wall; the eye holes a little wider apart than the
 * eyes), so the anchor fit is close to the identity: eye holes over the eyes,
 * the nose hole over the nose, the mouth over the mouth line. A small
 * inflation about the head centre makes sure the pumpkin covers the head.
 */
export const PUMPKIN_FIT: typeof MASK_FIT = {
  ...MASK_FIT,
  weights: { eyeL: 2, eyeR: 2, noseTip: 1, mouth: 1, chin: 0.5 },
  softTissue: {
    eyeL: [0.4, 0, 2.65] as V3,
    eyeR: [-0.4, 0, 2.65] as V3,
    noseTip: [0, -0.03, 0.67] as V3,
    /** The middle of the huge grin sits a little below the real mouth line (the real mouth hides behind the upper teeth). */
    mouth: [0, -1.33, 1.2] as V3,
    chin: [0, 0, -1.65] as V3,
  },
  inflate: 0.04,
  xScale: 1,
  /** At eye height so the eye holes stay on the eyes while the body grows. */
  inflateCenter: [0, 2.6, -3.6] as V3,
  offset: [0, 0, 0] as V3,
  /** The carved jaw drops ~3 cm at the lip when fully open (a hinge far behind the face). */
  jawMaxRad: (17 * Math.PI) / 180,
};

/**
 * The stump under the pumpkin (the asset's last part) hangs from the neck
 * pivot (neckBase.ts hangPoint): rigid with the head above canonical y
 * [0] (just under the body), hanging straight down from [1].
 */
export const PUMPKIN_HANG: readonly [number, number] = [-9.5, -15];

/** Candle brightness range: flicker multiplies the candle light by a value in [lo, hi]. */
export const CANDLE_FLICKER: readonly [number, number] = [0.4, 1.0];
/** About one twos frame in this many the flame gutters (a deep dip). */
export const CANDLE_DIP_EVERY = 7;

const hash = (i: number): number => {
  const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
};

/**
 * Candle flicker for a 12 fps frame index (on twos): an irregular jitter
 * (hashes of the index and its neighbour, plus a slow drift) with an
 * occasional deep dip when the flame gutters. Deterministic; non-finite
 * indices count as 0. Returns [brightness in CANDLE_FLICKER, sideways sway
 * in -1..1, phase in 0..1 (moves the uneven light lobes)].
 */
export function candleFlicker(twos: number): [number, number, number] {
  const i = Number.isFinite(twos) ? Math.floor(twos) : 0;
  const jitter = 0.6 * hash(i) + 0.4 * hash(i - 1);
  const drift = 0.5 + 0.5 * Math.sin(i * 0.37 + 1.3 * Math.sin(i * 0.11));
  let v = 0.62 + 0.26 * jitter + 0.12 * drift;
  if (hash(i * 0.731 + 3.3) < 1 / CANDLE_DIP_EVERY) v *= 0.45 + 0.15 * hash(i + 2.5);
  const [lo, hi] = CANDLE_FLICKER;
  const b = Math.min(Math.max(lo + (hi - lo) * (v - 0.25) / 0.75, lo), hi);
  return [b, 2 * hash(i + 7.31) - 1, hash(i + 19.7)];
}
