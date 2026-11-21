import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MASK_IDS } from '../app/sceneOptions.ts';
import { EYE_FLICKER, eyeFlicker, eyeGlowWeight, figureStyleFor } from './stalkerMath.ts';

describe('figureStyleFor', () => {
  it('turns the body into a black silhouette with a dark-red rim only under the stalker', () => {
    const s = figureStyleFor('stalker');
    expect(s.silhouette).toBe(1);
    expect(Math.max(...s.fill)).toBeLessThan(0.05);
    expect(s.rim[0]).toBeGreaterThan(2 * Math.max(s.rim[1], s.rim[2]));
    expect(s.rim[0]).toBeLessThan(0.5);
    for (const id of MASK_IDS) if (id !== 'stalker') expect(figureStyleFor(id).silhouette).toBe(0);
  });
});

describe('eyeFlicker', () => {
  it('stays in range, is held within a twos frame and varies across frames', () => {
    fc.assert(
      fc.property(fc.integer({ min: -1_000_000, max: 10_000_000 }), (t) => {
        const v = eyeFlicker(t);
        expect(v).toBeGreaterThanOrEqual(EYE_FLICKER[0]);
        expect(v).toBeLessThanOrEqual(EYE_FLICKER[1]);
        expect(eyeFlicker(t + 0.5)).toBe(v);
      }),
    );
    const vals = new Set(Array.from({ length: 40 }, (_, i) => eyeFlicker(i).toFixed(4)));
    expect(vals.size).toBeGreaterThan(20);
    expect(eyeFlicker(NaN)).toBe(eyeFlicker(0));
  });
});

describe('eyeGlowWeight', () => {
  it('is 1 looking into the camera, 0 facing away, monotonic in between', () => {
    expect(eyeGlowWeight([0, 0, 1], [0, 0, 1])).toBe(1);
    expect(eyeGlowWeight([0, 0, -1], [0, 0, 1])).toBe(0);
    expect(eyeGlowWeight([NaN, 0, 1], [0, 0, 1])).toBe(0);
    fc.assert(
      fc.property(fc.double({ min: 0, max: Math.PI, noNaN: true }), fc.double({ min: 0, max: Math.PI, noNaN: true }), (a, b) => {
        const w = (t: number) => eyeGlowWeight([Math.sin(t), 0, Math.cos(t)], [0, 0, 1]);
        if (a <= b) expect(w(a)).toBeGreaterThanOrEqual(w(b) - 1e-12);
        expect(w(a)).toBeGreaterThanOrEqual(0);
        expect(w(a)).toBeLessThanOrEqual(1);
      }),
    );
  });
});
