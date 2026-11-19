// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMaskAsset, type MaskAssetHeader } from './maskAsset.ts';

// The skull asset (scripts/build-skull-asset.mjs) uses the mask-asset format; only the part names differ.
const DIR = new URL('../../public/models/', import.meta.url);
const header = JSON.parse(readFileSync(new URL('skull.json', DIR), 'utf8')) as MaskAssetHeader & { bounds: { min: number[]; max: number[] } };
const raw = readFileSync(new URL('skull.bin', DIR));
const bin = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;

describe('skull asset', () => {
  it('parses with the mask-asset loader, unit normals, adult skull size in cm', () => {
    const a = parseMaskAsset(header, bin);
    expect(a.positions.length).toBe(header.vertexCount * 3);
    expect(header.indexCount / 3).toBeLessThanOrEqual(60000);
    for (let v = 0; v < header.vertexCount; v += 97) {
      expect(Math.hypot(a.normals[v * 3], a.normals[v * 3 + 1], a.normals[v * 3 + 2])).toBeCloseTo(1, 3);
    }
    const { min, max } = header.bounds;
    const [w, h, d] = [0, 1, 2].map((k) => max[k] - min[k]);
    expect(w).toBeGreaterThan(12); // width
    expect(w).toBeLessThan(16);
    expect(h).toBeGreaterThan(18); // vertex to menton
    expect(h).toBeLessThan(24);
    expect(d).toBeGreaterThan(17); // front to back
    expect(d).toBeLessThan(21);
  });

  it('faces +Z with y up: symmetric eyes above the nose, chin lowest, all in the front half', () => {
    const { eyeL, eyeR, noseTip, chin } = header.anchors;
    expect(eyeL[0]).toBeGreaterThan(2.5);
    expect(eyeL[0]).toBeCloseTo(-eyeR[0], 3);
    expect(eyeL[1]).toBeGreaterThan(noseTip[1]);
    expect(noseTip[1]).toBeGreaterThan(chin[1] + 5);
    for (const p of [eyeL, noseTip, chin]) expect(p[2]).toBeGreaterThan(5);
  });

  it('has cranium, mandible, upper and lower teeth covering every index once; outward CCW faces', () => {
    expect(header.parts.map((p) => p.name as string)).toEqual(['cranium', 'mandible', 'teethUpper', 'teethLower']);
    let next = 0;
    for (const p of header.parts) {
      expect(p.firstIndex).toBe(next);
      next += p.indexCount;
    }
    expect(next).toBe(header.indexCount);
    const a = parseMaskAsset(header, bin);
    const P = a.positions, I = a.indices;
    let vol = 0;
    for (let t = 0; t < I.length; t += 3) {
      const [p, q, r] = [I[t], I[t + 1], I[t + 2]].map((i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]);
      vol += p[0] * (q[1] * r[2] - q[2] * r[1]) - p[1] * (q[0] * r[2] - q[2] * r[0]) + p[2] * (q[0] * r[1] - q[1] * r[0]);
    }
    expect(vol / 6).toBeGreaterThan(100); // cm^3 of bone (positive: outward-facing CCW triangles)
  });
});
