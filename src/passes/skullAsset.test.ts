import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMaskAsset, type MaskAssetHeader } from './maskAsset.ts';

/*
 * The original procedural skull (scripts/build-procedural-skull.mjs) in the
 * mask-asset layout: public/models/skull.json + skull.bin.
 */
type V3 = [number, number, number];
type SkullHeader = MaskAssetHeader & {
  bounds: { min: V3; max: V3 };
  anchors: MaskAssetHeader['anchors'] & { mouth: V3; jawHinge: V3 };
  spine: { top: V3; bottom: V3; bounds: { min: V3; max: V3 } };
};

const header = JSON.parse(readFileSync(new URL('../../public/models/skull.json', import.meta.url), 'utf8')) as SkullHeader;
const raw = readFileSync(new URL('../../public/models/skull.bin', import.meta.url));
const bin = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;

describe('procedural skull asset', () => {
  const asset = parseMaskAsset(header, bin);
  const { min, max } = header.bounds;
  const a = header.anchors;

  it('parses and stays within the triangle / size budget', () => {
    expect(asset.indices.length / 3).toBeLessThanOrEqual(65000);
    expect(raw.byteLength).toBeLessThanOrEqual(1.5 * 1024 * 1024);
  });

  it('has adult skull bounds in cm, symmetric about x = 0', () => {
    const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
    expect(size[0]).toBeGreaterThan(12.5);
    expect(size[0]).toBeLessThan(15.5);
    expect(size[1]).toBeGreaterThan(18);
    expect(size[1]).toBeLessThan(23);
    expect(size[2]).toBeGreaterThan(17.5);
    expect(size[2]).toBeLessThan(21);
    expect(Math.abs(max[0] + min[0])).toBeLessThan(0.05);
  });

  it('has the five parts, contiguous and covering every index', () => {
    expect(header.parts.map((p) => p.name)).toEqual(['cranium', 'mandible', 'teethUpper', 'teethLower', 'spine']);
    let next = 0;
    for (const p of header.parts) {
      expect(p.firstIndex).toBe(next);
      next += p.indexCount;
    }
    expect(next).toBe(header.indexCount);
  });

  it('stores unit normals and cavity values that are not all open', () => {
    let dark = 0;
    for (let v = 0; v < header.vertexCount; v++) {
      const n = Math.hypot(asset.normals[v * 3], asset.normals[v * 3 + 1], asset.normals[v * 3 + 2]);
      expect(Math.abs(n - 1)).toBeLessThan(1e-3);
      if (asset.uvs[v * 2] < 0.5 * 65535) dark++;
    }
    expect(dark).toBeGreaterThan(0.02 * header.vertexCount);
    expect(dark).toBeLessThan(0.6 * header.vertexCount);
  });

  it('has plausible anatomical anchors facing +Z', () => {
    // eyes symmetric, eyeL on +x, ~6-7 cm apart
    expect(a.eyeL[0]).toBeGreaterThan(0);
    expect(a.eyeL[0] + a.eyeR[0]).toBeCloseTo(0, 3);
    expect(a.eyeL[1]).toBeCloseTo(a.eyeR[1], 3);
    expect(a.eyeL[0] - a.eyeR[0]).toBeGreaterThan(5.5);
    expect(a.eyeL[0] - a.eyeR[0]).toBeLessThan(7.5);
    // nose on the midline, below the eyes and in front of them
    expect(a.noseTip[0]).toBeCloseTo(0, 3);
    expect(a.noseTip[1]).toBeLessThan(a.eyeL[1]);
    expect(a.noseTip[2]).toBeGreaterThan(a.eyeL[2]);
    // mouth below the nose, chin the lowest front point
    expect(a.mouth[1]).toBeLessThan(a.noseTip[1]);
    expect(a.chin[1]).toBeLessThan(a.mouth[1]);
    expect(a.chin[1]).toBeCloseTo(min[1], 1);
    expect(a.chin[2]).toBeGreaterThan(0.5 * (min[2] + max[2]));
    // face toward +Z: the front features lie in front of the jaw hinge
    for (const p of [a.eyeL, a.noseTip, a.mouth, a.chin]) expect(p[2]).toBeGreaterThan(a.jawHinge[2] + 5);
    expect(a.jawHinge[1]).toBeLessThan(a.eyeL[1]);
    expect(a.jawHinge[1]).toBeGreaterThan(a.mouth[1]);
  });

  it('has a cervical spine under the cranial base: ~12-13 cm, centred, behind the face', () => {
    const { top, bottom, bounds } = header.spine;
    const len = top[1] - bottom[1];
    expect(len).toBeGreaterThan(11.5);
    expect(len).toBeLessThan(14);
    // starts just below the cranial base (above the chin), ends well below the skull
    expect(top[1]).toBeLessThan(a.jawHinge[1]);
    expect(top[1]).toBeGreaterThan(a.chin[1]);
    expect(bottom[1]).toBeLessThan(min[1] - 5);
    // centred on x = 0, behind the jaw hinge's front and well behind the face
    expect(Math.abs(bounds.max[0] + bounds.min[0])).toBeLessThan(0.1);
    expect(bounds.max[0] - bounds.min[0]).toBeGreaterThan(6);
    expect(bounds.max[0] - bounds.min[0]).toBeLessThan(9);
    expect(bounds.max[2]).toBeLessThan(a.chin[2] - 5);
    // the spine part's vertices lie inside its bounds
    const sp = header.parts.find((p) => p.name === 'spine')!;
    for (let i = sp.firstIndex; i < sp.firstIndex + sp.indexCount; i += 97) {
      const v = asset.indices[i];
      expect(asset.positions[v * 3 + 1]).toBeGreaterThanOrEqual(bounds.min[1] - 1e-3);
      expect(asset.positions[v * 3 + 1]).toBeLessThanOrEqual(bounds.max[1] + 1e-3);
    }
  });
});
