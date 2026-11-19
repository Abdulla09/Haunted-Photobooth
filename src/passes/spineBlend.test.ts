import { describe, expect, it } from 'vitest';
import { apply, eulerRot, headAngles, spineBodyMatrix, spineWeight, SPINE_MOTION, type V3 } from './spineBlend.ts';

/** Column-major face matrix: scale * R(yaw, pitch, roll) + t. */
function faceMatrix(yaw: number, pitch: number, roll: number, scale: number, t: V3): Float32Array {
  const R = eulerRot(yaw, pitch, roll);
  const m = new Float32Array(16);
  for (let r = 0; r < 3; r++) {
    for (let k = 0; k < 3; k++) m[k * 4 + r] = scale * R[r * 3 + k];
    m[12 + r] = t[r];
  }
  m[15] = 1;
  return m;
}
const deg = Math.PI / 180;

describe('spine blend', () => {
  it('recovers yaw, pitch, roll and scale', () => {
    const a = headAngles(faceMatrix(30 * deg, -12 * deg, 8 * deg, 1.3, [1, -2, -50]));
    expect(a.yaw).toBeCloseTo(30 * deg, 5);
    expect(a.pitch).toBeCloseTo(-12 * deg, 5);
    expect(a.roll).toBeCloseTo(8 * deg, 5);
    expect(a.scale).toBeCloseTo(1.3, 5);
  });

  it('weights: top follows the head fully, bottom the body, monotonic', () => {
    expect(spineWeight(-5, -5, -17.5)).toBe(0);
    expect(spineWeight(-3, -5, -17.5)).toBe(0);
    expect(spineWeight(-17.5, -5, -17.5)).toBe(1);
    expect(spineWeight(-20, -5, -17.5)).toBe(1);
    let prev = 0;
    for (let y = -5; y >= -17.5; y -= 0.5) {
      const w = spineWeight(y, -5, -17.5);
      expect(w).toBeGreaterThanOrEqual(prev);
      prev = w;
    }
  });

  it('body: same pivot image and scale, upright, a quarter of yaw and roll', () => {
    const pivot: V3 = [0, -7, -3];
    const m = faceMatrix(40 * deg, 20 * deg, -16 * deg, 1.1, [3, -1, -60]);
    const b = spineBodyMatrix(m, pivot);
    const pm = apply(m, pivot), pb = apply(b, pivot);
    for (let k = 0; k < 3; k++) expect(pb[k]).toBeCloseTo(pm[k], 4);
    const a = headAngles(b);
    expect(a.scale).toBeCloseTo(1.1, 5);
    expect(a.yaw).toBeCloseTo(SPINE_MOTION.yawFollow * 40 * deg, 5);
    expect(a.roll).toBeCloseTo(SPINE_MOTION.rollFollow * -16 * deg, 5);
    expect(a.pitch).toBeCloseTo(0, 5); // upright
  });

  it('an unrotated head gives the head matrix; a fit is applied first', () => {
    const m = faceMatrix(0, 0, 0, 1, [2, 3, -40]);
    const fit = faceMatrix(0, 0.1, 0, 1.2, [0, 1, -2]);
    const b = spineBodyMatrix(m, [0, -10, -1], new Float32Array(16), SPINE_MOTION, fit);
    const mf = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) mf[c * 4 + r] = m[r] * fit[c * 4] + m[4 + r] * fit[c * 4 + 1] + m[8 + r] * fit[c * 4 + 2] + m[12 + r] * fit[c * 4 + 3];
    for (let i = 0; i < 16; i++) expect(b[i]).toBeCloseTo(mf[i], 4);
  });
});
