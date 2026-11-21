import { describe, expect, it } from 'vitest';
import {
  MOON_FALLBACK_FH,
  MOON_MAX_FH,
  MOON_MIN_FH,
  MOON_PER_HEAD,
  moonRadiusFh,
  portalBoxUv,
} from './nightScene.ts';

describe('moonRadiusFh', () => {
  it('scales with the head and clamps, with a fallback without a face', () => {
    expect(moonRadiusFh({ valid: true, size: 0.3 })).toBeCloseTo(0.3 * MOON_PER_HEAD, 9);
    expect(moonRadiusFh({ valid: true, size: 0.01 })).toBe(MOON_MIN_FH);
    expect(moonRadiusFh({ valid: true, size: 5 })).toBe(MOON_MAX_FH);
    expect(moonRadiusFh({ valid: false, size: 0.3 })).toBe(MOON_FALLBACK_FH);
    expect(moonRadiusFh({ valid: true, size: NaN })).toBe(MOON_FALLBACK_FH);
  });
});

describe('portalBoxUv', () => {
  it('is the quad bounding box with y flipped to uv', () => {
    const quad = [{ x: 0.2, y: 0.1 }, { x: 0.8, y: 0.15 }, { x: 0.75, y: 0.9 }, { x: 0.25, y: 0.95 }] as const;
    const [x0, y0, x1, y1] = portalBoxUv({ quad });
    expect(x0).toBeCloseTo(0.2, 9);
    expect(x1).toBeCloseTo(0.8, 9);
    expect(y0).toBeCloseTo(0.05, 9);
    expect(y1).toBeCloseTo(0.9, 9);
  });
  it('clamps to the frame and falls back to the whole frame', () => {
    expect(portalBoxUv({ quad: null })).toEqual([0, 0, 1, 1]);
    const off = [{ x: -0.5, y: -0.2 }, { x: 1.4, y: -0.2 }, { x: 1.4, y: 1.3 }, { x: -0.5, y: 1.3 }] as const;
    expect(portalBoxUv({ quad: off })).toEqual([0, 0, 1, 1]);
    const bad = [{ x: NaN, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] as const;
    expect(portalBoxUv({ quad: bad })).toEqual([0, 0, 1, 1]);
  });
});
