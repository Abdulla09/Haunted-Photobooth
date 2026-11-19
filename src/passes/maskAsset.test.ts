// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMaskAsset, SKULL_ASSET_URL, type MaskAssetHeader } from './maskAsset.ts';

// Format checks of parseMaskAsset on the real skull asset (anatomy and parts: skullAsset.test.ts).
const DIR = new URL('../../public/', import.meta.url);
const header = JSON.parse(readFileSync(new URL('.' + SKULL_ASSET_URL.header, DIR), 'utf8')) as MaskAssetHeader & { bounds: { min: number[]; max: number[] } };
const raw = readFileSync(new URL('.' + SKULL_ASSET_URL.bin, DIR));
const bin = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;

describe('skull asset format', () => {
  it('parses: counts and every vertex referenced', () => {
    const a = parseMaskAsset(header, bin);
    expect(a.positions.length).toBe(header.vertexCount * 3);
    expect(a.uvs.length).toBe(header.vertexCount * 2);
    expect(a.indices.length).toBe(header.indexCount);
    let maxIdx = 0;
    for (const i of a.indices) maxIdx = Math.max(maxIdx, i);
    expect(maxIdx).toBe(header.vertexCount - 1);
    expect(header.parts.every((p) => !p.textured)).toBe(true);
  });

  it('front faces are CCW: the signed volume of the closed skull is positive', () => {
    const a = parseMaskAsset(header, bin);
    const P = a.positions, I = a.indices;
    // Divergence theorem about the bounds centre: sum of (p0 . (p1 x p2)) / 6 > 0 for outward CCW faces.
    const c = [0, 1, 2].map((k) => (header.bounds.min[k] + header.bounds.max[k]) / 2);
    let vol = 0;
    for (let t = 0; t < I.length; t += 3) {
      const p = [I[t], I[t + 1], I[t + 2]].map((i) => [P[i * 3] - c[0], P[i * 3 + 1] - c[1], P[i * 3 + 2] - c[2]]);
      const [a0, b, d] = p;
      vol += a0[0] * (b[1] * d[2] - b[2] * d[1]) - a0[1] * (b[0] * d[2] - b[2] * d[0]) + a0[2] * (b[0] * d[1] - b[1] * d[0]);
    }
    expect(vol / 6).toBeGreaterThan(1000); // cm^3
  });

  it('rejects mismatched layouts and out-of-range indices', () => {
    expect(() => parseMaskAsset({ ...header, parts: [{ ...header.parts[0], indexCount: header.indexCount + 3 }] }, bin)).toThrow();
    expect(() => parseMaskAsset({ ...header, vertexCount: header.vertexCount + 1 }, bin)).toThrow();
    const bad = bin.slice(0);
    new Uint16Array(bad, header.layout.indices.byteOffset, 1)[0] = 65535;
    expect(() => parseMaskAsset(header, bad)).toThrow();
  });
});
