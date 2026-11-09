import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  buildCollar,
  buildNeckProxy,
  COLLAR,
  COLLAR_PLACEMENT,
  collarHeight,
  CollarSmoother,
  collarSurface,
  collarTarget,
  createCollarPose,
  MAT_COAT,
  MAT_LINING,
} from './collarMesh.ts';
import { FACE_FOVY_RAD, HEAD_PROXY, type MeshData } from './fedoraMesh.ts';
import { createBodyState } from '../inference/poseMath.ts';

const collar = buildCollar();

/** Welds coincident vertices and counts directed edges (same check as the fedora tests). */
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

describe('buildCollar', () => {
  it('has consistent attribute arrays and valid indices', () => {
    const verts = collar.positions.length / 3;
    expect(collar.normals.length).toBe(collar.positions.length);
    expect(collar.materials.length).toBe(verts);
    expect(collar.indices.length % 3).toBe(0);
    expect(verts).toBeLessThan(65536);
    for (const i of collar.indices) expect(i).toBeLessThan(verts);
    for (const v of collar.positions) expect(Number.isFinite(v)).toBe(true);
    for (let v = 0; v < collar.normals.length; v += 3) {
      expect(Math.abs(Math.hypot(collar.normals[v], collar.normals[v + 1], collar.normals[v + 2]) - 1)).toBeLessThan(1e-4);
    }
    expect([...new Set(collar.materials)].sort()).toEqual([MAT_COAT, MAT_LINING]);
  });

  it('is a closed, consistently oriented solid with outward faces', () => {
    expect(edgeReport(collar)).toEqual({ unpaired: 0, nonManifold: 0, misoriented: 0 });
    // Roughly a 0.6 cm wall, ~13-25 cm tall, ~60 cm long: several hundred cm^3.
    const vol = signedVolume(collar);
    expect(vol).toBeGreaterThan(500);
    expect(vol).toBeLessThan(1100);
  });

  it('is tall at the back, shorter at the front points, symmetric, open at the front, and flares into wings', () => {
    expect(collarHeight(0)).toBeCloseTo(COLLAR.heightBack, 6);
    expect(collarHeight(1)).toBeCloseTo(COLLAR.heightFront, 6);
    let minX = Infinity, maxX = -Infinity, maxY = -Infinity, minY = Infinity, minZ = Infinity;
    const p = collar.positions;
    for (let i = 0; i < p.length; i += 3) {
      minX = Math.min(minX, p[i]);
      maxX = Math.max(maxX, p[i]);
      minY = Math.min(minY, p[i + 1]);
      maxY = Math.max(maxY, p[i + 1]);
      minZ = Math.min(minZ, p[i + 2]);
      // Front opening: nothing crosses the centre line in front of the neck.
      if (p[i + 2] > 0) expect(Math.abs(p[i])).toBeGreaterThan(2);
    }
    expect(Math.abs(maxX + minX)).toBeLessThan(1e-3);
    expect(minY).toBeGreaterThan(-0.7); // base on the shoulders (inner offset may dip a little)
    expect(maxY).toBeGreaterThan(23.5);
    expect(maxY).toBeLessThan(25.5);
    // Wings: the top edge flares far out beyond the base half-width.
    expect(maxX).toBeGreaterThan(COLLAR.radiusX + 6);
    expect(maxX).toBeLessThan(21);
    // Wraps the back of the neck.
    expect(minZ).toBeLessThan(-COLLAR.radiusZ);
  });

  it('at the fallback placement, rises behind the head to just under the back brim and stays behind the head proxy', () => {
    const [ox, oy, oz] = COLLAR_PLACEMENT.faceOffset;
    const face = (a: number, u: number): [number, number, number] => {
      const p = collarSurface(a, u);
      return [p[0] + ox, p[1] + oy, p[2] + oz];
    };
    // Canonical face space: chin y ~ -9, forehead top ~ +8, back brim edge ~ +13.
    const back = face(0, 1);
    expect(back[1]).toBeGreaterThan(10);
    expect(back[1]).toBeLessThan(12.5);
    const side = face(0.5, 1); // beside the ears, already flaring out
    expect(side[1]).toBeGreaterThan(3.5);
    expect(side[1]).toBeLessThan(8.5);
    expect(Math.abs(side[0])).toBeGreaterThan(HEAD_PROXY.radii[0] + 3);
    // Wing tips: out to ~1.0-1.3 face widths (~15 cm) from the face centre, at goggle / cheek height.
    const tip = face(1, 1);
    expect(tip[1]).toBeGreaterThan(-1);
    expect(tip[1]).toBeLessThan(4);
    expect(Math.abs(tip[0])).toBeGreaterThan(15);
    expect(Math.abs(tip[0])).toBeLessThan(20);
    // The tip is a sharp point: it reaches further out than the top edge just behind it.
    expect(Math.abs(tip[0])).toBeGreaterThan(Math.abs(face(0.9, 1)[0]) + 0.5);
    // Front points sit beside the jaw (base of the front edge), not in front of it.
    expect(Math.abs(face(1, 0)[0])).toBeGreaterThan(HEAD_PROXY.radii[0]);
    // The base starts at the shoulders, well below the chin.
    expect(face(0, 0)[1]).toBeLessThan(-12);
    // The outer wall never enters the depth-only head ellipsoid.
    const [cx, cy, cz] = HEAD_PROXY.center, [rx, ry, rz] = HEAD_PROXY.radii;
    for (let a = -1; a <= 1; a += 0.05) {
      for (let u = 0; u <= 1; u += 0.05) {
        const [x, y, z] = face(a, u);
        expect(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 + ((z - cz) / rz) ** 2).toBeGreaterThan(1);
      }
    }
  });

  it('never comes in front of the face: every vertex is behind the cheek plane (z <= 0) at the fallback placement', () => {
    const oz = COLLAR_PLACEMENT.faceOffset[2];
    const p = collar.positions;
    let maxZ = -Infinity;
    for (let i = 2; i < p.length; i += 3) maxZ = Math.max(maxZ, p[i] + oz);
    expect(maxZ).toBeLessThanOrEqual(0);
  });
});

describe('buildNeckProxy', () => {
  it('has valid indices and outward faces', () => {
    const n = buildNeckProxy();
    const verts = n.positions.length / 3;
    for (const i of n.indices) expect(i).toBeLessThan(verts);
    // Outward: each triangle's normal points away from the cylinder axis.
    const p = n.positions;
    for (let i = 0; i < n.indices.length; i += 3) {
      const [a, b, c] = [n.indices[i] * 3, n.indices[i + 1] * 3, n.indices[i + 2] * 3];
      const nx = (p[b + 1] - p[a + 1]) * (p[c + 2] - p[a + 2]) - (p[b + 2] - p[a + 2]) * (p[c + 1] - p[a + 1]);
      const nz = (p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[b + 1] - p[a + 1]) * (p[c] - p[a]);
      const mx = (p[a] + p[b] + p[c]) / 3, mz = (p[a + 2] + p[b + 2] + p[c + 2]) / 3 + 0.5;
      expect(nx * mx + nz * mz).toBeGreaterThan(0);
    }
  });
});

describe('collar placement', () => {
  const TAN = Math.tan(FACE_FOVY_RAD / 2);
  const ASPECT = 16 / 9;
  /** Face at (0, 0, -55), no rotation. */
  const face = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -55, 1]);
  const project = (p: ArrayLike<number>): [number, number] => {
    const d = -p[2];
    return [(p[0] / (d * TAN * ASPECT) + 1) / 2, (1 - p[1] / (d * TAN)) / 2];
  };

  it('falls back to the fixed face-space offset without a pose', () => {
    const out = createCollarPose();
    expect(collarTarget(face, null, ASPECT, TAN, out)).toBe(true);
    const [ox, oy, oz] = COLLAR_PLACEMENT.faceOffset;
    expect([...out.pos]).toEqual([ox, oy, -55 + oz]);
    expect(out.scale).toBeCloseTo(1, 6);
    expect(out.q[3]).toBeCloseTo(1, 6);
  });

  it('centres between visible shoulders, lifted to the neck base, at the fallback depth', () => {
    const body = createBodyState();
    body.valid = true;
    const fb = createCollarPose();
    collarTarget(face, null, ASPECT, TAN, fb);
    const [fx, fy] = project(fb.pos);
    // Shoulders level, 0.3 apart, centred on the fallback point and 0.05 below it.
    Object.assign(body.shoulderL, { x: fx - 0.15, y: fy + 0.05, z: 0, vis: 1 });
    Object.assign(body.shoulderR, { x: fx + 0.15, y: fy + 0.05, z: 0, vis: 1 });
    const out = createCollarPose();
    collarTarget(face, body, ASPECT, TAN, out);
    expect(out.pos[2]).toBeCloseTo(fb.pos[2], 6);
    expect(out.pos[0]).toBeCloseTo(fb.pos[0], 4);
    // Shoulder midpoint height + the lift.
    const midY = (1 - 2 * (fy + 0.05)) * -fb.pos[2] * TAN;
    expect(out.pos[1]).toBeCloseTo(midY + COLLAR_PLACEMENT.liftCm, 4);
    expect(out.q[3]).toBeCloseTo(1, 6); // level, no yaw
  });

  it('rolls with the shoulder tilt and yaws with the shoulder depth difference, within limits', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -0.08, max: 0.08, noNaN: true }),
        fc.double({ min: -0.3, max: 0.3, noNaN: true }),
        (dy, dz) => {
          const body = createBodyState();
          body.valid = true;
          Object.assign(body.shoulderL, { x: 0.4, y: 0.75 - dy, z: -dz / 2, vis: 1 });
          Object.assign(body.shoulderR, { x: 0.6, y: 0.75 + dy, z: dz / 2, vis: 1 });
          const out = createCollarPose();
          collarTarget(face, body, ASPECT, TAN, out);
          const [x, y, z, w] = out.q;
          expect(Math.hypot(x, y, z, w)).toBeCloseTo(1, 6);
          // Roll: the collar's +X axis (first column of R) follows the shoulder line on screen.
          const r1 = 2 * (x * y + w * z), r2 = 2 * (x * z - w * y);
          if (Math.abs(dy) > 0.01) expect(Math.sign(r1)).toBe(-Math.sign(dy)); // R lower on screen -> axis tilts down
          // Yaw: the farther shoulder (larger MediaPipe z) is pushed away from the camera (-z).
          if (Math.abs(dz) > 0.01) expect(Math.sign(r2)).toBe(-Math.sign(dz));
          const yaw = Math.asin(Math.max(-1, Math.min(1, -r2)));
          expect(Math.abs(yaw)).toBeLessThanOrEqual(COLLAR_PLACEMENT.maxYaw + 1e-6);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('ignores low-visibility or far-off shoulders', () => {
    const body = createBodyState();
    body.valid = true;
    Object.assign(body.shoulderL, { x: 0.4, y: 0.8, vis: 0.2 });
    Object.assign(body.shoulderR, { x: 0.6, y: 0.8, vis: 1 });
    const fb = createCollarPose();
    collarTarget(face, null, ASPECT, TAN, fb);
    const out = createCollarPose();
    collarTarget(face, body, ASPECT, TAN, out);
    expect([...out.pos]).toEqual([...fb.pos]);
    Object.assign(body.shoulderL, { x: 0.0, y: 0.1, vis: 1 });
    Object.assign(body.shoulderR, { x: 0.05, y: 0.1, vis: 1 });
    collarTarget(face, body, ASPECT, TAN, out);
    expect([...out.pos]).toEqual([...fb.pos]);
  });

  it('rejects a non-finite face matrix', () => {
    const bad = face.slice();
    bad[12] = NaN;
    expect(collarTarget(bad, null, ASPECT, TAN, createCollarPose())).toBe(false);
  });

  it('smooths over ~80 ms and snaps on the first sample', () => {
    const s = new CollarSmoother();
    const t = createCollarPose();
    t.pos.set([0, 0, -50]);
    s.update(t, 1000);
    expect([...s.pose.pos]).toEqual([0, 0, -50]);
    t.pos.set([10, 0, -50]);
    s.update(t, 1080);
    expect(s.pose.pos[0]).toBeGreaterThan(5);
    expect(s.pose.pos[0]).toBeLessThan(7);
    // A long gap snaps.
    t.pos.set([-10, 0, -50]);
    s.update(t, 3000);
    expect(s.pose.pos[0]).toBe(-10);
  });
});
