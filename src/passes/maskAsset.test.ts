// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMaskAsset, type MaskAssetHeader } from './maskAsset.ts';

const DIR = new URL('../../public/models/', import.meta.url);
const header = JSON.parse(readFileSync(new URL('spider_mask.json', DIR), 'utf8')) as MaskAssetHeader & { bounds: { min: number[]; max: number[] } };
const raw = readFileSync(new URL('spider_mask.bin', DIR));
const bin = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;

describe('spider mask asset', () => {
  it('parses: counts, valid index range, unit normals, cm-sized head', () => {
    const a = parseMaskAsset(header, bin);
    expect(a.positions.length).toBe(header.vertexCount * 3);
    expect(a.indices.length).toBe(header.indexCount);
    expect(header.indexCount % 3).toBe(0);
    let maxIdx = 0;
    for (const i of a.indices) maxIdx = Math.max(maxIdx, i);
    expect(maxIdx).toBe(header.vertexCount - 1);
    for (let v = 0; v < header.vertexCount; v += 97) {
      expect(Math.hypot(a.normals[v * 3], a.normals[v * 3 + 1], a.normals[v * 3 + 2])).toBeCloseTo(1, 3);
    }
    const { min, max } = header.bounds;
    expect(max[0] - min[0]).toBeGreaterThan(15); // head width, cm
    expect(max[0] - min[0]).toBeLessThan(30);
    // Eyes symmetric, above the nose tip, nose tip above the chin.
    const { eyeL, eyeR, noseTip, chin } = header.anchors;
    expect(eyeL[0]).toBeCloseTo(-eyeR[0], 1);
    expect(eyeL[1]).toBeGreaterThan(noseTip[1]);
    expect(noseTip[1]).toBeGreaterThan(chin[1]);
  });

  it('front faces are CCW: the signed volume of the closed-ish head is positive', () => {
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

  it('has the textured head, white glass and black frames covering every index once', () => {
    const parts = header.parts;
    expect(parts.map((p) => p.name)).toEqual(['head', 'glass', 'frames']);
    let next = 0;
    for (const p of parts) {
      expect(p.firstIndex).toBe(next);
      next += p.indexCount;
    }
    expect(next).toBe(header.indexCount);
    expect(parts[0].textured).toBe(true);
    expect(Math.min(...parts[1].color)).toBeGreaterThan(0.85);
    expect(Math.max(...parts[2].color)).toBeLessThan(0.1);
  });

  it('rejects mismatched layouts and out-of-range indices', () => {
    expect(() => parseMaskAsset({ ...header, parts: [{ ...header.parts[0], indexCount: header.indexCount + 3 }] }, bin)).toThrow();
    expect(() => parseMaskAsset({ ...header, vertexCount: header.vertexCount + 1 }, bin)).toThrow();
    const bad = bin.slice(0);
    new Uint16Array(bad, header.layout.indices.byteOffset, 1)[0] = 65535;
    expect(() => parseMaskAsset(header, bad)).toThrow();
  });
});
