import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { blur9Sigma, BLUR9_SIGMA_TAPS, HEAD_SPHERE_SCALE, halftoneCellPx, headSphere } from './noirMath.ts';

const head = (o: Partial<{ valid: boolean; x: number; y: number; size: number; roll: number; yaw: number }> = {}) => ({
  valid: true,
  x: 0.5,
  y: 0.4,
  size: 0.3,
  roll: 0,
  yaw: 0,
  ...o,
});

describe('halftoneCellPx', () => {
  it('is height / 135 with a 4 px floor', () => {
    expect(halftoneCellPx(1080)).toBeCloseTo(8, 6);
    expect(halftoneCellPx(720)).toBeCloseTo(720 / 135, 6);
    expect(halftoneCellPx(480)).toBe(4);
    expect(halftoneCellPx(0)).toBe(4);
  });
});

describe('headSphere', () => {
  it('maps the head to GL pixels with y flipped', () => {
    const s = headSphere(head({ x: 0.25, y: 0.4, size: 0.3 }), 1280, 720)!;
    expect(s.centerPx[0]).toBeCloseTo(320, 6);
    expect(s.centerPx[1]).toBeCloseTo(0.6 * 720, 6);
    expect(s.radiusPx).toBeCloseTo(HEAD_SPHERE_SCALE * 0.3 * 720, 6);
    expect(s.cos).toBe(1);
    expect(s.sin).toBe(0);
  });

  it('rejects invalid, non-finite and tiny heads', () => {
    expect(headSphere(head({ valid: false }), 1280, 720)).toBeNull();
    expect(headSphere(head({ x: NaN }), 1280, 720)).toBeNull();
    expect(headSphere(head({ size: 0.001 }), 1280, 720)).toBeNull();
    expect(headSphere(head(), 0, 720)).toBeNull();
  });

  it('keeps roll on the unit circle and yaw bounded', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }),
        fc.double({ min: -5, max: 5, noNaN: true }),
        (roll, yaw) => {
          const s = headSphere(head({ roll, yaw }), 640, 480)!;
          expect(s.cos * s.cos + s.sin * s.sin).toBeCloseTo(1, 9);
          expect(Math.abs(s.yawRad)).toBeLessThanOrEqual(0.7 + 1e-12);
          expect(Math.sign(s.yawRad)).toBe(Math.sign(Math.max(-1, Math.min(1, yaw))));
        },
      ),
    );
  });
});

describe('blur9Sigma', () => {
  it('matches the tap weights and adds in quadrature', () => {
    expect(BLUR9_SIGMA_TAPS).toBeCloseTo(1.689, 2);
    expect(blur9Sigma(4)).toBeCloseTo(BLUR9_SIGMA_TAPS, 9);
    expect(blur9Sigma(0.04, 2)).toBeCloseTo(blur9Sigma(0.04) * Math.SQRT2, 12);
  });
});
