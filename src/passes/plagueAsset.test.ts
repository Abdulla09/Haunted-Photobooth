import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMaskAsset, type MaskAssetHeader } from './maskAsset.ts';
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
    expect(asset.indices.length / 3).toBeLessThanOrEqual(55000);
    expect(raw.byteLength).toBeLessThanOrEqual(1.5 * 1024 * 1024);
  });

  it('has the leather, brass and glass parts, contiguous and covering every index', () => {
    expect(header.parts.map((p) => p.name)).toEqual(['leather', 'brass', 'glass']);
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

  it('has ~4 cm lenses in brass rims at the eyes, in front of the leather face', () => {
    expect(header.lensRadius * 2).toBeGreaterThan(3.6);
    expect(header.lensRadius * 2).toBeLessThan(4.4);
    const glass = partBounds(2), brass = partBounds(1);
    expect(glass.hi[2]).toBeGreaterThan(a.eyeL[2]);
    expect(brass.lo[0]).toBeLessThan(glass.lo[0]); // the rims frame the lenses
    expect(brass.hi[0]).toBeGreaterThan(glass.hi[0]);
    expect(a.eyeL[0]).toBeGreaterThan(0);
    expect(a.eyeL[0] + a.eyeR[0]).toBeCloseTo(0, 3);
    expect(a.eyeL[1]).toBeCloseTo(a.eyeR[1], 3);
    expect(a.noseTip[1]).toBeLessThan(a.eyeL[1]);
    expect(a.mouth[1]).toBeLessThan(a.noseTip[1]);
    expect(a.chin[1]).toBeLessThan(a.mouth[1]);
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
