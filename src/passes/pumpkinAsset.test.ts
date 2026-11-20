import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMaskAsset, type MaskAssetHeader } from './maskAsset.ts';
import { CANONICAL_ANCHORS, fitMaskAnchors, fitPoint, maskFitMatrix } from './maskFit.ts';
import { candleFlicker, CANDLE_FLICKER, PUMPKIN_FIT } from './pumpkinMath.ts';

/*
 * The original procedural jack-o'-lantern (scripts/build-procedural-pumpkin.mjs)
 * in the mask-asset layout: public/models/pumpkin.json + pumpkin.bin.
 */
type V3 = [number, number, number];
type PumpkinHeader = MaskAssetHeader & { bounds: { min: V3; max: V3 }; wall: number; candle: V3 };

const header = JSON.parse(readFileSync(new URL('../../public/models/pumpkin.json', import.meta.url), 'utf8')) as PumpkinHeader;
const raw = readFileSync(new URL('../../public/models/pumpkin.bin', import.meta.url));
const bin = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;

describe('procedural pumpkin asset', () => {
  const asset = parseMaskAsset(header, bin);
  const { min, max } = header.bounds;
  const a = header.anchors;

  it('parses and stays within the triangle / size budget', () => {
    expect(asset.indices.length / 3).toBeLessThanOrEqual(60000);
    expect(raw.byteLength).toBeLessThanOrEqual(1.5 * 1024 * 1024);
  });

  it('is a head-sized pumpkin (~26 cm wide, ~21-22 cm body, stem on top) centred on x = 0', () => {
    const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
    expect(size[0]).toBeGreaterThan(24.5);
    expect(size[0]).toBeLessThan(27.5);
    expect(size[1]).toBeGreaterThan(22); // body + stem
    expect(size[1]).toBeLessThan(28);
    expect(size[2]).toBeGreaterThan(20);
    expect(size[2]).toBeLessThan(25);
    expect(Math.abs(max[0] + min[0])).toBeLessThan(1.5); // slightly asymmetric
    expect(header.wall).toBeGreaterThanOrEqual(2.2);
    expect(header.wall).toBeLessThanOrEqual(2.8);
  });

  it('has the shell, interior and stem parts, contiguous and covering every index', () => {
    expect(header.parts.map((p) => p.name)).toEqual(['shell', 'interior', 'stem']);
    let next = 0;
    for (const p of header.parts) {
      expect(p.firstIndex).toBe(next);
      next += p.indexCount;
    }
    expect(next).toBe(header.indexCount);
  });

  it('stores unit normals; the wall coordinate separates skin, cut faces and inner wall', () => {
    for (let v = 0; v < header.vertexCount; v++) {
      const n = Math.hypot(asset.normals[v * 3], asset.normals[v * 3 + 1], asset.normals[v * 3 + 2]);
      expect(Math.abs(n - 1)).toBeLessThan(1e-3);
    }
    const wallAt = (i: number): number => asset.uvs[asset.indices[i] * 2 + 1] / 65535;
    // interior: inner wall (1) and cut faces (0.5..1)
    const inner = header.parts[1];
    let cut = 0;
    for (let i = inner.firstIndex; i < inner.firstIndex + inner.indexCount; i++) {
      const w = wallAt(i);
      if (w > 0.45 && w < 0.99) cut++;
    }
    expect(cut).toBeGreaterThan(0.03 * inner.indexCount);
    expect(cut).toBeLessThan(0.6 * inner.indexCount);
    // shell: skin values (<= 0.5, rim glow), most of it far from the openings
    const shell = header.parts[0];
    let skin = 0, glow = 0;
    for (let i = shell.firstIndex; i < shell.firstIndex + shell.indexCount; i++) {
      const w = wallAt(i);
      if (w <= 0.5 + 1e-4) skin++;
      if (w > 0.05) glow++;
    }
    expect(skin).toBeGreaterThan(0.97 * shell.indexCount);
    expect(glow).toBeGreaterThan(0.02 * shell.indexCount);
    expect(glow).toBeLessThan(0.6 * shell.indexCount);
  });

  it('has the stem above the body and the candle inside the hollow, low', () => {
    const stem = header.parts[2];
    let lowest = Infinity;
    for (let i = stem.firstIndex; i < stem.firstIndex + stem.indexCount; i++) lowest = Math.min(lowest, asset.positions[asset.indices[i] * 3 + 1]);
    expect(lowest).toBeGreaterThan(a.eyeL[1] + 2);
    expect(header.candle[1]).toBeLessThan(a.mouth[1]);
    expect(header.candle[1]).toBeGreaterThan(min[1] + header.wall);
  });

  it('has the carved features facing +Z in face order', () => {
    expect(a.eyeL[0]).toBeGreaterThan(0);
    expect(a.eyeL[0] + a.eyeR[0]).toBeCloseTo(0, 3);
    expect(a.eyeL[1]).toBeCloseTo(a.eyeR[1], 3);
    expect(a.noseTip[1]).toBeLessThan(a.eyeL[1]);
    expect(a.mouth[1]).toBeLessThan(a.noseTip[1]);
    expect(a.chin[1]).toBeLessThan(a.mouth[1]);
    for (const p of [a.eyeL, a.eyeR, a.noseTip, a.mouth]) expect(p[2]).toBeGreaterThan(max[2] - 2.5);
  });

  it('fits with ~unit scale, the carved eyes over the canonical eyes and the body around the head', () => {
    const f = fitMaskAnchors(a, PUMPKIN_FIT);
    expect(f.scale).toBeGreaterThan(0.97);
    expect(f.scale).toBeLessThan(1.03);
    const m = maskFitMatrix(a, PUMPKIN_FIT);
    for (const k of ['eyeL', 'eyeR'] as const) {
      const p = fitPoint(m, a[k]), e = CANONICAL_ANCHORS[k];
      expect(Math.abs(p[0] - e[0])).toBeLessThan(0.7);
      expect(Math.abs(p[1] - e[1])).toBeLessThan(0.4);
      expect(p[2]).toBeGreaterThan(e[2]); // in front of the eye
    }
    // covers the face front to back and ear to ear (canonical face ~ +-7.5 cm wide, nose tip z 7.5)
    const lo = fitPoint(m, min), hi = fitPoint(m, max);
    expect(lo[0]).toBeLessThan(-11);
    expect(hi[0]).toBeGreaterThan(11);
    expect(lo[1]).toBeLessThan(CANONICAL_ANCHORS.chin[1]);
    expect(hi[2]).toBeGreaterThan(CANONICAL_ANCHORS.noseTip[2]);
  });
});

describe('candleFlicker', () => {
  it('is deterministic, stays in range and changes between twos frames', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const [b, s] = candleFlicker(i);
      expect(candleFlicker(i)).toEqual([b, s]);
      expect(b).toBeGreaterThanOrEqual(CANDLE_FLICKER[0]);
      expect(b).toBeLessThanOrEqual(CANDLE_FLICKER[1]);
      expect(Math.abs(s)).toBeLessThanOrEqual(1);
      seen.add(Math.round(b * 100));
    }
    expect(seen.size).toBeGreaterThan(10);
    expect(candleFlicker(Number.NaN)).toEqual(candleFlicker(0));
  });
});
