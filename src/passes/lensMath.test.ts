import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createBlend, FACE_LANDMARK_COUNT, identityMat4 } from '../inference/poseMath.ts';
import {
  createLensFrame,
  LENS_EYES,
  LENS_MIN_FORESHORTEN,
  LENS_MIN_GAP,
  LENS_RADIUS,
  LENS_RAISE,
  LENS_INSET,
  lensGap,
  LENS_SMOOTHING_MS,
  lensForeshorten,
  lensFramesFromFace,
  LensSmoother,
  yawFromMatrix,
  type LensFrame,
} from './lensMath.ts';

const W = 1280;
const H = 720;

/** Mirrored landmarks (x mirrored, y down) with the four eye corners set. */
function face(c: { lo: [number, number]; li: [number, number]; ro: [number, number]; ri: [number, number] }): Float32Array {
  const lm = new Float32Array(FACE_LANDMARK_COUNT * 3).fill(0.5);
  const set = (i: number, p: [number, number]) => {
    lm[i * 3] = p[0];
    lm[i * 3 + 1] = p[1];
  };
  set(263, c.lo);
  set(362, c.li);
  set(33, c.ro);
  set(133, c.ri);
  return lm;
}

/** Level, frontal face: screen-left eye on the left, outer corners outermost. */
const level = () => face({ lo: [0.38, 0.4], li: [0.46, 0.4], ro: [0.62, 0.4], ri: [0.54, 0.4] });

function yawMatrix(yaw: number): Float32Array {
  const m = identityMat4();
  m[0] = Math.cos(yaw);
  m[2] = -Math.sin(yaw);
  m[8] = Math.sin(yaw);
  m[10] = Math.cos(yaw);
  return m;
}

const frames = (): [LensFrame, LensFrame] => [createLensFrame(-1), createLensFrame(1)];

describe('lensFramesFromFace', () => {
  it('raises and insets the corner midpoint, sizes from the corner distance and points x to the outer side', () => {
    const out = frames();
    expect(lensFramesFromFace(level(), identityMat4(), createBlend(), W, H, out)).toBe(true);
    const [l, r] = out;
    const ew = 0.08 * W;
    expect(l.cx).toBeCloseTo(0.42 * W + LENS_INSET * ew, 3); // moved toward the nose (right)
    expect(r.cx).toBeCloseTo(0.58 * W - LENS_INSET * ew, 3);
    expect(l.cy).toBeCloseTo(0.6 * H + LENS_RAISE * ew, 3);
    expect(l.width).toBeCloseTo(ew, 3);
    // Diameter 1.6 eye widths; 2 - 2 * 0.12 - 1.6 = 0.16 eye widths of bridge: no shrink.
    expect(l.radius).toBeCloseTo(LENS_RADIUS * ew, 3);
    expect(2 * LENS_RADIUS).toBeGreaterThanOrEqual(1.55);
    expect(2 * LENS_RADIUS).toBeLessThanOrEqual(1.65);
    expect(lensGap(out)).toBeCloseTo((2 - 2 * LENS_INSET - 2 * LENS_RADIUS) * ew, 3);
    expect(l.ax).toBeCloseTo(-1, 6); // screen-left lens: outer corner is to the left
    expect(r.ax).toBeCloseTo(1, 6);
    expect(l.uy).toBeCloseTo(1, 6); // both "up" axes point up
    expect(r.uy).toBeCloseTo(1, 6);
    expect(l.side).toBe(-1);
    expect(r.side).toBe(1);
    expect(l.foreshorten).toBe(1);
    expect(r.heightScale).toBe(1);
  });

  it('ends each strap at the face-oval side landmark on its own screen side', () => {
    const lm = level();
    lm[454 * 3] = 0.25; // subject's left cheek side: screen-left after mirroring
    lm[454 * 3 + 1] = 0.45;
    lm[234 * 3] = 0.75;
    lm[234 * 3 + 1] = 0.46;
    const out = frames();
    lensFramesFromFace(lm, identityMat4(), createBlend(), W, H, out);
    expect(out[0].sx).toBeCloseTo(0.25 * W, 3);
    expect(out[0].sy).toBeCloseTo(0.55 * H, 3);
    expect(out[1].sx).toBeCloseTo(0.75 * W, 3);
    expect(out[1].sy).toBeCloseTo(0.54 * H, 3);
    // Strap ends lie beyond the outer side of their lens.
    for (const f of out) expect((f.sx - f.cx) * f.ax + (f.sy - f.cy) * f.ay).toBeGreaterThan(0);
    // A non-finite strap end collapses to the lens centre.
    lm[234 * 3] = NaN;
    lensFramesFromFace(lm, identityMat4(), createBlend(), W, H, out);
    expect(out[1].sx).toBe(out[1].cx);
  });
  it('corrects for aspect (px distances) and takes the roll from the eye line', () => {
    const lm = face({ lo: [0.4, 0.3], li: [0.4, 0.4], ro: [0.6, 0.4], ri: [0.55, 0.4] });
    const out = frames();
    lensFramesFromFace(lm, identityMat4(), createBlend(), W, H, out);
    expect(out[0].width).toBeCloseTo(0.1 * H, 3);
    // Eye centres (GL px): (0.4 W, 0.65 H) and (0.575 W, 0.6 H).
    const lx = 0.175 * W, ly = -0.05 * H, ll = Math.hypot(lx, ly);
    expect(out[1].ax).toBeCloseTo(lx / ll, 6);
    expect(out[1].ay).toBeCloseTo(ly / ll, 6);
    expect(out[0].ax).toBeCloseTo(-lx / ll, 6);
    expect(out[0].ay).toBeCloseTo(-ly / ll, 6);
  });

  it('never lets the lenses come closer than the minimum gap, and never grows them', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.0, max: 0.15, noNaN: true }),
        fc.double({ min: 0.03, max: 0.12, noNaN: true }),
        fc.double({ min: -0.03, max: 0.03, noNaN: true }),
        fc.double({ min: -1.2, max: 1.2, noNaN: true }),
        (gap, eye, tilt, yaw) => {
          const lm = face({
            lo: [0.5 - gap - eye, 0.4 + tilt],
            li: [0.5 - gap, 0.4],
            ro: [0.5 + gap + eye, 0.4 - tilt],
            ri: [0.5 + gap, 0.4],
          });
          const out = frames();
          if (!lensFramesFromFace(lm, yawMatrix(yaw), createBlend(), W, H, out)) return;
          const w = (out[0].width + out[1].width) / 2;
          expect(lensGap(out)).toBeGreaterThanOrEqual(LENS_MIN_GAP * w - 1e-6);
          for (const f of out) {
            expect(f.radius).toBeLessThanOrEqual(LENS_RADIUS * f.width + 1e-9);
            expect(f.radius).toBeGreaterThanOrEqual(0);
          }
        },
      ),
    );
  });

  it('rejects degenerate input', () => {
    const lm = face({ lo: [0.4, 0.4], li: [0.4, 0.4], ro: [0.6, 0.4], ri: [0.55, 0.4] });
    expect(lensFramesFromFace(lm, identityMat4(), createBlend(), W, H, frames())).toBe(false);
    expect(lensFramesFromFace(level(), identityMat4(), createBlend(), 0, H, frames())).toBe(false);
  });

  it('applies the squint to the matching lens', () => {
    const out = frames();
    lensFramesFromFace(level(), identityMat4(), { eyeSquintLeft: 1, eyeSquintRight: 0.5 }, W, H, out);
    expect(out[0].heightScale).toBeCloseTo(0.9, 9);
    expect(out[1].heightScale).toBeCloseTo(0.95, 9);
  });

  it('ignores every landmark except the four corners and the strap ends (blinks do not change the lens)', () => {
    const base = frames();
    lensFramesFromFace(level(), identityMat4(), createBlend(), W, H, base);
    const corners = new Set<number>(LENS_EYES.flatMap((e) => [e.outer, e.inner, e.ear]));
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.nat(FACE_LANDMARK_COUNT * 3 - 1), fc.double({ min: -1, max: 2, noNaN: true }))), (edits) => {
        const lm = level();
        for (const [i, v] of edits) if (!corners.has(Math.floor(i / 3))) lm[i] = v;
        const out = frames();
        lensFramesFromFace(lm, identityMat4(), createBlend(), W, H, out);
        expect(out).toEqual(base);
      }),
    );
  });

  it('gives mirror-image frames for a mirror-symmetric face', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.05, max: 0.2, noNaN: true }),
        fc.double({ min: 0.03, max: 0.12, noNaN: true }),
        fc.double({ min: -0.03, max: 0.03, noNaN: true }),
        fc.double({ min: 0.2, max: 0.8, noNaN: true }),
        (gap, eye, tilt, y) => {
          const lm = face({
            lo: [0.5 - gap - eye, y + tilt],
            li: [0.5 - gap, y],
            ro: [0.5 + gap + eye, y + tilt],
            ri: [0.5 + gap, y],
          });
          const [l, r] = frames();
          lensFramesFromFace(lm, identityMat4(), createBlend(), W, H, [l, r]);
          expect(l.cx + r.cx).toBeCloseTo(W, 2);
          expect(l.cy).toBeCloseTo(r.cy, 2);
          expect(l.width).toBeCloseTo(r.width, 2);
          expect(l.ax).toBeCloseTo(-r.ax, 5);
          expect(l.ay).toBeCloseTo(r.ay, 5);
          expect(l.ux).toBeCloseTo(-r.ux, 5);
          expect(l.uy).toBeCloseTo(r.uy, 5);
          for (const f of [l, r]) {
            expect(Math.hypot(f.ax, f.ay)).toBeCloseTo(1, 9);
            expect(f.ax * f.ux + f.ay * f.uy).toBeCloseTo(0, 9);
            expect(f.uy).toBeGreaterThan(0);
          }
        },
      ),
    );
  });
});

describe('yaw foreshortening', () => {
  it('reads yaw from the forward axis of the mirrored matrix', () => {
    expect(yawFromMatrix(yawMatrix(0.4))).toBeCloseTo(0.4, 6); // Float32 matrix
    expect(yawFromMatrix(identityMat4())).toBe(0);
  });

  it('narrows only the far lens (the side the nose turns toward), clamped', () => {
    fc.assert(
      fc.property(fc.double({ min: -Math.PI / 2, max: Math.PI / 2, noNaN: true }), (yaw) => {
        const out = frames();
        lensFramesFromFace(level(), yawMatrix(yaw), createBlend(), W, H, out);
        const far = yaw > 0 ? out[1] : out[0];
        const near = yaw > 0 ? out[0] : out[1];
        expect(near.foreshorten).toBe(1);
        expect(far.foreshorten).toBeCloseTo(Math.max(LENS_MIN_FORESHORTEN, Math.cos(yaw)), 6);
      }),
    );
    expect(lensForeshorten(0.5, 1)).toBeCloseTo(Math.cos(0.5), 12);
    expect(lensForeshorten(0.5, -1)).toBe(1);
    expect(lensForeshorten(-1.5, -1)).toBe(LENS_MIN_FORESHORTEN);
  });
});

describe('LensSmoother', () => {
  it('snaps first, then smooths frame-rate independently', () => {
    const a = level();
    const b = face({ lo: [0.3, 0.4], li: [0.4, 0.4], ro: [0.7, 0.4], ri: [0.6, 0.4] });
    const blend = createBlend();
    const s1 = new LensSmoother();
    const s2 = new LensSmoother();
    s1.update(a, identityMat4(), blend, W, H, 16);
    s2.update(a, identityMat4(), blend, W, H, 16);
    const fa = frames();
    const fb = frames();
    lensFramesFromFace(a, identityMat4(), blend, W, H, fa);
    lensFramesFromFace(b, identityMat4(), blend, W, H, fb);
    expect(s1.frames[0].cx).toBeCloseTo(fa[0].cx, 3);
    // One 84 ms step equals two 42 ms steps toward a fixed target.
    s1.update(b, identityMat4(), blend, W, H, 84);
    s2.update(b, identityMat4(), blend, W, H, 42);
    s2.update(b, identityMat4(), blend, W, H, 42);
    expect(s1.frames[0].cx).toBeCloseTo(s2.frames[0].cx, 3);
    expect(s1.frames[1].width).toBeCloseTo(s2.frames[1].width, 3);
    const k = 1 - Math.exp(-84 / LENS_SMOOTHING_MS);
    expect(s1.frames[0].cx).toBeCloseTo(fa[0].cx + k * (fb[0].cx - fa[0].cx), 3);
  });

  it('keeps the smoothed axis unit length and leaves frames untouched on bad input', () => {
    const s = new LensSmoother();
    s.update(level(), identityMat4(), createBlend(), W, H, 16);
    const tilted = face({ lo: [0.38, 0.45], li: [0.46, 0.4], ro: [0.62, 0.35], ri: [0.54, 0.4] });
    s.update(tilted, identityMat4(), createBlend(), W, H, 30);
    for (const f of s.frames) expect(Math.hypot(f.ax, f.ay)).toBeCloseTo(1, 9);
    const before = JSON.stringify(s.frames);
    const bad = level().fill(NaN);
    expect(s.update(bad, identityMat4(), createBlend(), W, H, 30)).toBe(false);
    expect(JSON.stringify(s.frames)).toBe(before);
  });
});
