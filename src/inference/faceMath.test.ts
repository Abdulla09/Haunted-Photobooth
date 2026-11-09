import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import type { Landmark } from './HandTracker';
import { expAlpha, headPoseFromLandmarks, smoothHead, wrapAngle, type HeadPose } from './faceMath';

/**
 * Upright face template in on-screen units (frame-height units, x right on the
 * mirrored screen, y up), relative to the nose tip.
 */
const TEMPLATE: Record<number, [number, number]> = {
  10: [0, 0.12], // forehead top
  152: [0, -0.12], // chin
  1: [0, 0], // nose tip
  263: [-0.06, 0.04], // eye corner, screen-left
  33: [0.06, 0.04], // eye corner, screen-right
  454: [-0.08, 0], // cheek, screen-left
  234: [0.08, 0], // cheek, screen-right
};

/** Builds 478 unmirrored, y-down landmarks for a face at screen (cx, cy), scaled and rotated CCW by `rot`. */
function makeFace(opts: { cx?: number; cy?: number; scale?: number; rot?: number; aspect?: number; noseDx?: number } = {}): Landmark[] {
  const { cx = 0.5, cy = 0.5, scale = 1, rot = 0, aspect = 16 / 9, noseDx = 0 } = opts;
  const out: Landmark[] = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  for (const [k, [px0, py]] of Object.entries(TEMPLATE)) {
    const px = Number(k) === 1 ? px0 + noseDx : px0;
    const rx = (px * c - py * s) * scale;
    const ry = (px * s + py * c) * scale;
    const xm = cx + rx / aspect; // mirrored screen x
    const yd = cy - ry; // y down
    out[Number(k)] = { x: 1 - xm, y: yd, z: 0 };
  }
  return out;
}

describe('headPoseFromLandmarks', () => {
  it('upright centred face: roll 0, yaw 0, mirrored x', () => {
    const p = headPoseFromLandmarks(makeFace({ cx: 0.3, cy: 0.4 }), 0.2, 16 / 9);
    expect(p.valid).toBe(true);
    expect(p.roll).toBeCloseTo(0, 6);
    expect(p.yaw).toBeCloseTo(0, 6);
    // Centre = midpoint of eye mid (y +0.04 up) and chin (y -0.12 up) => 0.04 below the nose.
    expect(p.x).toBeCloseTo(0.3, 6);
    expect(p.y).toBeCloseTo(0.44, 6);
    expect(p.size).toBeCloseTo(0.24, 6);
    expect(p.jaw).toBeCloseTo(0.2, 6);
  });

  it('mirrors x: a face on the left of the raw image appears on the right of the screen', () => {
    const lm = makeFace({ cx: 0.5 });
    for (const l of lm) l.x -= 0.2; // shift left in the raw frame
    const p = headPoseFromLandmarks(lm, 0, 16 / 9);
    expect(p.x).toBeCloseTo(0.7, 6);
  });

  it('a face rotated +20 degrees CCW on screen gives positive roll', () => {
    const rot = (20 * Math.PI) / 180;
    const p = headPoseFromLandmarks(makeFace({ rot }), 0, 16 / 9);
    expect(p.roll).toBeCloseTo(rot, 6);
    expect(p.roll).toBeGreaterThan(0);
  });

  it('yaw follows the nose toward the screen right and clamps', () => {
    expect(headPoseFromLandmarks(makeFace({ noseDx: 0.04 }), 0, 1).yaw).toBeCloseTo(0.5, 6);
    expect(headPoseFromLandmarks(makeFace({ noseDx: -0.2 }), 0, 1).yaw).toBe(-1);
  });

  it('size scales with landmark spread', () => {
    const a = headPoseFromLandmarks(makeFace({ scale: 1 }), 0, 16 / 9);
    const b = headPoseFromLandmarks(makeFace({ scale: 2 }), 0, 16 / 9);
    expect(b.size / a.size).toBeCloseTo(2, 6);
  });

  it('missing or degenerate landmarks give valid = false', () => {
    expect(headPoseFromLandmarks(null, 0, 1).valid).toBe(false);
    expect(headPoseFromLandmarks([], 0, 1).valid).toBe(false);
    expect(headPoseFromLandmarks(makeFace().slice(0, 300), 0, 1).valid).toBe(false);
    const flat = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
    expect(headPoseFromLandmarks(flat, 0, 1).valid).toBe(false);
  });

  it('clamps jaw to 0..1', () => {
    expect(headPoseFromLandmarks(makeFace(), 1.5, 1).jaw).toBe(1);
    expect(headPoseFromLandmarks(makeFace(), -0.5, 1).jaw).toBe(0);
  });

  it('recovers centre, size and roll for any placement, scale, rotation and aspect', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.2, max: 0.8, noNaN: true }),
        fc.double({ min: 0.2, max: 0.8, noNaN: true }),
        fc.double({ min: 0.3, max: 3, noNaN: true }),
        fc.double({ min: -Math.PI * 0.9, max: Math.PI * 0.9, noNaN: true }),
        fc.double({ min: 0.5, max: 2.5, noNaN: true }),
        (cx, cy, scale, rot, aspect) => {
          const p = headPoseFromLandmarks(makeFace({ cx, cy, scale, rot, aspect }), 0, aspect);
          expect(p.valid).toBe(true);
          expect(p.size).toBeCloseTo(0.24 * scale, 6);
          expect(wrapAngle(p.roll - rot)).toBeCloseTo(0, 6);
          expect(p.yaw).toBeCloseTo(0, 6);
          // Centre is 0.04 * scale below the nose along the rotated face axis.
          const ox = 0.04 * scale * Math.sin(rot);
          const oy = 0.04 * scale * Math.cos(rot);
          expect(p.x).toBeCloseTo(cx + ox / aspect, 6);
          expect(p.y).toBeCloseTo(cy + oy, 6);
        },
      ),
    );
  });
});

describe('smoothHead', () => {
  const pose = (o: Partial<HeadPose>): HeadPose => ({ valid: true, x: 0.5, y: 0.5, size: 0.3, roll: 0, yaw: 0, jaw: 0, ...o });

  it('snaps from an invalid previous pose', () => {
    const t = pose({ x: 0.2 });
    expect(smoothHead({ ...t, valid: false }, t, 16)).toEqual(t);
  });

  it('is frame-rate independent', () => {
    const target = pose({ x: 1 });
    let a = pose({ x: 0 });
    for (let i = 0; i < 6; i++) a = smoothHead(a, target, 10);
    const b = smoothHead(pose({ x: 0 }), target, 60);
    expect(a.x).toBeCloseTo(b.x, 9);
    expect(b.x).toBeCloseTo(expAlpha(60, 70), 9);
  });

  it('unwraps roll across +-PI along the shortest arc', () => {
    const next = smoothHead(pose({ roll: Math.PI - 0.1 }), pose({ roll: -Math.PI + 0.1 }), 1000);
    expect(Math.abs(wrapAngle(next.roll - (-Math.PI + 0.1)))).toBeLessThan(0.01);
    const mid = smoothHead(pose({ roll: Math.PI - 0.1 }), pose({ roll: -Math.PI + 0.1 }), 10);
    expect(Math.abs(mid.roll)).toBeGreaterThan(Math.PI - 0.1);
  });
});
