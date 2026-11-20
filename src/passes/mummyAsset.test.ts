import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMaskAsset, parseMummyBinding, type MaskAssetHeader } from './maskAsset.ts';

/*
 * The original procedural mummy head wrap (scripts/build-procedural-mummy.mjs):
 * public/models/mummy.json + mummy.bin, mask-asset layout plus the landmark binding.
 */
type V3 = [number, number, number];
const header = JSON.parse(readFileSync(new URL('../../public/models/mummy.json', import.meta.url), 'utf8')) as MaskAssetHeader & { bounds: { min: V3; max: V3 } };
const raw = readFileSync(new URL('../../public/models/mummy.bin', import.meta.url));
const bin = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;

describe('procedural mummy asset', () => {
  const asset = parseMaskAsset(header, bin);
  const b = parseMummyBinding(header, bin);
  const n = header.vertexCount;
  const wrap = header.parts.find((p) => p.name === 'wrap')!;
  const wrapVerts = new Set<number>();
  for (let k = wrap.firstIndex; k < wrap.firstIndex + wrap.indexCount; k++) wrapVerts.add(asset.indices[k]);
  const P = (v: number): V3 => [asset.positions[v * 3], asset.positions[v * 3 + 1], asset.positions[v * 3 + 2]];
  const wsum = (v: number): number => (b.weights[v * 4] + b.weights[v * 4 + 1] + b.weights[v * 4 + 2] + b.weights[v * 4 + 3]) / 65535;

  it('parses within the triangle / size budget, with the wrap and loose parts', () => {
    expect(asset.indices.length / 3).toBeLessThanOrEqual(45000);
    expect(raw.byteLength).toBeLessThanOrEqual(1.5 * 1024 * 1024);
    expect(header.parts.map((p) => p.name)).toEqual(['wrap', 'loose']);
    expect(b.rest.length).toBe(468 * 3);
  });

  it('covers the whole head: crown, back, both ears, under the chin', () => {
    const { min, max } = header.bounds;
    expect(max[1]).toBeGreaterThan(13.5);
    expect(min[2]).toBeLessThan(-13);
    expect(Math.min(-min[0], max[0])).toBeGreaterThan(8);
    expect(min[1]).toBeLessThan(-14);
  });

  it('has an anatomical neck: ~11-12 cm wide, narrower than the head, widening slightly toward the collar', () => {
    const widthAt = (y0: number): number => {
      let lo = Infinity, hi = -Infinity;
      for (const v of wrapVerts) {
        const [x, y] = P(v);
        if (Math.abs(y - y0) > 0.3) continue;
        lo = Math.min(lo, x);
        hi = Math.max(hi, x);
      }
      return hi - lo;
    };
    const upper = widthAt(-13), lower = widthAt(-18);
    expect(upper).toBeGreaterThan(10.5);
    expect(lower).toBeLessThan(12.5);
    expect(lower).toBeGreaterThanOrEqual(upper);
    expect(upper).toBeLessThan(widthAt(2) - 4);
  });

  it('keeps the loose end short, near the temple (nothing hangs onto the shirt)', () => {
    const loose = header.parts.find((p) => p.name === 'loose')!;
    for (let k = loose.firstIndex; k < loose.firstIndex + loose.indexCount; k++) expect(P(asset.indices[k])[1]).toBeGreaterThan(-4);
  });

  it('binds the face front fully to nearby landmarks and leaves the back of the head rigid', () => {
    let front = 0, back = 0;
    for (const v of wrapVerts) {
      const [x, y, z] = P(v), s = wsum(v);
      expect(s).toBeLessThanOrEqual(1.0001);
      if (z > 3 && Math.abs(x) < 4 && y > -8 && y < 6) {
        front++;
        expect(s).toBeGreaterThan(0.99);
        // the strongest landmark is close by
        const j = b.joints[v * 4];
        const d = Math.hypot(b.rest[j * 3] - x, b.rest[j * 3 + 1] - y, b.rest[j * 3 + 2] - z);
        expect(d).toBeLessThan(1.6);
      }
      if (z < -8) {
        back++;
        expect(s).toBe(0);
      }
    }
    expect(front).toBeGreaterThan(300);
    expect(back).toBeGreaterThan(300);
    for (let v = 0; v < n; v++) if (!wrapVerts.has(v)) expect(wsum(v)).toBe(0);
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
