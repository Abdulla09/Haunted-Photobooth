import { describe, expect, it } from 'vitest';
import { hairZone, inHairZone, LM_CHEEK_L, LM_CHEEK_R, LM_CHIN, LM_FOREHEAD } from './hairZone.ts';

const ASPECT = 16 / 9;

/** Landmarks of an upright face (aspect-scaled screen units) centred at (cx, cy), optionally rolled by `roll` rad. */
function face(cx: number, cy: number, roll = 0): Float32Array {
  const lm = new Float32Array(478 * 3);
  const c = Math.cos(roll), s = Math.sin(roll);
  const put = (i: number, x: number, y: number): void => {
    lm[i * 3] = (cx + c * x - s * y) / ASPECT;
    lm[i * 3 + 1] = cy + s * x + c * y;
  };
  put(LM_FOREHEAD, 0, -0.12);
  put(LM_CHIN, 0, 0.12);
  put(LM_CHEEK_R, -0.09, 0);
  put(LM_CHEEK_L, 0.09, 0);
  return lm;
}

/** A local face-frame point (aspect-scaled, y down) rotated by roll about (cx, cy). */
function local(cx: number, cy: number, x: number, y: number, roll = 0): [number, number] {
  const c = Math.cos(roll), s = Math.sin(roll);
  return [cx + c * x - s * y, cy + s * x + c * y];
}

describe('hairZone', () => {
  const cx = 0.9, cy = 0.45;

  it('covers hair above the forehead and beside the ears, keeps the neck, shoulders and body', () => {
    const z = hairZone(face(cx, cy), ASPECT)!;
    expect(z).not.toBeNull();
    expect(inHairZone(z, ...local(cx, cy, 0, -0.22))).toBe(true); // hair above the forehead
    expect(inHairZone(z, ...local(cx, cy, 0.13, -0.02))).toBe(true); // ear / side hair
    expect(inHairZone(z, ...local(cx, cy, 0, 0.14))).toBe(false); // neck below the chin
    expect(inHairZone(z, ...local(cx, cy, 0.25, 0.25))).toBe(false); // shoulder
    expect(inHairZone(z, ...local(cx, cy, 0.3, -0.05))).toBe(false); // a hand ~1.7 face widths out
  });

  it('rotates with head roll', () => {
    const roll = 0.5;
    const z = hairZone(face(cx, cy, roll), ASPECT)!;
    const hair = local(cx, cy, 0, -0.26, roll);
    expect(inHairZone(z, ...hair)).toBe(true);
    expect(inHairZone(z, ...local(cx, cy, 0, 0.14, roll))).toBe(false); // rolled neck stays
    // The tilted hair point is outside the upright zone: the zone follows the roll.
    expect(inHairZone(hairZone(face(cx, cy), ASPECT)!, ...hair)).toBe(false);
  });

  it('is null for a degenerate face', () => {
    expect(hairZone(new Float32Array(478 * 3), ASPECT)).toBeNull();
  });
});
