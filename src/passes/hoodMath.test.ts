import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { FACE_LANDMARK_COUNT, identityMat4 } from '../inference/poseMath.ts';
import {
  createHoodFrame,
  FACE_OVAL,
  FACE_OVAL_COUNT,
  faceOvalPx,
  HOOD,
  hoodFrameFromFace,
  polygonSdf,
  webLocal,
} from './hoodMath.ts';

const W = 1280;
const H = 720;

/**
 * Synthetic mirrored landmarks (x right, y down, normalized) in a px frame:
 * the face oval on an ellipse (10 on top, 152 at the bottom), bridge
 * 168 / 6 between the eyes, eye corners on a level line; rotated by `roll`
 * (CCW on screen, y up) about the face centre.
 */
function face(cx = 640, cy = 360, s = 200, roll = 0): Float32Array {
  const lm = new Float32Array(FACE_LANDMARK_COUNT * 3).fill(0.5);
  const c = Math.cos(roll), sn = Math.sin(roll);
  // (x, y) in px, y up, relative to the centre, in units of s.
  const set = (i: number, x: number, y: number) => {
    const rx = c * x - sn * y, ry = sn * x + c * y;
    lm[i * 3] = (cx + rx * s) / W;
    lm[i * 3 + 1] = 1 - (cy + ry * s) / H;
  };
  FACE_OVAL.forEach((idx, k) => {
    const a = Math.PI / 2 - (2 * Math.PI * k) / FACE_OVAL_COUNT; // clockwise from the top (mirrored view)
    set(idx, 0.38 * Math.cos(a), 0.5 * Math.sin(a));
  });
  set(168, 0, 0.12);
  set(6, 0, 0.08);
  set(263, -0.28, 0.1); // screen-left eye
  set(362, -0.1, 0.1);
  set(33, 0.28, 0.1); // screen-right eye
  set(133, 0.1, 0.1);
  return lm;
}

function matrixAt(z: number, yaw = 0): Float32Array {
  const m = identityMat4();
  m[0] = Math.cos(yaw);
  m[2] = -Math.sin(yaw);
  m[8] = Math.sin(yaw);
  m[10] = Math.cos(yaw);
  m[14] = z;
  return m;
}

describe('faceOvalPx / polygonSdf', () => {
  it('maps the oval to GL px (y up)', () => {
    const out = new Float32Array(FACE_OVAL_COUNT * 2);
    expect(faceOvalPx(face(), W, H, out)).toBe(true);
    expect(out[0]).toBeCloseTo(640, 2); // landmark 10 on top
    expect(out[1]).toBeCloseTo(460, 2);
    expect(out[18 * 2 + 1]).toBeCloseTo(260, 2); // 152 at the bottom
    const bad = face();
    bad[FACE_OVAL[3] * 3] = NaN;
    expect(faceOvalPx(bad, W, H, out)).toBe(false);
  });

  it('is negative inside, positive outside, for either winding', () => {
    const sq = [0, 0, 10, 0, 10, 10, 0, 10];
    const rev = [0, 10, 10, 10, 10, 0, 0, 0];
    fc.assert(
      fc.property(fc.double({ min: -5, max: 15, noNaN: true }), fc.double({ min: -5, max: 15, noNaN: true }), (x, y) => {
        const inside = x > 0 && x < 10 && y > 0 && y < 10;
        const dx = Math.max(-x, 0, x - 10), dy = Math.max(-y, 0, y - 10);
        const expected = inside ? -Math.min(x, 10 - x, y, 10 - y) : Math.hypot(dx, dy);
        expect(polygonSdf(sq, 4, x, y)).toBeCloseTo(expected, 6);
        expect(polygonSdf(rev, 4, x, y)).toBeCloseTo(expected, 6);
      }),
    );
  });
});

describe('hoodFrameFromFace', () => {
  it('measures the face and covers the expanded, raised hood with its box', () => {
    const f = createHoodFrame();
    expect(hoodFrameFromFace(face(), matrixAt(-50), W, H, f)).toBe(true);
    expect(f.faceH).toBeCloseTo(200, 3);
    expect(f.up[0]).toBeCloseTo(0, 6);
    expect(f.up[1]).toBeCloseTo(1, 6);
    const m = (HOOD.expand + HOOD.fill + HOOD.feather) * 200;
    expect(f.box[3]).toBeGreaterThanOrEqual(460 + HOOD.up * 200 + m);
    // The backfill's downward copy (toward the shoulders) is inside the box too.
    expect(f.box[1]).toBeLessThanOrEqual(260 - HOOD.fillDown * 200 - m);
    expect(f.box[0]).toBeLessThanOrEqual(640 - 76 - m);
    expect(f.box[2]).toBeGreaterThanOrEqual(640 + 76 + m);
  });

  it('projects the ellipsoid: radii shrink with depth, rotation from the matrix', () => {
    const near = createHoodFrame();
    const far = createHoodFrame();
    hoodFrameFromFace(face(), matrixAt(-40), W, H, near);
    hoodFrameFromFace(face(), matrixAt(-80), W, H, far);
    const dn = 40 + 3, df = 80 + 3; // centre z = -3 cm in face space
    expect(near.radii[0] / far.radii[0]).toBeCloseTo(df / dn, 4);
    expect(near.center[0]).toBeCloseTo(W / 2, 3);
    const y = createHoodFrame();
    hoodFrameFromFace(face(), matrixAt(-50, 0.4), W, H, y);
    expect(y.rot[0]).toBeCloseTo(Math.cos(0.4), 5);
    expect(y.rot[6]).toBeCloseTo(Math.sin(0.4), 5);
    expect(y.webXScale).toBeCloseTo(Math.cos(0.4), 5);
  });

  it('rejects degenerate input', () => {
    const f = createHoodFrame();
    expect(hoodFrameFromFace(face(640, 360, 0), matrixAt(-50), W, H, f)).toBe(false);
    expect(hoodFrameFromFace(face(), matrixAt(-50), 0, H, f)).toBe(false);
    expect(hoodFrameFromFace(face(), matrixAt(5), W, H, f)).toBe(false); // behind the camera
  });

  it('web frame: origin between the eyes, unit = eye distance, turns with the roll', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -0.6, max: 0.6, noNaN: true }),
        fc.double({ min: 120, max: 320, noNaN: true }),
        (roll, s) => {
          const lm = face(640, 360, s, roll);
          const f = createHoodFrame();
          expect(hoodFrameFromFace(lm, matrixAt(-50), W, H, f)).toBe(true);
          expect(f.webUnit).toBeCloseTo(0.38 * s, 3);
          expect(Math.atan2(f.webAxis[1], f.webAxis[0])).toBeCloseTo(roll, 5);
          expect(Math.atan2(f.up[1], f.up[0])).toBeCloseTo(roll + Math.PI / 2, 5);
          // Landmarks keep their web-local coordinates under roll and scale.
          const at = (i: number) => webLocal(f, lm[i * 3] * W, (1 - lm[i * 3 + 1]) * H);
          const [rx, ry] = at(33);
          expect(rx).toBeCloseTo(0.28 / 0.38, 4); // outer corner of the screen-right eye
          expect(ry).toBeCloseTo(0, 4);
          const [cx, cy] = at(152);
          expect(cx).toBeCloseTo(0, 4);
          expect(cy).toBeCloseTo(-0.6 / 0.38, 4);
        },
      ),
    );
  });
});
