import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HEAD_ZONE } from './headZone.ts';
import { parseMaskAsset, parseMummyBinding, type MaskAssetHeader } from './maskAsset.ts';
import { buildStrips, MUMMY_HANG, MUMMY_NECK_BASE, topStrip } from './mummyMath.ts';
import { NECK_BASE } from './neckBase.ts';

/*
 * The original procedural mummy head wrap (scripts/build-procedural-mummy.mjs):
 * public/models/mummy.json + mummy.bin, mask-asset layout plus the landmark binding.
 */
type V3 = [number, number, number];
const header = JSON.parse(readFileSync(new URL('../../public/models/mummy.json', import.meta.url), 'utf8')) as MaskAssetHeader & {
  bounds: { min: V3; max: V3 };
  anchors: { eyeGlow: V3 };
  features: { eye: { centre: V3; radius: number }; mouth: { centre: V3; radii: V3 } };
};
const raw = readFileSync(new URL('../../public/models/mummy.bin', import.meta.url));
const bin = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;

describe('procedural mummy asset', () => {
  const asset = parseMaskAsset(header, bin);
  const b = parseMummyBinding(header, bin);
  const wrap = header.parts.find((p) => p.name === 'wrap')!;
  const wrapVerts = new Set<number>();
  for (let k = wrap.firstIndex; k < wrap.firstIndex + wrap.indexCount; k++) wrapVerts.add(asset.indices[k]);
  const P = (v: number): V3 => [asset.positions[v * 3], asset.positions[v * 3 + 1], asset.positions[v * 3 + 2]];
  const wsum = (v: number): number => (b.weights[v * 4] + b.weights[v * 4 + 1] + b.weights[v * 4 + 2] + b.weights[v * 4 + 3]) / 65535;

  it('parses within the triangle / size budget, with the wrap, loose flaps, eye and teeth parts', () => {
    expect(asset.indices.length / 3).toBeLessThanOrEqual(80000);
    expect(raw.byteLength).toBeLessThanOrEqual(3 * 1024 * 1024);
    expect(header.parts.map((p) => p.name)).toEqual(['wrap', 'loose', 'eye', 'teethUpper', 'teethLower']);
    expect(header.anchors.eyeGlow).toEqual(header.features.eye.centre);
    expect(b.rest.length).toBe(468 * 3);
  });

  it('covers the whole head: crown, back, both ears, under the chin', () => {
    const { min, max } = header.bounds;
    expect(max[1]).toBeGreaterThan(13.5);
    expect(min[2]).toBeLessThan(-13);
    expect(Math.min(-min[0], max[0])).toBeGreaterThan(8);
    expect(min[1]).toBeLessThan(-14);
  });

  /** Narrowest side (min of the -x and +x extents) of the wrap in a 0.6 cm slice at y0. */
  const halfWidth = (y0: number): number => {
    let lo = Infinity, hi = -Infinity;
    for (const v of wrapVerts) {
      const [x, y] = P(v);
      if (Math.abs(y - y0) > 0.3) continue;
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    }
    return Math.min(-lo, hi);
  };

  it('has a neck narrower than the head that flares into a base over the collar and the shoulder slopes', () => {
    expect(2 * halfWidth(-11)).toBeLessThan(2 * halfWidth(2) - 3);
    expect(halfWidth(-16.5)).toBeGreaterThan(halfWidth(-12) + 2);
    expect(halfWidth(-19.5)).toBeGreaterThan(12); // the shoulder yoke
    // the base runs down past the collar line (the shader clips it there)
    const collar = HEAD_ZONE.neckTop[1] - HEAD_ZONE.neckLength * HEAD_ZONE.neckLineCentre - NECK_BASE.overlapCm;
    expect(header.bounds.min[1]).toBeLessThan(collar - 2);
    expect(MUMMY_HANG[1]).toBeGreaterThan(collar); // fully upright above the collar
    expect(MUMMY_NECK_BASE[0]).toBeGreaterThan(MUMMY_HANG[0]);
  });

  it('is as wide as the hidden neck everywhere above the collar (no gap to the shoulders)', () => {
    const { neckTop: top, neckLength: L, neckRadiusTop: ra, neckRadiusBottom: rb } = HEAD_ZONE;
    for (let t = 0.4; t <= 0.96; t += 0.04) {
      const y = top[1] - L * t;
      expect(halfWidth(y)).toBeGreaterThan(ra + (rb - ra) * t - 0.6);
    }
  });

  it('keeps the base bandaged: the strips cover the flared base', () => {
    const s = buildStrips();
    let n = 0, hit = 0;
    for (const v of wrapVerts) {
      const p = P(v);
      if (p[1] > -12 || p[1] < -19) continue;
      n++;
      if (topStrip(s, p) >= 0) hit++;
    }
    expect(n).toBeGreaterThan(1000);
    expect(hit / n).toBeGreaterThan(0.9);
  });

  const partVerts = (name: string): number[] => {
    const part = header.parts.find((p) => p.name === name)!;
    const s = new Set<number>();
    for (let k = part.firstIndex; k < part.firstIndex + part.indexCount; k++) s.add(asset.indices[k]);
    return [...s];
  };

  it('has torn flaps lifting off the head outline, none hanging onto the shirt', () => {
    const loose = partVerts('loose');
    for (const v of loose) expect(P(v)[1]).toBeGreaterThan(-8);
    // some reach well outside the wrap's own outline (sides / crown)
    const wrapMaxX = Math.max(...[...wrapVerts].filter((v) => P(v)[1] > -8).map((v) => Math.abs(P(v)[0]))); // the head's outline (not the shoulder yoke)
    expect(loose.some((v) => Math.abs(P(v)[0]) > wrapMaxX - 0.5 && P(v)[1] > -8)).toBe(true);
    expect(loose.length).toBeGreaterThan(6 * 100);
  });

  it('seats a bulging eyeball in the wearer\'s left socket, rigidly bound to that eye', () => {
    const eye = partVerts('eye');
    const { centre: c, radius: r } = header.features.eye;
    expect(c[0]).toBeLessThan(0);
    let front = -Infinity;
    for (const v of eye) {
      const p = P(v);
      expect(Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2])).toBeCloseTo(r, 3);
      expect(wsum(v)).toBeCloseTo(1, 3);
      for (let k = 0; k < 4; k++) expect([263, 362, 386, 374]).toContain(b.joints[v * 4 + k]);
      front = Math.max(front, p[2]);
    }
    // it bulges out past the wrap surface around the socket
    let rim = -Infinity;
    for (const v of wrapVerts) {
      const p = P(v);
      const dxy = Math.hypot(p[0] - c[0], p[1] - c[1]);
      if (dxy > r && dxy < r + 0.8 && Math.abs(p[1] - c[1]) < 0.6 && p[0] < c[0]) rim = Math.max(rim, p[2]);
    }
    expect(front).toBeGreaterThan(rim + 0.3);
  });

  it('puts long uneven teeth in the open mouth: upper bound above the lip line, lower below (they follow the jaw)', () => {
    const { centre: mc, radii: mr } = header.features.mouth;
    for (const [name, above] of [['teethUpper', true], ['teethLower', false]] as const) {
      const verts = partVerts(name);
      expect(verts.length).toBeGreaterThan(5 * 80);
      for (const v of verts) {
        const p = P(v);
        expect(Math.abs(p[0] - mc[0])).toBeLessThan(mr[0]);
        expect(Math.abs(p[1] - mc[1])).toBeLessThan(mr[1] + 0.6);
        expect(wsum(v)).toBeCloseTo(1, 3);
        for (let k = 0; k < 4; k++) {
          if (b.weights[v * 4 + k] === 0) continue;
          expect(b.rest[b.joints[v * 4 + k] * 3 + 1] > -4.28).toBe(above);
        }
      }
      // uneven: tip heights spread over several mm
      const tips = verts.map((v) => P(v)[1]);
      expect(Math.max(...tips) - Math.min(...tips)).toBeGreaterThan(1);
    }
  });

  it('binds the face front fully to nearby landmarks and leaves the back of the head rigid', () => {
    let front = 0, back = 0;
    for (const v of wrapVerts) {
      const [x, y, z] = P(v), s = wsum(v);
      expect(s).toBeLessThanOrEqual(1.0001);
      // (the deep insides of the carved openings, low ambient openness, may sit a little farther from the landmarks)
      if (z > 3 && Math.abs(x) < 4 && y > -8 && y < 6 && asset.uvs[v * 2] / 65535 > 0.5) {
        front++;
        expect(s).toBeGreaterThan(0.99);
        // the strongest landmark is close by
        const j = b.joints[v * 4];
        const d = Math.hypot(b.rest[j * 3] - x, b.rest[j * 3 + 1] - y, b.rest[j * 3 + 2] - z);
        expect(d).toBeLessThan(2.3); // carved hollows sit a little behind the landmarks
      }
      if (z < -8) {
        back++;
        expect(s).toBe(0);
      }
    }
    expect(front).toBeGreaterThan(300);
    expect(back).toBeGreaterThan(300);
    // the flaps move rigidly with the head
    for (const v of partVerts('loose')) expect(wsum(v)).toBe(0);
  });

  it('splits the binding at the lip line so the mouth can open', () => {
    let checked = 0;
    for (const v of wrapVerts) {
      const [x, y, z] = P(v);
      if (Math.abs(x) > 2.5 || z < 3 || Math.abs(y + 4.28) > 1.2 || wsum(v) === 0) continue;
      const above = y > -4.28;
      expect(asset.uvs[v * 2 + 1] / 65535).toBeCloseTo(above ? 1 : 0, 3);
      for (let k = 0; k < 4; k++) {
        if (b.weights[v * 4 + k] === 0) continue;
        const j = b.joints[v * 4 + k], ly = b.rest[j * 3 + 1], lx = b.rest[j * 3];
        if (Math.abs(lx) <= 3.4 && ly > -7.5 && ly < -1.5) expect(ly > -4.28).toBe(above);
      }
      checked++;
    }
    expect(checked).toBeGreaterThan(20);
  });
});
