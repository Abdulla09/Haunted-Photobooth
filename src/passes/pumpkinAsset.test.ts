import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMaskAsset, type MaskAssetHeader } from './maskAsset.ts';
import { CANONICAL_ANCHORS, fitMaskAnchors, fitPoint, jawAngle, maskFitMatrix, rotateJaw, type V3 as FitV3 } from './maskFit.ts';
import { HEAD_ZONE } from './headZone.ts';
import { NECK_BASE } from './neckBase.ts';
import { CANDLE_DIP_EVERY, candleFlicker, CANDLE_FLICKER, PUMPKIN_FIT, PUMPKIN_HANG } from './pumpkinMath.ts';

/*
 * The original procedural rotting jack-o'-lantern (scripts/build-procedural-pumpkin.mjs)
 * in the mask-asset layout: public/models/pumpkin.json + pumpkin.bin.
 */
type V3 = [number, number, number];
type PumpkinHeader = MaskAssetHeader & {
  bounds: { min: V3; max: V3 };
  wall: number;
  candle: V3;
  jaw: { back: number };
  drips: [number, number, number, number][];
  stump: { top: V3; bottom: V3; bounds: { min: V3; max: V3 } };
};

const header = JSON.parse(readFileSync(new URL('../../public/models/pumpkin.json', import.meta.url), 'utf8')) as PumpkinHeader;
const raw = readFileSync(new URL('../../public/models/pumpkin.bin', import.meta.url));
const bin = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;

describe('procedural pumpkin asset', () => {
  const asset = parseMaskAsset(header, bin);
  const { min, max } = header.bounds;
  const a = header.anchors;

  it('parses and stays within the triangle / size budget', () => {
    expect(asset.indices.length / 3).toBeLessThanOrEqual(115000);
    const stump = header.parts.find((p) => p.name === 'stump')!;
    expect(stump.indexCount / 3).toBeLessThanOrEqual(14000);
    expect(raw.byteLength).toBeLessThanOrEqual(2.3 * 1024 * 1024);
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

  it('has the shell, interior, jaw, stem, pulp, seeds and stump parts, contiguous and covering every index', () => {
    expect(header.parts.map((p) => p.name)).toEqual(['shell', 'interior', 'jaw', 'stem', 'pulp', 'seeds', 'stump']);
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

  it('has the stem above the body and the candle inside the hollow, low and behind the jaw', () => {
    const stem = header.parts[3];
    let lowest = Infinity;
    for (let i = stem.firstIndex; i < stem.firstIndex + stem.indexCount; i++) lowest = Math.min(lowest, asset.positions[asset.indices[i] * 3 + 1]);
    expect(lowest).toBeGreaterThan(a.eyeL[1] + 1.5);
    expect(header.candle[1]).toBeLessThan(a.noseTip[1]);
    expect(header.candle[1]).toBeGreaterThan(min[1] + header.wall);
    expect(header.candle[2]).toBeLessThan(header.jaw.back);
  });

  /** Indices of a part's vertices (deduplicated). */
  const vertsOf = (name: string): number[] => {
    const p = header.parts.find((q) => q.name === name);
    if (!p) throw new Error(name);
    const s = new Set<number>();
    for (let i = p.firstIndex; i < p.firstIndex + p.indexCount; i++) s.add(asset.indices[i]);
    return [...s];
  };
  const pos = (v: number): FitV3 => [asset.positions[v * 3], asset.positions[v * 3 + 1], asset.positions[v * 3 + 2]];

  it('splits off a lower jaw in front of the split plane, below the eyes, holding the lower lip', () => {
    const jaw = vertsOf('jaw');
    expect(jaw.length).toBeGreaterThan(1000);
    let front = -Infinity;
    for (const v of jaw) {
      const p = pos(v);
      expect(p[2]).toBeGreaterThan(header.jaw.back - 0.3);
      expect(p[1]).toBeLessThan(a.eyeL[1] - 1);
      front = Math.max(front, p[2]);
    }
    expect(front).toBeGreaterThan(a.mouth[2] - 1.5); // reaches the front of the face
    // the rigid shell keeps no skin in front of the mouth below the lip line
    for (const v of vertsOf('shell')) {
      const p = pos(v);
      if (Math.abs(p[0]) < 3 && p[2] > a.mouth[2] - 1) expect(p[1]).toBeGreaterThan(a.mouth[1] - 1);
    }
  });

  it('opens the jaw down and back about the hinge, ~2.2-4.5 cm at the lip when fully open', () => {
    const open = jawAngle(1, PUMPKIN_FIT);
    expect(open).toBeGreaterThan(0);
    const h = a.jawHinge;
    let lip: FitV3 = [0, 0, -Infinity];
    for (const v of vertsOf('jaw')) {
      const p = pos(v);
      if (Math.abs(p[0]) < 1 && p[2] > lip[2]) lip = p;
    }
    const q = rotateJaw(lip, h, open);
    expect(lip[1] - q[1]).toBeGreaterThan(2.2);
    expect(lip[1] - q[1]).toBeLessThan(4.5);
    expect(q[2]).toBeLessThan(lip[2]);
    expect(jawAngle(0, PUMPKIN_FIT)).toBe(0);
  });

  it('has pulp strands and seeds in the openings, weighted 0 (rigid) .. 1 (with the jaw)', () => {
    for (const name of ['pulp', 'seeds']) {
      let rigid = 0, jawed = 0;
      for (const v of vertsOf(name)) {
        const w = asset.uvs[v * 2 + 1] / 65535;
        if (w < 0.01) rigid++;
        if (w > 0.95) jawed++;
        const p = pos(v);
        expect(Math.abs(p[0])).toBeLessThan(9);
        expect(p[1]).toBeGreaterThan(min[1]);
        expect(p[1]).toBeLessThan(max[1]);
      }
      expect(rigid).toBeGreaterThan(0);
      expect(jawed).toBeGreaterThan(0);
    }
  });

  it('lists a few wet drips running down from the openings on the front', () => {
    expect(header.drips.length).toBeGreaterThanOrEqual(3);
    expect(header.drips.length).toBeLessThanOrEqual(8);
    for (const [x, top, len, w] of header.drips) {
      expect(Math.abs(x)).toBeLessThan(7);
      expect(top).toBeLessThan(a.eyeL[1] + 1);
      expect(top - len).toBeGreaterThan(min[1]);
      expect(len).toBeGreaterThan(0.5);
      expect(w).toBeGreaterThan(0.05);
      expect(w).toBeLessThan(0.5);
    }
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

describe('pumpkin stump (in place of the neck)', () => {
  const asset = parseMaskAsset(header, bin);
  const part = header.parts.find((p) => p.name === 'stump')!;
  const verts = new Set<number>();
  for (let i = part.firstIndex; i < part.firstIndex + part.indexCount; i++) verts.add(asset.indices[i]);
  const P = (v: number): V3 => [asset.positions[v * 3], asset.positions[v * 3 + 1], asset.positions[v * 3 + 2]];
  /** Narrowest side (min of the -x and +x extents) of the stump in a 0.6 cm slice at y0. */
  const halfWidth = (y0: number): number => {
    let lo = Infinity, hi = -Infinity;
    for (const v of verts) {
      const [x, y] = P(v);
      if (Math.abs(y - y0) > 0.3) continue;
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    }
    return Math.min(-lo, hi);
  };

  it('grows out of the underside of the body, centred, and runs down past the collar line', () => {
    const { min, max } = header.stump.bounds;
    expect(max[1]).toBeLessThan(header.bounds.min[1] + 4.5); // the top is buried in the body
    expect(Math.abs(min[0] + max[0])).toBeLessThan(2);
    const collar = HEAD_ZONE.neckTop[1] - HEAD_ZONE.neckLength * HEAD_ZONE.neckLineCentre - NECK_BASE.overlapCm;
    expect(min[1]).toBeLessThan(collar - 2);
    expect(PUMPKIN_HANG[0]).toBeLessThan(header.bounds.min[1] + 1); // rigid where it meets the body
    for (const v of verts) {
      const w = asset.uvs[v * 2 + 1] / 65535;
      expect(w).toBeGreaterThanOrEqual(0);
      expect(w).toBeLessThanOrEqual(1);
    }
  });

  it('is as wide as the hidden neck everywhere above the collar, flaring toward the shoulders', () => {
    const { neckTop: top, neckLength: L, neckRadiusTop: ra, neckRadiusBottom: rb } = HEAD_ZONE;
    for (let t = 0.35; t <= 0.96; t += 0.05) {
      const y = top[1] - L * t;
      expect(halfWidth(y)).toBeGreaterThan(ra + (rb - ra) * t - 0.6);
    }
    expect(halfWidth(-17.5)).toBeGreaterThan(halfWidth(-12.5) + 1.2);
  });
});

describe('candleFlicker', () => {
  it('is deterministic, stays in range and changes between twos frames', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const [b, s, ph] = candleFlicker(i);
      expect(candleFlicker(i)).toEqual([b, s, ph]);
      expect(b).toBeGreaterThanOrEqual(CANDLE_FLICKER[0]);
      expect(b).toBeLessThanOrEqual(CANDLE_FLICKER[1]);
      expect(Math.abs(s)).toBeLessThanOrEqual(1);
      expect(ph).toBeGreaterThanOrEqual(0);
      expect(ph).toBeLessThan(1);
      seen.add(Math.round(b * 100));
    }
    expect(seen.size).toBeGreaterThan(10);
    expect(candleFlicker(Number.NaN)).toEqual(candleFlicker(0));
  });

  it('mostly burns steady-dim with occasional deep dips (the flame gutters)', () => {
    const n = 700;
    let dips = 0;
    for (let i = 0; i < n; i++) if (candleFlicker(i)[0] < 0.69) dips++;
    expect(dips / n).toBeGreaterThan(0.5 / CANDLE_DIP_EVERY);
    expect(dips / n).toBeLessThan(2 / CANDLE_DIP_EVERY);
  });
});
