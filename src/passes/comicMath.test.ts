import { describe, expect, it } from 'vitest';
import { blur9Sigma, BLUR9_SIGMA_TAPS, halftoneCellPx } from './comicMath.ts';

describe('halftoneCellPx', () => {
  it('is height / 135 with a 4 px floor', () => {
    expect(halftoneCellPx(1080)).toBeCloseTo(8, 6);
    expect(halftoneCellPx(720)).toBeCloseTo(720 / 135, 6);
    expect(halftoneCellPx(480)).toBe(4);
    expect(halftoneCellPx(0)).toBe(4);
  });
});

describe('blur9Sigma', () => {
  it('matches the tap weights and adds in quadrature', () => {
    expect(BLUR9_SIGMA_TAPS).toBeCloseTo(1.689, 2);
    expect(blur9Sigma(4)).toBeCloseTo(BLUR9_SIGMA_TAPS, 9);
    expect(blur9Sigma(0.04, 2)).toBeCloseTo(blur9Sigma(0.04) * Math.SQRT2, 12);
  });
});
