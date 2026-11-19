import { MASK_FIT, type V3 } from './maskFit.ts';

/*
 * Plague doctor fit (PlaguePass). The mask is modelled in canonical face
 * space (scripts/build-procedural-plague.mjs); its anchors are the lens
 * centres (in front of the eyes), two points inside the beak root (at the
 * canonical nose tip and 1.2 cm in front of the mouth line) and the hood's
 * front at chin height. Each canonical landmark is moved onto where its mask
 * feature sits, so the anchor fit is the identity: the lenses over the eyes,
 * the beak root over the nose and mouth. A small inflation about the head
 * centre (at eye height, so the lenses stay on the eyes) makes the hood cover
 * the real head.
 */
export const PLAGUE_FIT: typeof MASK_FIT = {
  ...MASK_FIT,
  weights: { eyeL: 2, eyeR: 2, noseTip: 1, mouth: 1, chin: 0.5 },
  softTissue: {
    eyeL: [0.513, 0.177, 4.066] as V3,
    eyeR: [-0.513, 0.177, 4.066] as V3,
    noseTip: [0, 0, 0] as V3,
    mouth: [0, 0, 1.2] as V3,
    chin: [0, 0, 2.778] as V3,
  },
  inflate: 0.04,
  xScale: 1,
  inflateCenter: [0, 2.7, -3.4] as V3,
  offset: [0, 0, 0] as V3,
};
