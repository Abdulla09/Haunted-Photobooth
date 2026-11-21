import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMaskAsset, type MaskAssetHeader } from './maskAsset.ts';
import { CANONICAL_ANCHORS, fitMaskAnchors, fitPoint, maskFitMatrix, rotateJaw } from './maskFit.ts';
import { STALKER_FIT, STALKER_NECK_TUCK } from './stalkerMath.ts';

/*
 * The original procedural stalker head (scripts/build-procedural-stalker.mjs)
 * in the mask-asset layout: public/models/stalker.json + stalker.bin.
 */
type V3 = [number, number, number];
type StalkerHeader = MaskAssetHeader & { bounds: { min: V3; max: V3 } };

const header = JSON.parse(readFileSync(new URL('../../public/models/stalker.json', import.meta.url), 'utf8')) as StalkerHeader;
const raw = readFileSync(new URL('../../public/models/stalker.bin', import.meta.url));
const bin = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;

describe('procedural stalker asset', () => {
  const asset = parseMaskAsset(header, bin);
  const { min, max } = header.bounds;
  const partVerts = (i: number): Set<number> => {
    const p = header.parts[i];
    const s = new Set<number>();
    for (let k = p.firstIndex; k < p.firstIndex + p.indexCount; k++) s.add(asset.indices[k]);
    return s;
  };
  const pos = (v: number): V3 => [asset.positions[v * 3], asset.positions[v * 3 + 1], asset.positions[v * 3 + 2]];

  it('parses within the budget, with head, jaw and eye parts covering every index', () => {
    expect(raw.byteLength).toBeLessThanOrEqual(3 * 1024 * 1024);
    expect(header.parts.map((p) => p.name)).toEqual(['head', 'jaw', 'eye']);
    let next = 0;
    for (const p of header.parts) {
      expect(p.firstIndex).toBe(next);
      next += p.indexCount;
    }
    expect(next).toBe(header.indexCount);
  });

  it('is a symmetric head covering the face, with spikes above the crown, ears to the sides and a neck past the collar', () => {
    expect(Math.abs(max[0] + min[0])).toBeLessThan(0.6);
    expect(max[0]).toBeGreaterThan(10); // pointed ears
    expect(max[1]).toBeGreaterThan(17); // hair spikes
    expect(min[1]).toBeLessThan(STALKER_NECK_TUCK[3] + 1); // the neck reaches the tuck's end
    expect(min[2]).toBeLessThan(-12);
    expect(max[2]).toBeGreaterThan(CANONICAL_ANCHORS.noseTip[2]); // the wedge nose
  });

  it('has the eyes over the canonical eyes, in front of the face', () => {
    const eyes = header.eyes ?? [];
    expect(eyes).toHaveLength(2);
    for (const e of eyes) {
      const ref = e.centre[0] > 0 ? CANONICAL_ANCHORS.eyeL : CANONICAL_ANCHORS.eyeR;
      expect(Math.abs(e.centre[0] - ref[0])).toBeLessThan(0.4);
      expect(Math.abs(e.centre[1] - ref[1])).toBeLessThan(0.3);
      expect(e.centre[2]).toBeGreaterThan(ref[2]);
      expect(e.halfWidth).toBeGreaterThan(3 * e.halfHeight); // a narrow almond
    }
    expect(eyes[0].slant).toBeCloseTo(-eyes[1].slant, 6);
    const ev = partVerts(2);
    for (const v of ev) expect(Math.abs(pos(v)[1] - CANONICAL_ANCHORS.eyeL[1])).toBeLessThan(1.6);
  });

  it('splits the jaw below the grin; it opens chin-down about the hinge and carries the mouth-interior tag', () => {
    const g = header.grin!;
    expect(g.y0).toBeCloseTo(CANONICAL_ANCHORS.mouth[1], 0);
    const jv = partVerts(1);
    let chinLow = Infinity, mouthTag = 0;
    for (const v of jv) {
      const p = pos(v);
      chinLow = Math.min(chinLow, p[1]);
      expect(p[1]).toBeLessThan(g.corner + 0.5);
      if (asset.uvs[v * 2 + 1] / 65535 > 0.9) mouthTag++;
    }
    expect(chinLow).toBeLessThan(CANONICAL_ANCHORS.chin[1]);
    expect(mouthTag).toBeGreaterThan(20);
    const chin: V3 = [0, chinLow, 4];
    const open = rotateJaw(chin, header.anchors.jawHinge, STALKER_FIT.jawMaxRad);
    expect(open[1]).toBeLessThan(chin[1] - 1.5);
  });

  it('fits at unit scale (identity anchors) and covers the head', () => {
    const f = fitMaskAnchors(header.anchors, STALKER_FIT);
    expect(f.scale).toBeGreaterThan(0.99);
    expect(f.scale).toBeLessThan(1.01);
    const m = maskFitMatrix(header.anchors, STALKER_FIT);
    const e = fitPoint(m, header.anchors.eyeL);
    expect(Math.hypot(e[0] - CANONICAL_ANCHORS.eyeL[0], e[1] - CANONICAL_ANCHORS.eyeL[1])).toBeLessThan(0.2);
  });
});
