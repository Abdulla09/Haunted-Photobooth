import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  createGloveUniforms,
  createHandsState,
  GLOVE,
  GLOVE_BONES,
  gloveSdf,
  gloveUniforms,
  HAND_POINTS,
  handSizePx,
  mirrorHandPoints,
} from './gloveMath.ts';

const W = 1280, H = 720;

/**
 * A plausible open hand (unmirrored, normalized, y down): wrist at (cx, cy),
 * fingers pointing up, rotated by `rot`, palm length `s` (frame-height units).
 */
function openHand(cx: number, cy: number, s: number, rot: number, spread = 0.15): { x: number; y: number; z: number }[] {
  const pts: [number, number][] = [[0, 0]];
  // Thumb: from the wrist out to the side.
  for (let k = 1; k <= 4; k++) pts.push([-0.35 * s * k * 0.55, -0.3 * s * k * 0.5]);
  // Four fingers: knuckle row at palm length, three joints up.
  for (let f = 0; f < 4; f++) {
    const a = (f - 1.5) * spread;
    const kx = (f - 1.5) * 0.22 * s, ky = -s;
    pts.push([kx, ky]);
    for (let j = 1; j <= 3; j++) pts.push([kx + Math.sin(a) * 0.3 * s * j, ky - Math.cos(a) * 0.3 * s * j]);
  }
  const c = Math.cos(rot), sn = Math.sin(rot);
  return pts.map(([x, y]) => ({ x: cx + (c * x - sn * y) * (H / W), y: cy + sn * x + c * y, z: 0 }));
}

function setup(lm: { x: number; y: number }[]) {
  const hands = createHandsState();
  expect(mirrorHandPoints(lm, hands, 0)).toBe(true);
  hands.count = 1;
  const u = createGloveUniforms();
  gloveUniforms(hands, W, H, u);
  return { hands, u };
}

describe('mirrorHandPoints', () => {
  it('mirrors x and keeps y down', () => {
    const lm = openHand(0.3, 0.7, 0.12, 0);
    const { hands } = setup(lm);
    expect(hands.points[0]).toBeCloseTo(1 - lm[0].x, 6);
    expect(hands.points[1]).toBeCloseTo(lm[0].y, 6);
    expect(hands.points[8 * 2]).toBeCloseTo(1 - lm[8].x, 6);
  });

  it('rejects missing, short or non-finite input', () => {
    const hands = createHandsState();
    expect(mirrorHandPoints(null, hands, 0)).toBe(false);
    expect(mirrorHandPoints(openHand(0.5, 0.5, 0.1, 0).slice(0, 20), hands, 0)).toBe(false);
    const bad = openHand(0.5, 0.5, 0.1, 0);
    bad[3].x = NaN;
    expect(mirrorHandPoints(bad, hands, 0)).toBe(false);
    expect(mirrorHandPoints(openHand(0.5, 0.5, 0.1, 0), hands, 2)).toBe(false);
  });
});

describe('gloveUniforms / gloveSdf', () => {
  it('converts to GL px (y up) and sizes the region from the palm', () => {
    const lm = openHand(0.5, 0.8, 0.15, 0);
    const { u } = setup(lm);
    expect(u.count).toBe(1);
    expect(u.pts[0]).toBeCloseTo((1 - lm[0].x) * W, 3);
    expect(u.pts[1]).toBeCloseTo((1 - lm[0].y) * H, 3);
    // Palm 0.15 H = 108 px -> hand size ~216 px.
    expect(handSizePx(u.pts, 0)).toBeGreaterThan(200);
    expect(handSizePx(u.pts, 0)).toBeLessThan(240);
    expect(u.params[0]).toBeCloseTo(GLOVE.fingerRadius * u.size[0], 6);
  });

  it('keeps every landmark and bone inside, far points outside, and stays inside its box', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.25, max: 0.75, noNaN: true }),
        fc.double({ min: 0.3, max: 0.8, noNaN: true }),
        fc.double({ min: 0.05, max: 0.2, noNaN: true }),
        fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }),
        fc.double({ min: 0, max: 0.4, noNaN: true }),
        (cx, cy, s, rot, spread) => {
          const { u } = setup(openHand(cx, cy, s, rot, spread));
          expect(u.count).toBe(1);
          const size = u.size[0];
          for (let i = 0; i < HAND_POINTS; i++) expect(gloveSdf(u, 0, u.pts[i * 2], u.pts[i * 2 + 1])).toBeLessThan(0);
          for (const [a, b] of GLOVE_BONES) {
            const mx = (u.pts[a * 2] + u.pts[b * 2]) / 2, my = (u.pts[a * 2 + 1] + u.pts[b * 2 + 1]) / 2;
            expect(gloveSdf(u, 0, mx, my)).toBeLessThan(0);
          }
          // Grid scan: any inside sample lies in the box; points one hand size off the box are outside.
          const [x0, y0, x1, y1] = u.box;
          for (let gy = 0; gy <= 24; gy++) {
            for (let gx = 0; gx <= 24; gx++) {
              const x = x0 - size + ((x1 - x0 + 2 * size) * gx) / 24;
              const y = y0 - size + ((y1 - y0 + 2 * size) * gy) / 24;
              if (gloveSdf(u, 0, x, y) < 0) {
                expect(x).toBeGreaterThanOrEqual(x0);
                expect(x).toBeLessThanOrEqual(x1);
                expect(y).toBeGreaterThanOrEqual(y0);
                expect(y).toBeLessThanOrEqual(y1);
              }
            }
          }
          expect(gloveSdf(u, 0, x0 - size, y0 - size)).toBeGreaterThan(0);
          expect(gloveSdf(u, 0, x1 + size, y1 + size)).toBeGreaterThan(0);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('leaves the gap between spread fingertips outside', () => {
    const { u } = setup(openHand(0.5, 0.8, 0.15, 0, 0.4));
    // Midpoint between the index (8) and middle (12) fingertips.
    const x = (u.pts[16] + u.pts[24]) / 2, y = (u.pts[17] + u.pts[25]) / 2;
    expect(gloveSdf(u, 0, x, y)).toBeGreaterThan(0);
  });

  it('skips degenerate hands and reports zero when none are tracked', () => {
    const hands = createHandsState();
    const u = createGloveUniforms();
    expect(gloveUniforms(hands, W, H, u)).toBe(0);
    hands.count = 1; // all points at the origin: zero size
    expect(gloveUniforms(hands, W, H, u)).toBe(0);
  });
});
