// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { applySimilarity, CANONICAL_ANCHORS, fitMaskAnchors, fitPoint, fitSimilarity, fitTarget, jawAngle, MASK_FIT, maskFitMatrix, rotateJaw, type SkullAnchors, type V3 } from './maskFit.ts';
import { mulMat4, normalMat3 } from './faceProjection.ts';

const header = JSON.parse(readFileSync(new URL('../../public/models/skull.json', import.meta.url), 'utf8')) as {
  anchors: SkullAnchors;
  bounds: { min: V3; max: V3 };
};
const A = header.anchors;

function rotFromAxisAngle(ax: V3, ang: number): number[] {
  const l = Math.hypot(...ax);
  const [x, y, z] = ax.map((v) => v / l);
  const c = Math.cos(ang), s = Math.sin(ang), C = 1 - c;
  return [c + x * x * C, x * y * C - z * s, x * z * C + y * s, y * x * C + z * s, c + y * y * C, y * z * C - x * s, z * x * C - y * s, z * y * C + x * s, c + z * z * C];
}

describe('fitSimilarity', () => {
  it('recovers an exact similarity (property)', () => {
    const v3 = fc.tuple(fc.double({ min: -10, max: 10, noNaN: true }), fc.double({ min: -10, max: 10, noNaN: true }), fc.double({ min: -10, max: 10, noNaN: true }));
    fc.assert(
      fc.property(v3, fc.double({ min: -3, max: 3, noNaN: true }), fc.double({ min: 0.2, max: 5, noNaN: true }), v3, (ax, ang, scale, t) => {
        fc.pre(Math.hypot(...ax) > 0.1);
        const f = { scale, rot: rotFromAxisAngle(ax, ang), t };
        const src = Object.values(CANONICAL_ANCHORS);
        const dst = src.map((p) => applySimilarity(f, p));
        const g = fitSimilarity(src, dst, [1, 2, 1, 0.5, 1]);
        expect(g.scale).toBeCloseTo(scale, 6);
        for (let i = 0; i < 9; i++) expect(g.rot[i]).toBeCloseTo(f.rot[i], 6);
        for (let k = 0; k < 3; k++) expect(g.t[k]).toBeCloseTo(t[k], 5);
      }),
      { numRuns: 200 },
    );
  });

  it('rejects degenerate input', () => {
    expect(() => fitSimilarity([[0, 0, 0], [0, 0, 0], [0, 0, 0]], [[0, 0, 0], [1, 0, 0], [0, 1, 0]], [1, 1, 1])).toThrow();
    expect(() => fitSimilarity([[0, 0, 0]], [[0, 0, 0]], [1])).toThrow();
  });
});

describe('skull fit on the real asset', () => {
  const f = fitMaskAnchors(A);
  const M = maskFitMatrix(A);
  const C = CANONICAL_ANCHORS;

  it('is a proper rotation (keeps CCW winding), nearly identity, with a plausible scale', () => {
    const r = f.rot;
    const det = r[0] * (r[4] * r[8] - r[5] * r[7]) - r[1] * (r[3] * r[8] - r[5] * r[6]) + r[2] * (r[3] * r[7] - r[4] * r[6]);
    expect(det).toBeCloseTo(1, 6);
    expect(f.scale).toBeGreaterThan(0.85);
    expect(f.scale).toBeLessThan(1.2);
    // The skull faces +Z with +Y up like the canonical face: the fit barely rotates.
    expect(r[0]).toBeGreaterThan(0.99);
    expect(r[4]).toBeGreaterThan(0.98);
    expect(r[8]).toBeGreaterThan(0.98);
  });

  it('puts every bone anchor near its soft-tissue target', () => {
    for (const key of ['eyeL', 'eyeR', 'noseTip', 'mouth', 'chin'] as const) {
      const p = applySimilarity(f, A[key]);
      const q = fitTarget(key);
      expect(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])).toBeLessThan(1);
    }
  });

  it('full matrix: orbits over the eyes, nasal aperture top between the eyes and the nose tip, bite near the mouth, jaw at the chin', () => {
    for (const key of ['eyeL', 'eyeR'] as const) {
      const [x, y] = fitPoint(M, A[key]);
      expect(Math.sign(x)).toBe(Math.sign(C[key][0]));
      expect(Math.abs(x - C[key][0])).toBeLessThan(0.6);
      expect(Math.abs(y - C[key][1])).toBeLessThan(0.6);
    }
    const nose = fitPoint(M, A.noseTip);
    expect(nose[1]).toBeLessThan(C.eyeL[1]);
    expect(nose[1]).toBeGreaterThan(C.noseTip[1]);
    expect(nose[2]).toBeLessThan(C.noseTip[2]); // behind the flesh nose tip
    expect(Math.abs(fitPoint(M, A.mouth)[1] - C.mouth[1])).toBeLessThan(1);
    expect(Math.abs(fitPoint(M, A.chin)[1] - C.chin[1])).toBeLessThan(0.8);
    // The cranium reaches well above the eyes (over the forehead and the top of the head).
    expect(fitPoint(M, [0, header.bounds.max[1], 0])[1] - C.eyeL[1]).toBeGreaterThan(10);
  });

  it('the matrix includes the inflation, and a mirrored face matrix S*M*S keeps det > 0', () => {
    const det3 = (m: ArrayLike<number>) => m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
    expect(Math.cbrt(det3(M))).toBeCloseTo(f.scale * (1 + MASK_FIT.inflate) * Math.cbrt(MASK_FIT.xScale), 5);
    const n = new Float32Array(9);
    expect(normalMat3(M, n)).toBe(true);
    // Mirrored face pose: S * (yaw rotation + translation) * S, S = diag(-1, 1, 1).
    const r = rotFromAxisAngle([0.2, 1, 0.1], 0.4);
    const pose = new Float32Array([r[0], r[3], r[6], 0, r[1], r[4], r[7], 0, r[2], r[5], r[8], 0, 3, -2, -50, 1]);
    const S = new Float32Array([-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const t = new Float32Array(16), mirrored = new Float32Array(16), model = new Float32Array(16);
    mulMat4(S, pose, t);
    mulMat4(t, S, mirrored);
    mulMat4(mirrored, M, model);
    expect(det3(model)).toBeGreaterThan(0);
  });
});

describe('jaw', () => {
  it('jawAngle: closed in the deadzone, linear above it, capped at the maximum', () => {
    expect(jawAngle(0)).toBe(0);
    expect(jawAngle(MASK_FIT.jawDeadzone)).toBe(0);
    expect(jawAngle(0.05)).toBe(0);
    expect(jawAngle(MASK_FIT.jawFull)).toBeCloseTo(MASK_FIT.jawMaxRad, 12);
    const mid = (MASK_FIT.jawDeadzone + MASK_FIT.jawFull) / 2;
    expect(jawAngle(mid)).toBeCloseTo(MASK_FIT.jawMaxRad / 2, 12);
    expect(jawAngle(1)).toBeCloseTo(MASK_FIT.jawMaxRad, 12);
    expect(jawAngle(2)).toBeCloseTo(MASK_FIT.jawMaxRad, 12);
    expect(jawAngle(-1)).toBe(0);
    expect(jawAngle(Number.NaN)).toBe(0);
  });

  it('opening moves the chin down and back about the hinge', () => {
    const c = rotateJaw(A.chin, A.jawHinge, jawAngle(1));
    expect(c[1]).toBeLessThan(A.chin[1]);
    expect(c[2]).toBeLessThan(A.chin[2]);
  });

  it('is a rotation about the hinge x axis: keeps x and the distance to the hinge (property)', () => {
    const d = fc.double({ min: -15, max: 15, noNaN: true });
    fc.assert(
      fc.property(d, d, d, fc.double({ min: 0, max: 1, noNaN: true }), (x, y, z, open) => {
        const p: V3 = [x, y, z];
        const q = rotateJaw(p, A.jawHinge, jawAngle(open));
        const h = A.jawHinge;
        expect(q[0]).toBe(x);
        expect(Math.hypot(q[1] - h[1], q[2] - h[2])).toBeCloseTo(Math.hypot(y - h[1], z - h[2]), 9);
      }),
      { numRuns: 200 },
    );
    rotateJaw(A.chin, A.jawHinge, 0).forEach((v, k) => expect(v).toBeCloseTo(A.chin[k], 12));
  });
});
