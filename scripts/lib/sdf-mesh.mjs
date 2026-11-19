// Shared procedural-mesh toolkit for the mask generators (scripts/build-procedural-*.mjs),
// authored from scratch for this project: SDF math and primitives, a surface-nets mesher,
// per-vertex ambient openness, SDF ray marching and the mask-asset binary packing
// (layout: src/passes/maskAsset.ts).

// ---------------------------------------------------------------- math
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const mix = (a, b, t) => a + (b - a) * t;
export const hyp2 = (a, b) => Math.sqrt(a * a + b * b);
export const hyp3 = (a, b, c) => Math.sqrt(a * a + b * b + c * c);
/** Polynomial smooth minimum (blend radius k). */
export function smin(a, b, k) {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
export const smax = (a, b, k) => -smin(-a, -b, k);
/** a minus b, smoothed. */
export const ssub = (a, b, k) => smax(a, -b, k);

// ---------------------------------------------------------------- primitives
/** Ellipsoid, distance approximation that is accurate near the surface. */
export function ellipsoid(x, y, z, cx, cy, cz, rx, ry, rz) {
  const px = x - cx, py = y - cy, pz = z - cz;
  const k0 = hyp3(px / rx, py / ry, pz / rz);
  const k1 = hyp3(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
  if (k1 < 1e-9) return -Math.min(rx, ry, rz);
  return (k0 * (k0 - 1)) / k1;
}
/** Segment a->b with radius linearly varying ra->rb. */
export function roundCone(x, y, z, a, b, ra, rb) {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2];
  const px = x - a[0], py = y - a[1], pz = z - a[2];
  const t = clamp((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz), 0, 1);
  return hyp3(px - bx * t, py - by * t, pz - bz * t) - mix(ra, rb, t);
}
/** Rounded box centred at the origin (half extents include the rounding). */
export function rbox(px, py, pz, hx, hy, hz, r) {
  const qx = Math.abs(px) - hx + r, qy = Math.abs(py) - hy + r, qz = Math.abs(pz) - hz + r;
  return hyp3(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
}
/** 2-D rounded rectangle. */
export function rrect(px, py, hx, hy, r) {
  const qx = Math.abs(px) - hx + r, qy = Math.abs(py) - hy + r;
  return hyp2(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
/** 2-D segment with varying radius. */
export function roundCone2(px, py, ax, ay, bx, by, ra, rb) {
  const dx = bx - ax, dy = by - ay;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0, 1);
  return hyp2(px - ax - dx * t, py - ay - dy * t) - mix(ra, rb, t);
}

/** Catmull-Rom densified polyline of control points [x, z, ...attrs]. */
export function densify(ctrl, per = 8) {
  const out = [];
  const n = ctrl.length;
  for (let i = 0; i < n - 1; i++) {
    const p0 = ctrl[Math.max(i - 1, 0)], p1 = ctrl[i], p2 = ctrl[i + 1], p3 = ctrl[Math.min(i + 2, n - 1)];
    for (let s = 0; s < per; s++) {
      const t = s / per, t2 = t * t, t3 = t2 * t;
      out.push(p1.map((_, c) => 0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3)));
    }
  }
  out.push(ctrl[n - 1].slice());
  return out;
}

// ---------------------------------------------------------------- surface nets
export function gradient(f, x, y, z, e = 0.01) {
  return [f(x + e, y, z) - f(x - e, y, z), f(x, y + e, z) - f(x, y - e, z), f(x, y, z + e) - f(x, y, z - e)];
}
export function surfaceNets(f, bmin, bmax, h) {
  const nx = Math.ceil((bmax[0] - bmin[0]) / h), ny = Math.ceil((bmax[1] - bmin[1]) / h), nz = Math.ceil((bmax[2] - bmin[2]) / h);
  const sx = nx + 1, sy = ny + 1, sz = nz + 1;
  const F = new Float32Array(sx * sy * sz);
  const id = (i, j, k) => i + sx * (j + sy * k);
  let boundaryInside = 0;
  for (let k = 0; k < sz; k++) for (let j = 0; j < sy; j++) for (let i = 0; i < sx; i++) {
    const v = f(bmin[0] + i * h, bmin[1] + j * h, bmin[2] + k * h);
    F[id(i, j, k)] = v;
    if (v < 0 && (i === 0 || j === 0 || k === 0 || i === nx || j === ny || k === nz)) boundaryInside++;
  }
  if (boundaryInside) throw new Error(`surface touches the grid boundary (${boundaryInside} samples)`);
  const cellId = (i, j, k) => i + nx * (j + ny * k);
  const cellVert = new Int32Array(nx * ny * nz).fill(-1);
  const pos = [];
  const EDGES = [];
  for (let c = 0; c < 8; c++) for (const b of [1, 2, 4]) if (!(c & b)) EDGES.push([c, c | b]);
  const cv = new Float32Array(8);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let mask = 0;
    for (let c = 0; c < 8; c++) {
      cv[c] = F[id(i + (c & 1), j + ((c >> 1) & 1), k + ((c >> 2) & 1))];
      if (cv[c] < 0) mask |= 1 << c;
    }
    if (mask === 0 || mask === 255) continue;
    let ax = 0, ay = 0, az = 0, n = 0;
    for (const [a, b] of EDGES) {
      if ((cv[a] < 0) === (cv[b] < 0)) continue;
      const t = cv[a] / (cv[a] - cv[b]);
      ax += (a & 1) + (((b & 1) - (a & 1)) * t);
      ay += ((a >> 1) & 1) + ((((b >> 1) & 1) - ((a >> 1) & 1)) * t);
      az += ((a >> 2) & 1) + ((((b >> 2) & 1) - ((a >> 2) & 1)) * t);
      n++;
    }
    const x0 = bmin[0] + i * h, y0 = bmin[1] + j * h, z0 = bmin[2] + k * h;
    let x = x0 + (ax / n) * h, y = y0 + (ay / n) * h, z = z0 + (az / n) * h;
    // project onto the surface (keeps edges and teeth crisp), stay near the cell
    for (let it = 0; it < 3; it++) {
      const d = f(x, y, z);
      const g = gradient(f, x, y, z, h * 0.1);
      const gg = g[0] * g[0] + g[1] * g[1] + g[2] * g[2];
      if (gg < 1e-12) break;
      const s = (d * (2 * h * 0.1)) / gg; // gradient was unnormalised by 2e
      x -= g[0] * s; y -= g[1] * s; z -= g[2] * s;
      x = clamp(x, x0 - 0.5 * h, x0 + 1.5 * h); y = clamp(y, y0 - 0.5 * h, y0 + 1.5 * h); z = clamp(z, z0 - 0.5 * h, z0 + 1.5 * h);
    }
    cellVert[cellId(i, j, k)] = pos.length / 3;
    pos.push(x, y, z);
  }
  const quads = [];
  const quad = (c0, c1, c2, c3) => {
    const v = [cellVert[c0], cellVert[c1], cellVert[c2], cellVert[c3]];
    if (v.some((q) => q < 0)) return;
    quads.push(v);
  };
  for (let k = 0; k < sz; k++) for (let j = 0; j < sy; j++) for (let i = 0; i < sx; i++) {
    const v0 = F[id(i, j, k)] < 0;
    if (i < nx && j > 0 && k > 0 && j < ny && k < nz && v0 !== (F[id(i + 1, j, k)] < 0))
      quad(cellId(i, j - 1, k - 1), cellId(i, j, k - 1), cellId(i, j, k), cellId(i, j - 1, k));
    if (j < ny && i > 0 && k > 0 && i < nx && k < nz && v0 !== (F[id(i, j + 1, k)] < 0))
      quad(cellId(i - 1, j, k - 1), cellId(i, j, k - 1), cellId(i, j, k), cellId(i - 1, j, k));
    if (k < nz && i > 0 && j > 0 && i < nx && j < ny && v0 !== (F[id(i, j, k + 1)] < 0))
      quad(cellId(i - 1, j - 1, k), cellId(i, j - 1, k), cellId(i, j, k), cellId(i - 1, j, k));
  }
  // normals from the SDF gradient
  const nv = pos.length / 3;
  const nor = new Float32Array(nv * 3);
  for (let v = 0; v < nv; v++) {
    const g = gradient(f, pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2], 0.015);
    const m = hyp3(g[0], g[1], g[2]) || 1;
    nor[v * 3] = g[0] / m; nor[v * 3 + 1] = g[1] / m; nor[v * 3 + 2] = g[2] / m;
  }
  // triangles: shorter diagonal, CCW seen from outside (checked against the normals)
  const tris = [];
  const P = (v) => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
  const d2 = (a, b) => { const p = P(a), q = P(b); return (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2; };
  const pushTri = (a, b, c) => {
    if (a === b || b === c || a === c) return;
    const p = P(a), q = P(b), r = P(c);
    const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2], wx = r[0] - p[0], wy = r[1] - p[1], wz = r[2] - p[2];
    const cx = uy * wz - uz * wy, cy = uz * wx - ux * wz, cz = ux * wy - uy * wx;
    if (cx * cx + cy * cy + cz * cz < 1e-14) return;
    const sn = (k) => nor[a * 3 + k] + nor[b * 3 + k] + nor[c * 3 + k];
    if (cx * sn(0) + cy * sn(1) + cz * sn(2) < 0) tris.push(a, c, b);
    else tris.push(a, b, c);
  };
  for (const [a, b, c, e] of quads) {
    if (d2(a, c) <= d2(b, e)) { pushTri(a, b, c); pushTri(a, c, e); }
    else { pushTri(a, b, e); pushTri(b, c, e); }
  }
  return { pos: new Float32Array(pos), nor, tris, grid: [nx, ny, nz] };
}

// ---------------------------------------------------------------- per-vertex cavity
const PROBES = [0.12, 0.3, 0.6, 1.0, 1.6, 2.4, 3.4];
/** Ambient openness 0..1 at a surface point: SDF probes of `scene` along the normal (1 = open, 0 = fully occluded). */
export function openness(scene, x, y, z, nx, ny, nz) {
  let occ = 0, wsum = 0;
  for (const hgt of PROBES) {
    const d = scene(x + nx * hgt, y + ny * hgt, z + nz * hgt);
    const w = 1 / Math.sqrt(hgt);
    occ += w * clamp((hgt - d) / hgt, 0, 1);
    wsum += w;
  }
  return clamp(1 - 1.25 * (occ / wsum), 0, 1);
}

/** Drops triangles buried inside another part (tooth roots in the bone, condyles in the fossa) and unused vertices. */
export function cullHidden(m, other) {
  const nv = m.pos.length / 3;
  const buried = new Uint8Array(nv);
  for (let v = 0; v < nv; v++) buried[v] = other(m.pos[v * 3], m.pos[v * 3 + 1], m.pos[v * 3 + 2]) < -0.04 ? 1 : 0;
  const keep = [];
  for (let t = 0; t < m.tris.length; t += 3) {
    const a = m.tris[t], b = m.tris[t + 1], c = m.tris[t + 2];
    if (!(buried[a] && buried[b] && buried[c])) keep.push(a, b, c);
  }
  const remap = new Int32Array(nv).fill(-1);
  const pos = [], nor = [];
  const tris = keep.map((v) => {
    if (remap[v] < 0) {
      remap[v] = pos.length / 3;
      pos.push(m.pos[v * 3], m.pos[v * 3 + 1], m.pos[v * 3 + 2]);
      nor.push(m.nor[v * 3], m.nor[v * 3 + 1], m.nor[v * 3 + 2]);
    }
    return remap[v];
  });
  return { pos: new Float32Array(pos), nor: new Float32Array(nor), tris, grid: m.grid };
}

// ---------------------------------------------------------------- ray casts
export function march(f, o, dir, maxT = 30) {
  let t = 0;
  for (let i = 0; i < 400 && t < maxT; i++) {
    const d = f(o[0] + dir[0] * t, o[1] + dir[1] * t, o[2] + dir[2] * t);
    if (d < 1e-4) return [o[0] + dir[0] * t, o[1] + dir[1] * t, o[2] + dir[2] * t];
    t += Math.max(d * 0.7, 2e-4);
  }
  return null;
}

// ---------------------------------------------------------------- packing
/** Mask-asset binary: Float32 positions, Float32 normals, Unorm16 UVs (0..1 clamped), Uint16 indices; returns the buffer and its layout. */
export function packMaskAsset(allPos, allNor, allUv, allIdx) {
  const posB = Buffer.from(new Float32Array(allPos).buffer);
  const norB = Buffer.from(new Float32Array(allNor).buffer);
  const uvB = Buffer.from(new Uint16Array(allUv.map((u) => Math.round(clamp(u, 0, 1) * 65535))).buffer);
  const idxB = Buffer.from(new Uint16Array(allIdx).buffer);
  let off = 0;
  const range = (b) => { const r = { byteOffset: off, byteLength: b.length }; off += b.length; return r; };
  const layout = { positions: range(posB), normals: range(norB), uvs: range(uvB), indices: range(idxB) };
  const bin = Buffer.concat([posB, norB, uvB, idxB]);
  return { bin, layout };
}
