import type { MaskId } from '../app/sceneOptions.ts';
import { hexToVec3, type Vec3 } from '../app/palette.ts';
import { MASK_FIT, type V3 } from './maskFit.ts';

/*
 * Stalker mask helpers (StalkerPass). The head is modelled in canonical face
 * space (scripts/build-procedural-stalker.mjs) with the canonical landmarks
 * as its anchors, so the anchor fit is the identity: the almond eyes sit
 * over the eyes, the grin on the mouth line. A small inflation about the
 * head centre (at eye height) makes the silhouette cover the real head.
 */
export const STALKER_FIT: typeof MASK_FIT = {
  ...MASK_FIT,
  weights: { eyeL: 2, eyeR: 2, noseTip: 1, mouth: 1, chin: 0.5 },
  softTissue: {
    eyeL: [0, 0, 0] as V3,
    eyeR: [0, 0, 0] as V3,
    noseTip: [0, 0, 0] as V3,
    mouth: [0, 0, 0] as V3,
    chin: [0, 0, 0] as V3,
  },
  inflate: 0.04,
  xScale: 1,
  inflateCenter: [0, 2.6, -3.5] as V3,
  offset: [0, 0, 0] as V3,
  /** A narrower jaw swing than the skull's: the grin gapes without unhinging. */
  jawMaxRad: (17 * Math.PI) / 180,
};

/**
 * Neck tuck (rest model y, cm), as the mummy's: below .x the neck starts to
 * vanish where the camera shows the clothing in front of it, fully by .y;
 * it fades out between .z and .w regardless (under the collar).
 */
export const STALKER_NECK_TUCK: readonly [number, number, number, number] = [-10.4, -12.0, -16.0, -19.0];

/** Eye glow colours: the burning core and the orange halo. */
export const EYE_CORE: Vec3 = hexToVec3('#FFF4D8');
export const EYE_HALO: Vec3 = hexToVec3('#FF8A1E');
/** Eye brightness range of eyeFlicker. */
export const EYE_FLICKER: readonly [number, number] = [0.72, 1.0];

const hash = (n: number): number => {
  const s = Math.sin(n * 91.3458 + 47.853) * 43758.5453;
  return s - Math.floor(s);
};

/**
 * Eye brightness for a 12 fps frame index (on twos): mostly a slight
 * shimmer near full brightness, with an occasional deeper dip (about one
 * frame in eight). Deterministic; non-finite indices count as 0.
 */
export function eyeFlicker(twos: number): number {
  const i = Number.isFinite(twos) ? Math.floor(twos) : 0;
  const [lo, hi] = EYE_FLICKER;
  const shimmer = 0.88 + 0.12 * (0.6 * hash(i) + 0.4 * hash(i - 1));
  const dip = hash(i * 0.37 + 5.1) < 0.125 ? 0.78 : 1;
  return lo + (hi - lo) * Math.min(Math.max((shimmer * dip - 0.66) / 0.34, 0), 1);
}

/**
 * Screen-space glow weight of an eye from its outward direction in view
 * space (x right, y up, z toward the viewer, normalized) and the direction
 * from the eye to the camera: 0 when the eye faces away (hidden behind the
 * head), 1 when it looks into the camera.
 */
export function eyeGlowWeight(outward: V3, toCamera: V3): number {
  const d = outward[0] * toCamera[0] + outward[1] * toCamera[1] + outward[2] * toCamera[2];
  if (!Number.isFinite(d)) return 0;
  const t = Math.min(Math.max((d - 0.1) / 0.45, 0), 1);
  return t * t * (3 - 2 * t);
}

/** How ComicFigurePass draws the body for a mask. */
export interface FigureStyle {
  /** 0 = the comic-styled camera image; 1 = a flat black silhouette. */
  silhouette: 0 | 1;
  /** Silhouette fill (sRGB 0..1). */
  fill: Vec3;
  /** Thin rim along the silhouette's edge (sRGB 0..1). */
  rim: Vec3;
}

const COMIC: FigureStyle = { silhouette: 0, fill: hexToVec3('#070507'), rim: hexToVec3('#070507') };
const SILHOUETTE: FigureStyle = { silhouette: 1, fill: hexToVec3('#070507'), rim: hexToVec3('#5A0A10') };

/** The body style for a mask: a black silhouette with a thin dark-red rim under the stalker, the comic body otherwise. */
export function figureStyleFor(mask: MaskId): FigureStyle {
  return mask === 'stalker' ? SILHOUETTE : COMIC;
}
