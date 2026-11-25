import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MASK_IDS } from '../app/sceneOptions.ts';
import { portalBoxUv } from './nightScene.ts';
import { THUMB_FRAMING, THUMB_PORTAL, THUMB_YAW_DEG, THUMB_PITCH_DEG, thumbnailFaceMatrix } from './thumbnailPose.ts';

const col = (m: Float32Array, c: number) => [m[c * 4], m[c * 4 + 1], m[c * 4 + 2]];
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

describe('thumbnailFaceMatrix', () => {
  it('is a proper rigid transform for any yaw / pitch', () => {
    fc.assert(
      fc.property(fc.double({ min: -80, max: 80, noNaN: true }), fc.double({ min: -40, max: 40, noNaN: true }), (yaw, pitch) => {
        const m = thumbnailFaceMatrix(yaw, pitch, 30, 2);
        const [x, y, z] = [col(m, 0), col(m, 1), col(m, 2)];
        for (const v of [x, y, z]) expect(dot(v, v)).toBeCloseTo(1, 6);
        expect(dot(x, y)).toBeCloseTo(0, 6);
        expect(dot(y, z)).toBeCloseTo(0, 6);
        expect(dot(cross(x, y), z)).toBeCloseTo(1, 6); // det +1
        expect([m[3], m[7], m[11], m[15]]).toEqual([0, 0, 0, 1]);
      }),
    );
  });

  it('places the head in front of the camera, turned toward screen-left and nodding down', () => {
    const m = thumbnailFaceMatrix(THUMB_YAW_DEG, THUMB_PITCH_DEG, 34, 2.5);
    expect(m[12]).toBe(0);
    expect(m[13]).toBe(-2.5);
    expect(m[14]).toBe(-34);
    const nose = col(m, 2); // model +Z (out of the face) in camera space
    expect(nose[0]).toBeLessThan(0);
    expect(nose[1]).toBeLessThan(0);
    expect(nose[2]).toBeGreaterThan(0.8);
  });

  it('frames every mask in front of the camera', () => {
    for (const id of MASK_IDS) {
      expect(THUMB_FRAMING[id].distanceCm).toBeGreaterThan(20);
      expect(Math.abs(THUMB_FRAMING[id].liftCm)).toBeLessThan(6);
    }
  });
});

describe('thumbnail portal', () => {
  it('covers the whole thumbnail', () => {
    expect(THUMB_PORTAL.state).toBe('open');
    expect(portalBoxUv(THUMB_PORTAL)).toEqual([0, 0, 1, 1]);
  });
});
