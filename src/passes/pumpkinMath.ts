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
    eyeL: [0.4, 0, 2.95] as V3,
    eyeR: [-0.4, 0, 2.95] as V3,
    noseTip: [0, -0.1, 0.5] as V3,
    mouth: [0, 0.2, 1.7] as V3,
    chin: [0, 0, -0.7] as V3,
  },
  inflate: 0.04,
  xScale: 1,
  /** At eye height so the eye holes stay on the eyes while the body grows. */
  inflateCenter: [0, 2.6, -3.6] as V3,
  offset: [0, 0, 0] as V3,
};

/** Candle brightness range: flicker multiplies the candle light by a value in [lo, hi]. */
export const CANDLE_FLICKER: readonly [number, number] = [0.78, 1.12];

/**
 * Candle flicker for a 12 fps frame index (on twos): a deterministic hash of
 * the index, smoothed with its neighbour so it jitters without strobing.
 * Returns [brightness in CANDLE_FLICKER, sideways sway in -1..1].
 */
export function candleFlicker(twos: number): [number, number] {
  const h = (i: number): number => {
    const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
    return s - Math.floor(s);
  };
  const i = Number.isFinite(twos) ? Math.floor(twos) : 0;
  const v = 0.65 * h(i) + 0.35 * h(i - 1);
  const [lo, hi] = CANDLE_FLICKER;
  return [lo + (hi - lo) * v, 2 * h(i + 7.31) - 1];
}
