import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import objText from '../assets/canonical_face_model.obj?raw';
import { FACE_OVAL } from './hoodMath.ts';
import {
  buildAdjacency,
  INNER_LIP_PAIRS,
  MASK_RIM_EXPAND,
  MASK_VERTEX_COUNT,
  MASK_WEB_CENTER,
  MaskGeometry,
  mirroredIndices,
  MOUTH_REGION,
  NOSE_WING_REGION,
  parseFaceObj,
} from './maskMesh.ts';

const W = 1280;
const H = 720;
const model = parseFaceObj(objText);

/**
 * Mirrored app landmarks (x mirrored, y down, z by width) of the canonical
 * face turned by yaw / pitch / roll (radians), scaled to s px per cm at (cx, cy) px.
 */
function landmarks(yaw = 0, pitch = 0, roll = 0, s = 12, cx = 640, cy = 360): Float32Array {
  const lm = new Float32Array(478 * 3);
  const P = model.positions;
  for (let v = 0; v < MASK_VERTEX_COUNT; v++) {
    let x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
    // yaw about y, pitch about x, roll about z (model space).
    [x, z] = [x * Math.cos(yaw) + z * Math.sin(yaw), -x * Math.sin(yaw) + z * Math.cos(yaw)];
    [y, z] = [y * Math.cos(pitch) - z * Math.sin(pitch), y * Math.sin(pitch) + z * Math.cos(pitch)];
    [x, y] = [x * Math.cos(roll) - y * Math.sin(roll), x * Math.sin(roll) + y * Math.cos(roll)];
    // Raw camera landmark: model +x = image right, +y = up, +z = toward the camera; then mirrored.
    const rawX = (cx + x * s) / W;
    lm[v * 3] = 1 - rawX;
    lm[v * 3 + 1] = (cy - y * s) / H;
    lm[v * 3 + 2] = (-z * s) / W;
  }
  return lm;
}

/** Sum of signed triangle areas in GL px (x right, y up), CCW positive. */
function glArea(P: Float32Array, idx: Uint16Array): number {
  let a = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const p = idx[i] * 3, q = idx[i + 1] * 3, r = idx[i + 2] * 3;
    const ax = P[q] - P[p], ay = -(P[q + 1] - P[p + 1]);
    const bx = P[r] - P[p], by = -(P[r + 1] - P[p + 1]);
    a += ax * by - ay * bx;
  }
  return a / 2;
}

describe('parseFaceObj', () => {
  it('reads the canonical model: 468 vertices with one UV each, 898 triangles', () => {
    expect(model.positions.length).toBe(468 * 3);
    expect(model.uvs.length).toBe(468 * 2);
    expect(model.triangles.length).toBe(898 * 3);
    for (const u of model.uvs) {
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThanOrEqual(1);
    }
    // Nose bridge UV is centred; the chin is below it, the forehead above.
    expect(model.uvs[MASK_WEB_CENTER * 2]).toBeCloseTo(0.5, 3);
    expect(model.uvs[152 * 2 + 1]).toBeLessThan(model.uvs[MASK_WEB_CENTER * 2 + 1]);
    expect(model.uvs[10 * 2 + 1]).toBeGreaterThan(model.uvs[MASK_WEB_CENTER * 2 + 1]);
  });

  it('rejects malformed input', () => {
    expect(() => parseFaceObj('v 0 0 0\nf 1/1 2/1 3/1')).toThrow();
    expect(() => parseFaceObj('f 1/1 2/2 3/3 4/4')).toThrow();
  });
});

describe('winding and normals', () => {
  it('the canonical model is CCW from the front; mirrored indices are CCW for the mirrored landmarks', () => {
    // Raw model xy: CCW positive.
    const P = model.positions;
    let raw = 0;
    const t = model.triangles;
    for (let i = 0; i < t.length; i += 3) {
      const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
      raw += (P[b] - P[a]) * (P[c + 1] - P[a + 1]) - (P[b + 1] - P[a + 1]) * (P[c] - P[a]);
    }
    expect(raw).toBeGreaterThan(0);
    const g = new MaskGeometry(model);
    expect(g.update(landmarks(), W, H)).toBe(true);
    expect(glArea(g.positions, g.indices)).toBeGreaterThan(0);
    // The unswapped order would be back-facing.
    expect(glArea(g.positions, model.triangles)).toBeLessThan(0);
    expect(mirroredIndices(mirroredIndices(model.triangles))).toEqual(model.triangles);
  });

  it('points front normals at the viewer and side normals outward (mirrored)', () => {
    const g = new MaskGeometry(model);
    g.update(landmarks(), W, H);
    const n = (v: number) => [g.normals[v * 3], g.normals[v * 3 + 1], g.normals[v * 3 + 2]];
    expect(n(4)[2]).toBeGreaterThan(0.8); // nose tip
    expect(n(MASK_WEB_CENTER)[2]).toBeGreaterThan(0.8);
    // 234 is the subject's right side: screen-right after mirroring.
    expect(g.positions[234 * 3]).toBeGreaterThan(g.positions[454 * 3]);
    expect(n(234)[0]).toBeGreaterThan(0.3);
    expect(n(454)[0]).toBeLessThan(-0.3);
    // Under the chin the surface faces down.
    expect(n(152)[1]).toBeLessThan(0);
  });

  it('gives unit normals that follow the head turn (property)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -0.7, max: 0.7, noNaN: true }),
        fc.double({ min: -0.4, max: 0.4, noNaN: true }),
        fc.double({ min: -0.6, max: 0.6, noNaN: true }),
        fc.double({ min: 6, max: 20, noNaN: true }),
        (yaw, pitch, roll, s) => {
          const g = new MaskGeometry(model);
          expect(g.update(landmarks(yaw, pitch, roll, s), W, H)).toBe(true);
          for (let v = 0; v < MASK_VERTEX_COUNT; v++) {
            const l = Math.hypot(g.normals[v * 3], g.normals[v * 3 + 1], g.normals[v * 3 + 2]);
            expect(l).toBeCloseTo(1, 5);
          }
          // Front faces stay CCW under any head pose.
          expect(glArea(g.positions, g.indices)).toBeGreaterThan(0);
          // Mirrored: model yaw > 0 turns the nose toward image right = screen-left (-x).
          const nx = g.normals[MASK_WEB_CENTER * 3];
          if (yaw > 0.15) expect(nx).toBeLessThan(0);
          if (yaw < -0.15) expect(nx).toBeGreaterThan(0);
          expect(g.normals[MASK_WEB_CENTER * 3 + 2]).toBeGreaterThan(0.4);
        },
      ),
      { numRuns: 60 },
    );
  });
});

describe('feature smoothing and rim', () => {
  it('closes the mouth, relaxes only the feature regions and pushes the rim outward', () => {
    const lm = landmarks();
    // Open the mouth: move the lower inner lip down by 2 cm.
    for (const [, lo] of INNER_LIP_PAIRS) lm[lo * 3 + 1] += (2 * 12) / H;
    const g = new MaskGeometry(model);
    g.update(lm, W, H);
    const P = g.positions;
    for (const [a, b] of INNER_LIP_PAIRS) {
      // Relaxation moves both, but the pair stays together (no mouth gap).
      expect(Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1])).toBeLessThan(6);
    }
    const touched = new Set<number>([...MOUTH_REGION, ...NOSE_WING_REGION, ...FACE_OVAL, ...INNER_LIP_PAIRS.flat()]);
    for (let v = 0; v < MASK_VERTEX_COUNT; v++) {
      if (touched.has(v)) continue;
      expect(P[v * 3]).toBeCloseTo(lm[v * 3] * W, 3);
      expect(P[v * 3 + 1]).toBeCloseTo(lm[v * 3 + 1] * H, 3);
      expect(P[v * 3 + 2]).toBeCloseTo(lm[v * 3 + 2] * W, 3);
    }
    // Rim: every face-oval vertex moved outward by MASK_RIM_EXPAND face widths.
    const fw = Math.hypot((lm[234 * 3] - lm[454 * 3]) * W, (lm[234 * 3 + 1] - lm[454 * 3 + 1]) * H);
    for (const v of FACE_OVAL) {
      const d = Math.hypot(P[v * 3] - lm[v * 3] * W, P[v * 3 + 1] - lm[v * 3 + 1] * H);
      expect(d).toBeGreaterThan(MASK_RIM_EXPAND * fw * 0.8); // face width changes slightly with 234 / 454 moving
      expect(d).toBeLessThan(MASK_RIM_EXPAND * fw * 1.25);
    }
  });

  it('smooths the lips: less height variation across the mouth than the input', () => {
    const lm = landmarks();
    const g = new MaskGeometry(model);
    g.update(lm, W, H);
    // Depth roughness: mean |z - mean of neighbours| over the mouth region.
    const adj = buildAdjacency(model.triangles, MASK_VERTEX_COUNT);
    const rough = (z: (v: number) => number) => {
      let s = 0;
      for (const v of MOUTH_REGION) {
        let m = 0;
        for (let j = adj.start[v]; j < adj.start[v + 1]; j++) m += z(adj.list[j]);
        s += Math.abs(z(v) - m / (adj.start[v + 1] - adj.start[v]));
      }
      return s;
    };
    expect(rough((v) => g.positions[v * 3 + 2])).toBeLessThan(0.5 * rough((v) => lm[v * 3 + 2] * W));
  });

  it('rejects missing or non-finite landmarks', () => {
    const g = new MaskGeometry(model);
    expect(g.update(new Float32Array(10), W, H)).toBe(false);
    const lm = landmarks();
    lm[5] = NaN;
    expect(g.update(lm, W, H)).toBe(false);
    expect(g.update(landmarks(), 0, H)).toBe(false);
  });
});
