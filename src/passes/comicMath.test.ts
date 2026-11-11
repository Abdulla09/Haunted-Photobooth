import { describe, expect, it } from 'vitest';
import {
  blur9Sigma,
  BLUR9_SIGMA_TAPS,
  BURST_FALLBACK_UV,
  burstCenterUv,
  halftoneCellPx,
  sunburstLight,
  SUNBURST_RAYS,
} from './comicMath.ts';

describe('burstCenterUv', () => {
  it('flips y to uv and clamps', () => {
    expect(burstCenterUv({ valid: true, x: 0.3, y: 0.25 })).toEqual([0.3, 0.75]);
    expect(burstCenterUv({ valid: true, x: -1, y: 2 })).toEqual([0, 0]);
  });
  it('falls back to the upper centre without a face', () => {
    expect(burstCenterUv({ valid: false, x: 0.1, y: 0.1 })).toEqual([...BURST_FALLBACK_UV]);
    expect(burstCenterUv({ valid: true, x: NaN, y: 0.1 })).toEqual([...BURST_FALLBACK_UV]);
  });
});

describe('sunburstLight', () => {
  it('alternates light / dark rays, half of the turn each', () => {
    const n = 3600;
    let light = 0;
    let flips = 0;
    let prev = -1;
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.5) / n) * 2 * Math.PI;
      const v = sunburstLight(Math.cos(a), Math.sin(a));
      light += v;
      if (prev >= 0 && v !== prev) flips++;
      prev = v;
    }
    expect(light / n).toBeCloseTo(0.5, 2);
    // Two edges per wedge, minus the seam pair that falls between samples.
    expect(flips).toBeGreaterThanOrEqual(2 * SUNBURST_RAYS - 1);
    expect(flips).toBeLessThanOrEqual(2 * SUNBURST_RAYS);
  });
  it('is independent of distance from the centre', () => {
    expect(sunburstLight(1, 0.2)).toBe(sunburstLight(100, 20));
  });
});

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
