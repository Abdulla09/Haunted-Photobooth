import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  brimEdgePoint,
  buildFedora,
  buildHeadProxy,
  FACE_FAR,
  FACE_FOVY_RAD,
  FACE_NEAR,
  hatPlacementMatrix,
  MAT_BAND,
  MAT_FELT,
  mulMat4,
  perspectiveMat4,
  projectToPx,
  type MeshData,
} from './fedoraMesh.ts';

const hat = buildFedora();

function bounds(pos: Float32Array): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], pos[i + k]);
      max[k] = Math.max(max[k], pos[i + k]);
    }
  }
  return { min, max };
}

/** Welds coincident vertices (the parts meet on equal positions) and counts directed edges. */
function edgeReport(m: MeshData): { unpaired: number; nonManifold: number; misoriented: number } {
  const ids = new Map<string, number>();
  const weld: number[] = [];
  for (let v = 0; v < m.positions.length / 3; v++) {
    const key = [0, 1, 2].map((k) => Math.round(m.positions[v * 3 + k] * 1e4)).join(',');
    let id = ids.get(key);
    if (id === undefined) ids.set(key, (id = ids.size));
    weld.push(id);
  }
  const directed = new Map<string, number>();
  for (let i = 0; i < m.indices.length; i += 3) {
    for (let e = 0; e < 3; e++) {
      const a = weld[m.indices[i + e]];
      const b = weld[m.indices[i + ((e + 1) % 3)]];
      directed.set(`${a}>${b}`, (directed.get(`${a}>${b}`) ?? 0) + 1);
    }
  }
  let unpaired = 0, nonManifold = 0, misoriented = 0;
  for (const [k, n] of directed) {
    const [a, b] = k.split('>');
    const back = directed.get(`${b}>${a}`) ?? 0;
    if (n > 1) misoriented++;
    if (back === 0) unpaired++;
    else if (n + back !== 2) nonManifold++;
  }
  return { unpaired, nonManifold, misoriented };
}

function signedVolume(m: MeshData): number {
  const p = m.positions;
  let v = 0;
  for (let i = 0; i < m.indices.length; i += 3) {
    const a = m.indices[i] * 3, b = m.indices[i + 1] * 3, c = m.indices[i + 2] * 3;
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1])
      - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c])
      + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return v / 6;
}

describe('buildFedora', () => {
  it('has 3k-6k triangles and consistent attribute arrays', () => {
    const tris = hat.indices.length / 3;
    const verts = hat.positions.length / 3;
    expect(tris).toBeGreaterThanOrEqual(3000);
    expect(tris).toBeLessThanOrEqual(6000);
    expect(hat.normals.length).toBe(hat.positions.length);
    expect(hat.materials.length).toBe(verts);
    expect(verts).toBeLessThan(65536);
  });

  it('only references existing vertices', () => {
    const verts = hat.positions.length / 3;
    for (const i of hat.indices) expect(i).toBeLessThan(verts);
  });

  it('has unit, finite normals and only felt / band materials', () => {
    for (let v = 0; v < hat.normals.length; v += 3) {
      const l = Math.hypot(hat.normals[v], hat.normals[v + 1], hat.normals[v + 2]);
      expect(Math.abs(l - 1)).toBeLessThan(1e-4);
    }
    const mats = new Set(hat.materials);
    expect([...mats].sort()).toEqual([MAT_FELT, MAT_BAND]);
  });

  it('is a closed, consistently oriented shell with outward faces (after welding coincident part seams)', () => {
    expect(edgeReport(hat)).toEqual({ unpaired: 0, nonManifold: 0, misoriented: 0 });
    // Roughly a 17.6 x 20.6 x 11 cm tapered, creased oval crown plus the brim: well over 1.5 litres.
    expect(signedVolume(hat)).toBeGreaterThan(1500);
  });

  it('has plausible bounds in hat space', () => {
    const { min, max } = bounds(hat.positions);
    const width = max[0] - min[0];
    // Brim total ~1.5x the head width plus the crown at about the head width (with hair).
    expect(width).toBeGreaterThanOrEqual(24);
    expect(width).toBeLessThanOrEqual(30);
    expect(max[2] - min[2]).toBeGreaterThan(24);
    expect(max[2] - min[2]).toBeLessThan(32);
    expect(Math.abs(max[0] + min[0])).toBeLessThan(1e-3); // symmetric about x = 0
    expect(max[1]).toBeGreaterThan(10); // crown top
    expect(max[1]).toBeLessThan(12);
    expect(min[1]).toBeLessThan(-1.2); // front brim snapped down
  });

  it('snaps the brim down at the front and turns it up at the back and sides', () => {
    expect(brimEdgePoint(0)[1]).toBeLessThan(-1.2);
    expect(brimEdgePoint(Math.PI)[1]).toBeGreaterThan(0.5);
    expect(brimEdgePoint(Math.PI / 2)[1]).toBeGreaterThan(0.5);
  });

  it('band vertices sit within the band height', () => {
    for (let v = 0; v < hat.materials.length; v++) {
      if (hat.materials[v] !== MAT_BAND) continue;
      const y = hat.positions[v * 3 + 1];
      expect(y).toBeGreaterThan(-0.1);
      expect(y).toBeLessThan(2.6); // ~2.5 cm band
    }
  });
});

describe('buildHeadProxy', () => {
  it('is closed and outward', () => {
    const p = buildHeadProxy();
    expect(edgeReport(p)).toEqual({ unpaired: 0, nonManifold: 0, misoriented: 0 });
    // (4/3) pi 7.5 * 9.5 * 10 = 2985 cm^3; the faceted mesh is a little smaller.
    expect(signedVolume(p)).toBeGreaterThan(2700);
    expect(signedVolume(p)).toBeLessThan(2990);
  });
});

describe('placement and projection', () => {
  const W = 1280, H = 720;
  const proj = perspectiveMat4(FACE_FOVY_RAD, W / H, FACE_NEAR, FACE_FAR, new Float32Array(16));
  const place = hatPlacementMatrix();

  /** Face 50 cm in front of the camera, rotated about Y (yaw) and X (pitch). */
  function faceMatrix(yaw: number, pitch: number): Float32Array {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    // R = Ry(yaw) * Rx(pitch), column-major, translation (0, 0, -50).
    return new Float32Array([cy, 0, -sy, 0, sy * sp, cp, cy * sp, 0, sy * cp, -sp, cy * cp, 0, 0, 0, -50, 1]);
  }

  function project(face: Float32Array, p: [number, number, number]): number[] {
    const mvp = mulMat4(proj, mulMat4(face, place, new Float32Array(16)), new Float32Array(16));
    const out = [0, 0];
    expect(projectToPx(mvp, p, W, H, out)).toBe(true);
    return out;
  }

  it('places the crown base above the forehead and the front brim below it, in the face space', () => {
    const p = [0, 0, 0, 0];
    const m = place;
    const apply = (v: [number, number, number]) => {
      for (let r = 0; r < 3; r++) p[r] = m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r];
      return [p[0], p[1], p[2]];
    };
    const front = apply(brimEdgePoint(0));
    const back = apply(brimEdgePoint(Math.PI));
    expect(front[1]).toBeGreaterThan(3.5); // on top of the goggle frames, not over the lenses
    expect(front[1]).toBeLessThan(6); // seated low: well below the forehead top (landmark 10, y = 8)
    expect(front[2]).toBeGreaterThan(6); // in front of the face
    expect(front[2]).toBeLessThan(11);
    expect(back[1]).toBeGreaterThan(10);
    expect(back[2]).toBeLessThan(-12);
  });

  it('projects the hat on screen and upright for moderate head poses', () => {
    fc.assert(
      fc.property(fc.double({ min: -0.6, max: 0.6, noNaN: true }), fc.double({ min: -0.4, max: 0.4, noNaN: true }), (yaw, pitch) => {
        const face = faceMatrix(yaw, pitch);
        const top = project(face, [0, 11, 0]);
        const base = project(face, [0, 0, 0]);
        for (const q of [top, base]) {
          expect(q[0]).toBeGreaterThan(0);
          expect(q[0]).toBeLessThan(W);
          expect(q[1]).toBeGreaterThan(0);
          expect(q[1]).toBeLessThan(H);
        }
        // GL pixels are y up: the crown top is above its base.
        expect(top[1]).toBeGreaterThan(base[1]);
      }),
      { numRuns: 200 },
    );
  });

  it('maps +X of the face model to screen right (mirrored face matrix)', () => {
    const face = faceMatrix(0, 0);
    expect(project(face, [10, 0, 0])[0]).toBeGreaterThan(project(face, [-10, 0, 0])[0]);
  });
});
