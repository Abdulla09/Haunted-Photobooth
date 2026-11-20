import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMaskAsset, parsePlagueSeams, type MaskAssetHeader } from './maskAsset.ts';
import { CANONICAL_ANCHORS, fitMaskAnchors, fitPoint, maskFitMatrix } from './maskFit.ts';
import { PLAGUE_FIT } from './plagueMath.ts';

/*
 * The original procedural plague doctor mask (scripts/build-procedural-plague.mjs)
 * in the mask-asset layout: public/models/plague.json + plague.bin.
 */
type V3 = [number, number, number];
type PlagueHeader = MaskAssetHeader & { bounds: { min: V3; max: V3 }; beakTip: V3; lensRadius: number };

const header = JSON.parse(readFileSync(new URL('../../public/models/plague.json', import.meta.url), 'utf8')) as PlagueHeader;
const raw = readFileSync(new URL('../../public/models/plague.bin', import.meta.url));
const bin = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;

describe('procedural plague doctor asset', () => {
  const asset = parseMaskAsset(header, bin);
  const { min, max } = header.bounds;
  const a = header.anchors;
  const partBounds = (i: number): { lo: V3; hi: V3 } => {
    const p = header.parts[i];
    const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
    for (let k = p.firstIndex; k < p.firstIndex + p.indexCount; k++) {
      const v = asset.indices[k];
      for (let c = 0; c < 3; c++) {
        lo[c] = Math.min(lo[c], asset.positions[v * 3 + c]);
        hi[c] = Math.max(hi[c], asset.positions[v * 3 + c]);
      }
    }
    return { lo, hi };
  };

  it('parses and stays within the triangle / size budget', () => {
    expect(asset.indices.length / 3).toBeLessThanOrEqual(60000);
    expect(raw.byteLength).toBeLessThanOrEqual(1.5 * 1024 * 1024);
  });

  it('has the leather, metal and glass parts, contiguous and covering every index', () => {
    expect(header.parts.map((p) => p.name)).toEqual(['leather', 'metal', 'glass']);
    let next = 0;
    for (const p of header.parts) {
      expect(p.firstIndex).toBe(next);
      next += p.indexCount;
    }
    expect(next).toBe(header.indexCount);
    for (let v = 0; v < header.vertexCount; v++) {
      const n = Math.hypot(asset.normals[v * 3], asset.normals[v * 3 + 1], asset.normals[v * 3 + 2]);
      expect(Math.abs(n - 1)).toBeLessThan(1e-3);
    }
  });

  it('is a head-covering hood with a long beak, symmetric about x = 0', () => {
    expect(Math.abs(max[0] + min[0])).toBeLessThan(0.05);
    expect(max[0] - min[0]).toBeGreaterThan(17); // over the ears
    expect(max[0] - min[0]).toBeLessThan(21);
    expect(max[1]).toBeGreaterThan(12.5); // over the crown
    expect(min[1]).toBeLessThan(CANONICAL_ANCHORS.chin[1] - 2); // under the jaw
    expect(min[2]).toBeLessThan(-11); // round the back of the head
    // beak: 18-22 cm in front of the face plate, tip below its root
    const beak = header.beakTip[2] - a.noseTip[2];
    expect(beak).toBeGreaterThan(16);
    expect(beak).toBeLessThan(20);
    expect(max[2] - 6).toBeGreaterThan(18);
    expect(max[2] - 6).toBeLessThan(22);
    expect(header.beakTip[1]).toBeLessThan(a.noseTip[1] - 4);
  });

  it('has ~4 cm lenses in dark metal rims at the eyes, in front of the leather face', () => {
    expect(header.lensRadius * 2).toBeGreaterThan(3.6);
    expect(header.lensRadius * 2).toBeLessThan(4.4);
    const glass = partBounds(2), metal = partBounds(1);
    expect(glass.hi[2]).toBeGreaterThan(a.eyeL[2]);
    expect(metal.lo[0]).toBeLessThan(glass.lo[0]); // the rims frame the lenses
    expect(metal.hi[0]).toBeGreaterThan(glass.hi[0]);
    expect(a.eyeL[0]).toBeGreaterThan(0);
    expect(a.eyeL[0] + a.eyeR[0]).toBeCloseTo(0, 3);
    expect(a.eyeL[1]).toBeCloseTo(a.eyeR[1], 3);
    expect(a.noseTip[1]).toBeLessThan(a.eyeL[1]);
    expect(a.mouth[1]).toBeLessThan(a.noseTip[1]);
    expect(a.chin[1]).toBeLessThan(a.mouth[1]);
  });

  it('carries a seam block: panel seams on the leather (beak top, forehead), none on the metal or glass', () => {
    const { data, range, ids } = parsePlagueSeams(header, bin);
    const [a0, aSpan, l0, lSpan] = range;
    const across = (v: number): number => a0 + (data[v * 3] / 65535) * aSpan;
    const along = (v: number): number => l0 + (data[v * 3 + 1] / 65535) * lSpan;
    const leather = header.parts[0];
    const lv = new Set<number>();
    for (let k = leather.firstIndex; k < leather.firstIndex + leather.indexCount; k++) lv.add(asset.indices[k]);
    let beakTop = 0, forehead = 0;
    for (const v of lv) {
      const x = asset.positions[v * 3], y = asset.positions[v * 3 + 1], z = asset.positions[v * 3 + 2];
      const id = (data[v * 3 + 2] / 65535) * ids;
      expect(Math.abs(id - Math.round(id))).toBeLessThan(1e-3); // integer seam ids
      if (Math.abs(across(v)) < 0.25 && Math.abs(x) < 0.3 && z > 10 && z < 18) {
        beakTop++;
        expect(along(v)).toBeGreaterThan(5); // along the beak, from its root
      }
      if (Math.abs(across(v)) < 0.25 && Math.abs(x) < 2 && y > 5.5 && y < 8 && z > 0) forehead++;
    }
    expect(beakTop).toBeGreaterThan(10);
    expect(forehead).toBeGreaterThan(5);
    for (const part of header.parts.slice(1))
      for (let k = part.firstIndex; k < part.firstIndex + part.indexCount; k++) expect(across(asset.indices[k])).toBeCloseTo(a0 + aSpan, 3);
  });

  it('has a symmetric row of 8-12 punched holes on the leather above the lenses', () => {
    const holes = header.holes ?? [];
    expect(holes.length).toBeGreaterThanOrEqual(8);
    expect(holes.length).toBeLessThanOrEqual(12);
    expect(header.holeRadius).toBeGreaterThan(0.1);
    expect(header.holeRadius).toBeLessThan(0.4);
    for (let i = 0; i < holes.length; i++) {
      const h = holes[i], m = holes[holes.length - 1 - i];
      expect(h[0] + m[0]).toBeCloseTo(0, 2);
      expect(h[1]).toBeGreaterThan(a.eyeL[1] + 3);
      let best = Infinity;
      for (let v = 0; v < header.vertexCount; v++)
        best = Math.min(best, Math.hypot(asset.positions[v * 3] - h[0], asset.positions[v * 3 + 1] - h[1], asset.positions[v * 3 + 2] - h[2]));
      expect(best).toBeLessThan(0.4); // on the surface
    }
  });

  it('fits at unit scale with the lenses in front of the eyes and the hood around the head', () => {
    const f = fitMaskAnchors(a, PLAGUE_FIT);
    expect(f.scale).toBeGreaterThan(0.98);
    expect(f.scale).toBeLessThan(1.02);
    const m = maskFitMatrix(a, PLAGUE_FIT);
    for (const k of ['eyeL', 'eyeR'] as const) {
      const p = fitPoint(m, a[k]), e = CANONICAL_ANCHORS[k];
      expect(Math.abs(p[0] - e[0])).toBeLessThan(0.8);
      expect(Math.abs(p[1] - e[1])).toBeLessThan(0.4);
      expect(p[2]).toBeGreaterThan(e[2] + 2);
    }
    // the chin and the nose tip are covered: the leather front is in front of them
    const chin = fitPoint(m, a.chin);
    expect(chin[2]).toBeGreaterThan(CANONICAL_ANCHORS.chin[2]);
    const lo = fitPoint(m, min), hi = fitPoint(m, max);
    expect(lo[0]).toBeLessThan(-8.5);
    expect(hi[0]).toBeGreaterThan(8.5);
    expect(lo[1]).toBeLessThan(CANONICAL_ANCHORS.chin[1]);
    expect(hi[2]).toBeGreaterThan(CANONICAL_ANCHORS.noseTip[2] + 15);
  });
});
