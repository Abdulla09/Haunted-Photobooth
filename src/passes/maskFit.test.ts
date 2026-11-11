// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { applySimilarity, CANONICAL_ANCHORS, fitMaskAnchors, fitSimilarity, MASK_FIT, maskFitMatrix, type MaskAnchors, type V3 } from './maskFit.ts';
import { mulMat4 } from './fedoraMesh.ts';

const header = JSON.parse(readFileSync(new URL('../../public/models/noir_mask.json', import.meta.url), 'utf8')) as { anchors: MaskAnchors };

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
        const g = fitSimilarity(src, dst, [1, 2, 1, 0.5]);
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

describe('mask fit on the real asset', () => {
  const f = fitMaskAnchors(header.anchors);
  const M = maskFitMatrix(header.anchors);

  it('is a proper rotation (keeps CCW winding) with a plausible scale', () => {
    const r = f.rot;
    const det = r[0] * (r[4] * r[8] - r[5] * r[7]) - r[1] * (r[3] * r[8] - r[5] * r[6]) + r[2] * (r[3] * r[7] - r[4] * r[6]);
    expect(det).toBeCloseTo(1, 6);
    expect(f.scale).toBeGreaterThan(0.6);
    expect(f.scale).toBeLessThan(1.2);
    // The model already faces +Z with +Y up: the fit barely rotates.
    expect(r[0]).toBeGreaterThan(0.98);
    expect(r[4]).toBeGreaterThan(0.98);
    expect(r[8]).toBeGreaterThan(0.98);
  });

  it('puts the anchors near their canonical landmarks (eyes on the correct sides)', () => {
    const k = ['eyeL', 'eyeR', 'noseTip', 'chin'] as const;
    for (const key of k) {
      const p = applySimilarity(f, header.anchors[key]);
      const q = CANONICAL_ANCHORS[key];
      expect(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])).toBeLessThan(2.5);
      if (key === 'eyeL') expect(p[0]).toBeGreaterThan(0);
      if (key === 'eyeR') expect(p[0]).toBeLessThan(0);
    }
  });

  it('the matrix includes the inflation, and a mirrored face matrix S*M*S keeps det > 0', () => {
    const det3 = (m: ArrayLike<number>) => m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
    expect(Math.cbrt(det3(M))).toBeCloseTo(f.scale * (1 + MASK_FIT.inflate), 5);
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
