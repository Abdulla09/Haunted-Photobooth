import { describe, expect, it } from 'vitest';
import { HEAD_ZONE, headZone, inHardZone, inSkinZone, neckWeight, projectCam, projectCanonical, projectEllipsoid, transformPoint, ZONE_F, type Vec3 } from './headZone.ts';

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
      const hard = (p: Vec3): boolean => inHardZone(z, ...at(m, p));
      const skin = (p: Vec3): boolean => inSkinZone(z, ...at(m, p));
      expect(hard([0, 11, 0])).toBe(true); // hair above the forehead
      expect(hard([0, 3, -13])).toBe(true); // back of the head
      for (const sx of [1, -1]) {
        expect(hard([sx * 7.5, 2, -4])).toBe(true); // side hair
        expect(hard([sx * 8, 0, -4])).toBe(true); // ear
        expect(hard([sx * 8.5, 1, -5])).toBe(true); // ear rim
        expect(skin([sx * 12.5, 0, -5])).toBe(true); // an ear sticking out: the skin-aware band
      }
      // Below the chin only skin is hidden (the shirt and collar stay).
      expect(hard([0, -13, -4])).toBe(false);
      expect(skin([0, -13, -4])).toBe(true); // neck below the chin
      expect(skin([0, -13, 1])).toBe(true); // throat
      expect(skin([18, -24, -4])).toBe(false); // shoulders
      expect(skin([-18, -24, -4])).toBe(false);
      expect(skin([0, -30, -2])).toBe(false); // chest below the collar
      expect(skin([34, 2, 0])).toBe(false); // a hand two head widths out
      expect(skin([-34, 2, 0])).toBe(false);
    });
  }

  it('does not narrow or slide toward the face when the head turns', () => {
    for (const yaw of [30 * DEG, -30 * DEG]) {
      const m = faceMatrix(yaw);
      const z = headZone(m)!;
      // Camera-space head centre +- 9 cm sideways (the head's full breadth, wherever the face points).
      const c = transformPoint(m, HEAD_ZONE.center);
      for (const dx of [-9, 9]) {
        expect(inHardZone(z, ...projectCam([c[0] + dx, c[1], c[2]])!)).toBe(true);
      }
    }
  });

  it('tapers the neck: narrow under the jaw, flaring toward the collar, fading out at the bottom and the sides', () => {
    const m = faceMatrix(0, 0, [0, 0, -55]);
    const n = headZone(m)!.neck!;
    expect(n.ra).toBeLessThan(n.rb);
    // Top radius (HEAD_ZONE.neckRadiusTop cm) at the top's depth.
    const top = transformPoint(m, HEAD_ZONE.neckTop);
    const cm = (ZONE_F * HEAD_ZONE.neckRadiusTop) / -top[2];
    expect(n.ra).toBeCloseTo(cm, 9);
    const ax = (t: number): [number, number] => [n.a[0] + (n.b[0] - n.a[0]) * t, n.a[1] + (n.b[1] - n.a[1]) * t];
    // Full on the axis down to the collar, fading toward the neckline's front dip, zero at and below it (no flat edge).
    expect(neckWeight(n, ...ax(0.3)).w).toBe(1);
    expect(neckWeight(n, ...ax(0.8)).w).toBe(1);
    const w = [0.9, 0.93, 0.95, HEAD_ZONE.neckLineCentre].map((t) => neckWeight(n, ...ax(t)).w);
    for (let i = 1; i < w.length; i++) expect(w[i]).toBeLessThan(w[i - 1]);
    expect(w[3]).toBeCloseTo(0, 12);
    expect(neckWeight(n, ...ax(1.1)).w).toBe(0);
    // Sideways: full well inside, fading within the feather, zero outside the radius.
    const [x, y] = ax(0.3);
    const r = n.ra + (n.rb - n.ra) * 0.3;
    expect(neckWeight(n, x + r - 2 * n.feather, y).w).toBe(1);
    const edge = neckWeight(n, x + r - 0.5 * n.feather, y).w;
    expect(edge).toBeGreaterThan(0);
    expect(edge).toBeLessThan(1);
    expect(neckWeight(n, x + r + 1e-6, y).w).toBe(0);
  });

  it('ends the neck in a rounded neckline, never a box: shoulder-side capsule edge kept below the arc', () => {
    const m = faceMatrix(0, 0, [0, 0, -55]);
    const n = headZone(m)!.neck!;
    const len = Math.hypot(n.b[0] - n.a[0], n.b[1] - n.a[1]);
    // Frontal: the axis is vertical, so points are (x offset, axis t).
    const pt = (dx: number, t: number): [number, number] => [n.a[0] + dx, n.a[1] - len * t];
    // Neck above the arc: hidden, centre and towards the sides.
    expect(neckWeight(n, ...pt(0, 0.6)).w).toBe(1);
    expect(neckWeight(n, ...pt(0.5 * n.rb, 0.6)).w).toBe(1);
    // Just inside the capsule's side edge (where the old box had a vertical cut) below the arc: kept.
    for (const s of [1, -1]) {
      for (const t of [0.75, 0.85, 0.95]) {
        const r = n.ra + (n.rb - n.ra) * t;
        expect(neckWeight(n, ...pt(s * (r - 0.25 * n.feather), t)).w).toBe(0);
      }
    }
    // The lower boundary is an arc: the deepest hidden point on each vertical line rises toward the sides.
    const lowest = (dx: number): number => {
      let tl = 0;
      for (let t = 0; t <= 1.1; t += 0.002) if (neckWeight(n, ...pt(dx, t)).w > 0.5) tl = t;
      return tl;
    };
    const cols = [0, 0.2, 0.4, 0.6, 0.8].map((f) => lowest(f * n.rb));
    for (let i = 1; i < cols.length; i++) expect(cols[i]).toBeLessThan(cols[i - 1]);
    // No straight vertical side: the half-width at the 0.5 level shrinks smoothly toward the bottom.
    const halfWidth = (t: number): number => {
      let hw = 0;
      for (let dx = 0; dx <= n.rb * 1.2; dx += n.rb / 400) if (neckWeight(n, ...pt(dx, t)).w > 0.5) hw = dx;
      return hw;
    };
    const widths = [0.55, 0.65, 0.75, 0.85].map(halfWidth);
    for (let i = 1; i < widths.length; i++) expect(widths[i]).toBeLessThan(widths[i - 1]);
  });

  it('feathers the neck boundary monotonically, ~1 cm wide (scaled with the distance)', () => {
    for (const z of [-40, -80]) {
      const n = headZone(faceMatrix(0, 0, [0, 0, z]))!.neck!;
      expect(n.feather).toBeCloseTo(HEAD_ZONE.neckFeather * n.cm, 12);
      const len = Math.hypot(n.b[0] - n.a[0], n.b[1] - n.a[1]);
      // Outward from the axis at mid-neck and down the axis from the collar: never increasing.
      for (const [dx, dt] of [[n.rb / 200, 0], [0, 1 / 400]]) {
        let prev = 1;
        for (let i = 0; i < 400; i++) {
          const t = 0.5 + dt * i;
          const w = neckWeight(n, n.a[0] + dx * i, n.a[1] - len * t).w;
          expect(w).toBeLessThanOrEqual(prev + 1e-12);
          prev = w;
        }
        expect(prev).toBe(0);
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
