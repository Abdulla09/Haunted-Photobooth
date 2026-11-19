import { describe, expect, it } from 'vitest';
import { HEAD_ZONE, headZone, inHeadZone, projectCam, projectCanonical, projectEllipsoid, transformPoint, type Vec3 } from './headZone.ts';

const DEG = Math.PI / 180;

/**
 * Column-major face matrix: canonical point p -> R (p - pivot) + pivot + t,
 * R = yaw (about y) * pitch (about x); the face ~55 cm in front of the camera.
 */
function faceMatrix(yaw = 0, pitch = 0, t: Vec3 = [3, 4, -55], pivot: Vec3 = HEAD_ZONE.center): Float32Array {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  // Row-major R = Ry * Rx.
  const R = [cy, sy * sp, sy * cp, 0, cp, -sp, -sy, cy * sp, cy * cp];
  const m = new Float32Array(16);
  for (let r = 0; r < 3; r++) {
    for (let k = 0; k < 3; k++) m[k * 4 + r] = R[r * 3 + k];
    m[12 + r] = pivot[r] + t[r] - (R[r * 3] * pivot[0] + R[r * 3 + 1] * pivot[1] + R[r * 3 + 2] * pivot[2]);
  }
  m[15] = 1;
  return m;
}

const at = (m: Float32Array, p: Vec3): [number, number] => projectCanonical(m, p)!;

describe('projectEllipsoid', () => {
  it('projects a sphere to its exact tangent circle', () => {
    const r = 10, Z = 60, f = 1.5;
    const e = projectEllipsoid([1, 0, 0, 0, 1, 0, 0, 0, 1], [0, 0, -Z], [r, r, r], f)!;
    const rad = (f * r) / Math.sqrt(Z * Z - r * r);
    expect(e.center[0]).toBeCloseTo(0, 9);
    expect(e.center[1]).toBeCloseTo(0, 9);
    expect(1 / Math.sqrt(e.e[0])).toBeCloseTo(rad, 9);
    expect(1 / Math.sqrt(e.e[2])).toBeCloseTo(rad, 9);
    expect(e.e[1]).toBeCloseTo(0, 12);
  });

  it('is null when the camera is inside', () => {
    expect(projectEllipsoid([1, 0, 0, 0, 1, 0, 0, 0, 1], [0, 0, -5], [10, 10, 10])).toBeNull();
  });
});

describe('headZone', () => {
  for (const yawDeg of [0, 30, -30]) {
    it(`covers hair and the back of the head, keeps shoulders and hands (yaw ${yawDeg})`, () => {
      const m = faceMatrix(yawDeg * DEG);
      const z = headZone(m)!;
      expect(z.head).not.toBeNull();
      expect(z.neck).not.toBeNull();
      const inside = (p: Vec3): boolean => inHeadZone(z, ...at(m, p));
      expect(inside([0, 11, 0])).toBe(true); // hair above the forehead
      expect(inside([0, 3, -13])).toBe(true); // back of the head
      expect(inside([7.5, 2, -4])).toBe(true); // ear / side hair
      expect(inside([-7.5, 2, -4])).toBe(true);
      expect(inside([0, -13, -4])).toBe(true); // neck below the chin
      expect(inside([0, -13, 1])).toBe(true); // throat
      expect(inside([18, -24, -4])).toBe(false); // shoulders
      expect(inside([-18, -24, -4])).toBe(false);
      expect(inside([0, -30, -2])).toBe(false); // chest below the collar
      expect(inside([34, 2, 0])).toBe(false); // a hand two head widths out
      expect(inside([-34, 2, 0])).toBe(false);
    });
  }

  it('does not narrow or slide toward the face when the head turns', () => {
    for (const yaw of [30 * DEG, -30 * DEG]) {
      const m = faceMatrix(yaw);
      const z = headZone(m)!;
      // Camera-space head centre +- 9 cm sideways (the head's full breadth, wherever the face points).
      const c = transformPoint(m, HEAD_ZONE.center);
      for (const dx of [-9, 9]) {
        expect(inHeadZone(z, ...projectCam([c[0] + dx, c[1], c[2]])!)).toBe(true);
      }
    }
  });

  it("keeps the neck's bottom in place under yaw, the top follows the head", () => {
    const n0 = headZone(faceMatrix(0))!.neck!;
    for (const yaw of [30 * DEG, -30 * DEG]) {
      const n = headZone(faceMatrix(yaw))!.neck!;
      expect(n.b[0]).toBeCloseTo(n0.b[0], 6);
      expect(n.b[1]).toBeCloseTo(n0.b[1], 6);
      expect(n.rb).toBeCloseTo(n0.rb, 6);
    }
    // Under a 25 degree nod the top moves with the head but the bottom stays below it, vertically.
    const p = headZone(faceMatrix(0, 25 * DEG))!.neck!;
    expect(Math.abs(p.b[0] - p.a[0])).toBeLessThan(1e-6);
    expect(p.b[1]).toBeLessThan(p.a[1]);
  });

  it('is null for a non-finite matrix', () => {
    const m = faceMatrix();
    m[5] = Number.NaN;
    expect(headZone(m)).toBeNull();
  });
});
