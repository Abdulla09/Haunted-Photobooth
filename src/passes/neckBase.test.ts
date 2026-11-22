import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { HEAD_ZONE, headZone, neckLineDistance, neckWeight, transformPoint, type Vec3 } from './headZone.ts';
import { baseCovers, collarShadow, hangPoint, hangWeight, NECK_BASE, neckLateral, neckStyleFor } from './neckBase.ts';

const DEG = Math.PI / 180;

/** Column-major face matrix: canonical p -> R (p - pivot) + pivot + t, R = yaw * pitch * roll; ~55 cm in front of the camera. */
function faceMatrix(yaw = 0, pitch = 0, roll = 0, t: Vec3 = [3, 4, -55], pivot: Vec3 = HEAD_ZONE.center): Float32Array {
  const mul = (a: number[], b: number[]): number[] =>
    [0, 1, 2].flatMap((r) => [0, 1, 2].map((k) => a[r * 3] * b[k] + a[r * 3 + 1] * b[3 + k] + a[r * 3 + 2] * b[6 + k]));
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
  const R = mul(mul([cy, 0, sy, 0, 1, 0, -sy, 0, cy], [1, 0, 0, 0, cp, -sp, 0, sp, cp]), [cr, -sr, 0, sr, cr, 0, 0, 0, 1]);
  const m = new Float32Array(16);
  for (let r = 0; r < 3; r++) {
    for (let k = 0; k < 3; k++) m[k * 4 + r] = R[r * 3 + k];
    m[12 + r] = pivot[r] + t[r] - (R[r * 3] * pivot[0] + R[r * 3 + 1] * pivot[1] + R[r * 3 + 2] * pivot[2]);
  }
  m[15] = 1;
  return m;
}

describe('neckStyleFor', () => {
  it('hides the whole neck with a contact shadow under the pumpkin and the mummy only', () => {
    for (const m of ['pumpkin', 'mummy'] as const) {
      expect(neckStyleFor(m).hard).toBe(1);
      expect(neckStyleFor(m).shadow).toBeGreaterThan(0);
    }
    for (const m of ['skull', 'plague', 'stalker'] as const) expect(neckStyleFor(m)).toEqual({ hard: 0, shadow: 0 });
  });
});

describe('neck base line', () => {
  const n = headZone(faceMatrix(0, 0, 0, [0, 0, -55]))!.neck!;
  const len = Math.hypot(n.b[0] - n.a[0], n.b[1] - n.a[1]);
  const pt = (u: number, t: number): [number, number] => [n.a[0] + u * n.rb, n.a[1] - len * t];

  it('is the head zone neckline inside the neck and slopes down over the shoulders beyond it', () => {
    for (const u of [0, 0.4, 0.9]) {
      for (const t of [0.5, 0.8]) expect(neckLineDistance(n, ...pt(u, t), undefined, NECK_BASE.shoulder)).toBeCloseTo(neckLineDistance(n, ...pt(u, t)), 12);
    }
    // the deepest covered point on each vertical line: lowest at the front, highest at the neck's side, lower again outward
    const lowest = (u: number): number => {
      let tl = 0;
      for (let t = 0; t <= 1.6; t += 0.002) if (baseCovers(n, ...pt(u, t))) tl = t;
      return tl;
    };
    const front = lowest(0), side = lowest(1), shoulder = lowest(1.6), far = lowest(2.2);
    expect(front).toBeGreaterThan(side);
    expect(shoulder).toBeGreaterThan(side);
    expect(far).toBeGreaterThan(shoulder);
    // overlapCm below the neckline at the front
    expect((front - HEAD_ZONE.neckLineCentre) * len).toBeCloseTo(NECK_BASE.overlapCm * n.cm, 2);
  });

  it('covers every pixel the figure hides in the neck, for any head pose (property)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -35, max: 35, noNaN: true }),
        fc.double({ min: -25, max: 25, noNaN: true }),
        fc.double({ min: -15, max: 15, noNaN: true }),
        fc.double({ min: -1.3, max: 1.3, noNaN: true }),
        fc.double({ min: -0.2, max: 1.3, noNaN: true }),
        (yaw, pitch, roll, u, t) => {
          const z = headZone(faceMatrix(yaw * DEG, pitch * DEG, roll * DEG))!.neck!;
          const L = Math.hypot(z.b[0] - z.a[0], z.b[1] - z.a[1]);
          const dx = (z.b[0] - z.a[0]) / L, dy = (z.b[1] - z.a[1]) / L;
          const x = z.a[0] + dx * t * L - dy * u * z.rb, y = z.a[1] + dy * t * L + dx * u * z.rb;
          if (neckWeight(z, x, y).w > 0) expect(baseCovers(z, x, y)).toBe(true);
        },
      ),
      { numRuns: 3000 },
    );
  });

  it('casts a contact shadow on the shirt just below the base edge only, fading down and sideways', () => {
    expect(collarShadow(n, ...pt(0, 0.9))).toBe(0); // under the base
    const just = HEAD_ZONE.neckLineCentre + (NECK_BASE.overlapCm + 0.3) * n.cm / len;
    expect(collarShadow(n, ...pt(0, just))).toBeGreaterThan(0.6);
    expect(collarShadow(n, ...pt(0, just + 1.5 * n.cm / len))).toBeLessThan(collarShadow(n, ...pt(0, just)));
    expect(collarShadow(n, ...pt(0, just + NECK_BASE.shadowCm * n.cm / len))).toBe(0);
    expect(collarShadow(n, ...pt(NECK_BASE.shadowWidth[1] + 0.05, 1.0))).toBe(0);
    expect(neckLateral(n, ...pt(0.7, 0.5))).toBeCloseTo(0.7, 9);
  });

  it('keeps the GLSL constants in sync (neck_base.glsl)', () => {
    const src = readFileSync(new URL('../shaders/neck_base.glsl', import.meta.url), 'utf8');
    const nums = (name: string): number[] => (new RegExp(`${name}\\s*=\\s*(?:vec\\d\\()?([\\d.,\\s]+)\\)?;`).exec(src)?.[1] ?? '').split(',').map(Number);
    expect(nums('NECK_LINE_SIDE')).toEqual([HEAD_ZONE.neckLineSide]);
    expect(nums('NECK_LINE_CENTRE')).toEqual([HEAD_ZONE.neckLineCentre]);
    expect(nums('BASE_OVERLAP_CM')).toEqual([NECK_BASE.overlapCm]);
    expect(nums('BASE_SHOULDER')).toEqual([NECK_BASE.shoulder]);
    expect(nums('BASE_SHADOW_CM')).toEqual([NECK_BASE.shadowCm]);
    expect(nums('BASE_SHADOW_W')).toEqual([...NECK_BASE.shadowWidth]);
  });
});

describe('hangPoint', () => {
  const top = HEAD_ZONE.neckTop;
  it('is rigid with the head at w = 0 and hangs straight down from the pivot at w = 1', () => {
    const p: Vec3 = [3, -18, -1];
    for (const [yaw, pitch, roll] of [[30, 0, 0], [-30, 20, 0], [0, -20, 12]]) {
      const m = faceMatrix(yaw * DEG, pitch * DEG, roll * DEG);
      expect(hangPoint(m, p, top, 0)).toEqual(transformPoint(m, p));
      const t = transformPoint(m, top);
      const q = hangPoint(m, p, top, 1);
      for (let i = 0; i < 3; i++) expect(q[i]).toBeCloseTo(t[i] + (p[i] - top[i]), 5);
      // the pivot itself never moves
      expect(hangPoint(m, top, top, 1).map((v, i) => v - t[i]).every((d) => Math.abs(d) < 1e-5)).toBe(true);
    }
  });

  it('blends the hang weight from 0 at the top of the range to 1 at its bottom', () => {
    const r = [-10, -15] as const;
    expect(hangWeight(-5, r)).toBe(0);
    expect(hangWeight(-10, r)).toBe(0);
    expect(hangWeight(-12.5, r)).toBeCloseTo(0.5, 9);
    expect(hangWeight(-15, r)).toBe(1);
    expect(hangWeight(-30, r)).toBe(1);
  });
});
