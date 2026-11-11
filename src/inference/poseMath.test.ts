import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  composeMat4,
  decomposeMat4,
  FaceSmoother,
  FACE_LANDMARK_COUNT,
  mirrorLandmarks,
  mirrorMat4X,
  quatSlerp,
} from './poseMath';
import { expAlpha } from './faceMath';

const unitQuat = fc
  .tuple(
    fc.double({ min: -1, max: 1, noNaN: true }),
    fc.double({ min: -1, max: 1, noNaN: true }),
    fc.double({ min: -1, max: 1, noNaN: true }),
    fc.double({ min: -1, max: 1, noNaN: true }),
  )
  .filter((q) => Math.hypot(...q) > 0.1)
  .map((q) => {
    const l = Math.hypot(...q);
    return q.map((v) => v / l);
  });

const vec3 = fc.tuple(
  fc.double({ min: -50, max: 50, noNaN: true }),
  fc.double({ min: -50, max: 50, noNaN: true }),
  fc.double({ min: -80, max: -10, noNaN: true }),
);

/** Same rotation up to quaternion sign. */
function expectSameRotation(a: ArrayLike<number>, b: ArrayLike<number>): void {
  const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  expect(dot).toBeCloseTo(1, 5);
}

function det3(m: ArrayLike<number>): number {
  return (
    m[0] * (m[5] * m[10] - m[9] * m[6]) -
    m[4] * (m[1] * m[10] - m[9] * m[2]) +
    m[8] * (m[1] * m[6] - m[5] * m[2])
  );
}

describe('mirrorMat4X', () => {
  it('mirroring twice is the identity', () => {
    fc.assert(
      fc.property(fc.array(fc.double({ min: -100, max: 100, noNaN: true }), { minLength: 16, maxLength: 16 }), (arr) => {
        const m = new Float32Array(arr);
        const twice = mirrorMat4X(mirrorMat4X(m, new Float32Array(16)), new Float32Array(16));
        expect(Array.from(twice)).toEqual(Array.from(m));
      }),
    );
  });

  it('negates tx, keeps a proper rotation, and mirrors projected points in x', () => {
    fc.assert(
      fc.property(unitQuat, vec3, vec3, (q, t, v) => {
        const m = composeMat4(q, t, 1, new Float32Array(16));
        const mm = mirrorMat4X(m, new Float32Array(16));
        expect(mm[12]).toBeCloseTo(-t[0], 4);
        expect(mm[13]).toBeCloseTo(t[1], 4);
        expect(det3(mm)).toBeCloseTo(1, 4);
        // Mirrored position of model vertex v = mm * (S v).
        const [x, y, z] = v;
        const px = m[0] * x + m[4] * y + m[8] * z + m[12];
        const qx = mm[0] * -x + mm[4] * y + mm[8] * z + mm[12];
        const py = m[1] * x + m[5] * y + m[9] * z + m[13];
        const qy = mm[1] * -x + mm[5] * y + mm[9] * z + mm[13];
        expect(qx).toBeCloseTo(-px, 2);
        expect(qy).toBeCloseTo(py, 2);
      }),
    );
  });
});

describe('matrix decomposition', () => {
  it('round-trips compose -> decompose -> compose', () => {
    fc.assert(
      fc.property(unitQuat, vec3, fc.double({ min: 0.5, max: 2, noNaN: true }), (q, t, s) => {
        const m = composeMat4(q, t, s, new Float32Array(16));
        const q2 = new Float64Array(4);
        const t2 = new Float64Array(3);
        const s2 = decomposeMat4(m, q2, t2);
        expect(s2).toBeCloseTo(s, 4);
        expectSameRotation(q2, q);
        expect(t2[0]).toBeCloseTo(t[0], 4);
        const m2 = composeMat4(q2, t2, s2, new Float32Array(16));
        for (let i = 0; i < 16; i++) expect(m2[i]).toBeCloseTo(m[i], 3);
      }),
    );
  });
});

describe('quatSlerp', () => {
  it('returns the endpoints at t = 0 and t = 1', () => {
    fc.assert(
      fc.property(unitQuat, unitQuat, (a, b) => {
        expectSameRotation(quatSlerp(a, b, 0, new Float64Array(4)), a);
        expectSameRotation(quatSlerp(a, b, 1, new Float64Array(4)), b);
      }),
    );
  });

  it('halfway between identity and a 90 degree turn is a 45 degree turn', () => {
    const s = Math.SQRT1_2;
    const out = quatSlerp([0, 0, 0, 1], [0, 0, s, s], 0.5, new Float64Array(4));
    const h = Math.sin(Math.PI / 8);
    expectSameRotation(out, [0, 0, h, Math.cos(Math.PI / 8)]);
  });

  it('takes the shortest path across the sign flip', () => {
    const out = quatSlerp([0, 0, 0, 1], [0, 0, 0, -1], 0.5, new Float64Array(4));
    expectSameRotation(out, [0, 0, 0, 1]);
  });
});

describe('mirrorLandmarks', () => {
  it('writes 1 - x, y, z and rejects short input', () => {
    const src = Array.from({ length: FACE_LANDMARK_COUNT }, (_, i) => ({ x: i / 1000, y: 0.25, z: -0.1 }));
    const out = new Float32Array(FACE_LANDMARK_COUNT * 3);
    expect(mirrorLandmarks(src, out)).toBe(true);
    expect(out[3 * 100]).toBeCloseTo(0.9, 6);
    expect(out[3 * 100 + 1]).toBeCloseTo(0.25, 6);
    expect(out[3 * 100 + 2]).toBeCloseTo(-0.1, 6);
    expect(mirrorLandmarks(src.slice(0, 10), out)).toBe(false);
  });
});

describe('FaceSmoother', () => {
  const lms = (x: number) => Array.from({ length: FACE_LANDMARK_COUNT }, () => ({ x, y: 0.5, z: 0 }));

  it('snaps on the first sample, then smooths frame-rate independently', () => {
    const raw = composeMat4([0, 0, 0, 1], [10, 0, -50], 1, new Float32Array(16));
    const a = new FaceSmoother();
    a.setRawTarget(lms(0.3), raw, { jawOpen: 0 });
    expect(a.step(16)).toBe(true);
    expect(a.state.valid).toBe(true);
    expect(a.state.landmarks[0]).toBeCloseTo(0.7, 6);
    expect(a.state.matrix[12]).toBeCloseTo(-10, 5); // tx mirrored

    const b = new FaceSmoother();
    b.setRawTarget(lms(0.3), raw, { jawOpen: 0 });
    b.step(16);
    a.setRawTarget(lms(0.5), raw, { jawOpen: 1 });
    b.setRawTarget(lms(0.5), raw, { jawOpen: 1 });
    for (let i = 0; i < 4; i++) a.step(10);
    b.step(40);
    expect(a.state.landmarks[0]).toBeCloseTo(b.state.landmarks[0], 6);
    expect(a.state.blend.jawOpen).toBeCloseTo(b.state.blend.jawOpen, 6);
    expect(b.state.blend.jawOpen).toBeCloseTo(expAlpha(40, 40), 6);
  });

  it('rejects samples without landmarks or matrix', () => {
    const s = new FaceSmoother();
    expect(s.setRawTarget(null, new Float32Array(16), {})).toBe(false);
    expect(s.setRawTarget(lms(0.5), null, {})).toBe(false);
    expect(s.step(16)).toBe(false);
    expect(s.state.valid).toBe(false);
  });
});

