// One-off asset build: the realistic human skull ("Yorick" by Mariano Coretti,
// CC BY 3.0) into the compact mask-asset format (same layout as spider_mask.*).
//
//   blender -b assets-src/skull/yorick/Cycles.blend --python scripts/prepare-skull-blender.py -- assets-src/skull/export
//   node scripts/build-skull-asset.mjs
//
// Reads the Blender pre-step's export (assets-src/skull/export: skull.gltf/.bin,
// +Y up, face toward +Z, transforms applied, metre-ish model units) plus the
// baked skull_albedo.png and skull_ao.png (one shared UV atlas), and writes:
//   public/models/skull.json        header (counts, byte layout, parts, anchors, bounds)
//   public/models/skull.bin         Float32 positions (cm), Float32 normals, Unorm16 UVs, Uint16 indices
//   public/models/skull_color.png   albedo x ambient occlusion, box-downscaled to 1024^2 (sRGB, indexed)
// (public/models/skull.LICENSE.txt, the CC BY 3.0 attribution, is maintained by hand.)
// Parts (in this order): cranium, mandible, teethUpper, teethLower; all textured.
// Model space: cm, +Y up, the face toward +Z, x = 0 on the mid-sagittal plane,
// the origin at the centre of the skull's bounding box; scaled so the
// cranium is SKULL_LENGTH_CM front to back (glabella - opisthocranion).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { encodeIndexedPng } from './indexedPng.mjs';

const ROOT = join(import.meta.dirname, '..');
const SRC = join(ROOT, 'assets-src', 'skull', 'export');
const OUT = join(ROOT, 'public', 'models');
const TEX_SIZE = Number(process.env.TEX_SIZE ?? 1024);
const TEX_COLORS = Number(process.env.TEX_COLORS ?? 256);
const SKULL_LENGTH_CM = 19;
/** How much the baked AO darkens the albedo (0: none, 1: full). */
const AO_STRENGTH = 0.65;
const PART_ORDER = ['cranium', 'mandible', 'teethUpper', 'teethLower'];

const gltf = JSON.parse(readFileSync(join(SRC, 'skull.gltf'), 'utf8'));
const bin = readFileSync(join(SRC, gltf.buffers[0].uri));

function accessor(i) {
  const a = gltf.accessors[i];
  const bv = gltf.bufferViews[a.bufferView];
  const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
  const size = { 5126: 4, 5125: 4, 5123: 2, 5121: 1 }[a.componentType];
  const stride = bv.byteStride ?? comps * size;
  const base = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const out = a.componentType === 5126 ? new Float32Array(a.count * comps) : new Uint32Array(a.count * comps);
  const rd = { 5126: (o) => bin.readFloatLE(o), 5125: (o) => bin.readUInt32LE(o), 5123: (o) => bin.readUInt16LE(o), 5121: (o) => bin[o] }[a.componentType];
  for (let e = 0; e < a.count; e++) for (let c = 0; c < comps; c++) out[e * comps + c] = rd(base + e * stride + c * size);
  return out;
}

function loadMesh(name) {
  const node = gltf.nodes.find((n) => n.mesh !== undefined && gltf.meshes[n.mesh].name === name);
  if (!node) throw new Error(`mesh ${name} missing`);
  if (node.matrix || node.translation || node.rotation || node.scale) throw new Error(`${name}: expected applied transforms`);
  const prims = gltf.meshes[node.mesh].primitives;
  if (prims.length !== 1) throw new Error(`${name}: expected one primitive`);
  const prim = prims[0];
  const P = accessor(prim.attributes.POSITION);
  const N = accessor(prim.attributes.NORMAL);
  const uv = accessor(prim.attributes.TEXCOORD_0);
  const idx = accessor(prim.indices);
  return { name, P, N, uv, idx, n: P.length / 3 };
}

const meshes = PART_ORDER.map(loadMesh);
const [cranium, mandible] = meshes;

// ---------- units & centring ----------
const boundsOf = (list) => {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const m of list) for (let v = 0; v < m.n; v++) for (let c = 0; c < 3; c++) {
    min[c] = Math.min(min[c], m.P[v * 3 + c]); max[c] = Math.max(max[c], m.P[v * 3 + c]);
  }
  return { min, max };
};
{
  const cb = boundsOf([cranium]);
  const scale = SKULL_LENGTH_CM / (cb.max[2] - cb.min[2]);
  const all = boundsOf(meshes);
  const centre = [0, 1, 2].map((c) => (all.min[c] + all.max[c]) / 2);
  console.log('scale cm/unit', scale.toFixed(3), 'source centre', centre.map((v) => +v.toFixed(4)));
  for (const m of meshes) for (let v = 0; v < m.n; v++) for (let c = 0; c < 3; c++) m.P[v * 3 + c] = (m.P[v * 3 + c] - centre[c]) * scale;
}
const r3 = (a) => a.map((v) => +v.toFixed(3));
const { min, max } = boundsOf(meshes);
console.log('bounds cm', r3(min), r3(max), 'size', r3(max.map((v, c) => v - min[c])));

// Facing check: the teeth are in front of the cranium centroid.
const centroid = (m) => {
  const s = [0, 0, 0];
  for (let v = 0; v < m.n; v++) for (let c = 0; c < 3; c++) s[c] += m.P[v * 3 + c];
  return s.map((x) => x / m.n);
};
console.log('centroids cm: cranium', r3(centroid(cranium)), 'upper teeth', r3(centroid(meshes[2])));
if (!(centroid(meshes[2])[2] > centroid(cranium)[2] + 4)) throw new Error('expected the face toward +Z');

// ---------- anchors ----------
// Front depth map of the cranium: the front-most z per 0.5 cm (x, y) bin.
const BIN = 0.5;
const bx = (x) => Math.floor((x - min[0]) / BIN), by = (y) => Math.floor((y - min[1]) / BIN);
const W = bx(max[0]) + 1, H = by(max[1]) + 1;
const front = new Float32Array(W * H).fill(-Infinity);
{
  // Rasterize the triangles (barycentric samples at <= BIN/2 spacing) so every bin sees the front surface.
  const P = cranium.P, I = cranium.idx;
  const at = (i, c) => P[I[i] * 3 + c];
  for (let t = 0; t < I.length; t += 3) {
    let e = 0;
    for (let a = 0; a < 3; a++) e = Math.max(e, Math.hypot(at(t + a, 0) - at(t + (a + 1) % 3, 0), at(t + a, 1) - at(t + (a + 1) % 3, 1)));
    const s = Math.max(1, Math.ceil(e / (BIN / 2)));
    for (let u = 0; u <= s; u++) for (let w = 0; w <= s - u; w++) {
      const b0 = u / s, b1 = w / s, b2 = 1 - b0 - b1;
      const p = [0, 1, 2].map((c) => b0 * at(t, c) + b1 * at(t + 1, c) + b2 * at(t + 2, c));
      const k = by(p[1]) * W + bx(p[0]);
      front[k] = Math.max(front[k], p[2]);
    }
  }
}
const binX = (i) => min[0] + (i + 0.5) * BIN, binY = (j) => min[1] + (j + 0.5) * BIN;
function orbit(sign) {
  // Seed: the deepest bin lateral to the nasal cavity and medial to the temporal fossa, in the upper face.
  let seed = -1;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = sign * binX(i), y = binY(j);
    if (x < 2 || x > 5 || y < min[1] + 0.35 * (max[1] - min[1]) || y > max[1] - 0.25 * (max[1] - min[1])) continue;
    const z = front[j * W + i];
    if (z === -Infinity) continue;
    if (seed < 0 || z < front[seed]) seed = j * W + i;
  }
  const si = seed % W, sj = (seed / W) | 0;
  const near = (i, j) => Math.hypot(binX(i) - binX(si), binY(j) - binY(sj)) < 3.5;
  let rim = -Infinity;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (near(i, j)) rim = Math.max(rim, front[j * W + i]);
  const T = (front[seed] + rim) / 2;
  // Flood fill the opening (bins deeper than T) from the seed.
  const seen = new Uint8Array(W * H);
  const stack = [seed];
  seen[seed] = 1;
  let sx = 0, sy = 0, k = 0;
  const ring = [];
  while (stack.length) {
    const b = stack.pop();
    const i = b % W, j = (b / W) | 0;
    sx += binX(i); sy += binY(j); k++;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
      const nb = nj * W + ni;
      if (seen[nb] || !near(ni, nj)) continue;
      if (!(front[nb] < T)) { if (front[nb] > -Infinity) ring.push(front[nb]); continue; } // empty bins (-Inf) count as open
      seen[nb] = 1;
      stack.push(nb);
    }
  }
  // The eye sits in the orbital opening: the median depth of the rim around the filled region.
  ring.sort((a, b) => a - b);
  const rimZ = ring[ring.length >> 1];
  console.log(`orbit ${sign > 0 ? 'L' : 'R'}: seed depth ${front[seed].toFixed(2)} max near ${rim.toFixed(2)} rim median ${rimZ.toFixed(2)} bins ${k}`);
  return [sx / k, sy / k, rimZ];
}
const oL = orbit(1), oR = orbit(-1);
// Symmetrize (the model is mirror-symmetric up to sculpting noise).
const eyeL = [(oL[0] - oR[0]) / 2, (oL[1] + oR[1]) / 2, (oL[2] + oR[2]) / 2];
const eyeR = [-eyeL[0], eyeL[1], eyeL[2]];
// Nose: the front-most centre-line point of the cranium between the orbits and 5.5 cm below them
// (the nasal bones' tip / the anterior nasal spine; on a skull this is ~2 cm behind the flesh nose tip).
let nose = -1;
for (let v = 0; v < cranium.n; v++) {
  const x = cranium.P[v * 3], y = cranium.P[v * 3 + 1];
  if (Math.abs(x) > 0.6 || y > eyeL[1] - 0.5 || y < eyeL[1] - 5.5) continue;
  if (nose < 0 || cranium.P[v * 3 + 2] > cranium.P[nose * 3 + 2]) nose = v;
}
const noseTip = [0, cranium.P[nose * 3 + 1], cranium.P[nose * 3 + 2]];
// Chin (menton): the mandible's centre-line point most extreme down-forward.
let chin = -1;
const chinScore = (v) => -0.6 * mandible.P[v * 3 + 1] + 0.8 * mandible.P[v * 3 + 2];
for (let v = 0; v < mandible.n; v++) {
  if (Math.abs(mandible.P[v * 3]) > 0.6) continue;
  if (chin < 0 || chinScore(v) > chinScore(chin)) chin = v;
}
const chinPt = [0, mandible.P[chin * 3 + 1], mandible.P[chin * 3 + 2]];
console.log('anchors cm: eyeL', r3(eyeL), 'eyeR', r3(eyeR), 'nose', r3(noseTip), 'chin', r3(chinPt));

// ---------- merged buffers ----------
const total = meshes.reduce((s, m) => s + m.n, 0);
if (total >= 65536) throw new Error(`needs Uint32 indices (${total} vertices)`);
const positions = new Float32Array(total * 3);
const normals = new Float32Array(total * 3);
const uv16 = new Uint16Array(total * 2);
const indices = new Uint16Array(meshes.reduce((s, m) => s + m.idx.length, 0));
const parts = [];
let vBase = 0, iBase = 0;
for (const m of meshes) {
  positions.set(m.P, vBase * 3);
  for (let v = 0; v < m.n; v++) {
    const l = Math.hypot(m.N[v * 3], m.N[v * 3 + 1], m.N[v * 3 + 2]) || 1;
    for (let c = 0; c < 3; c++) normals[(vBase + v) * 3 + c] = m.N[v * 3 + c] / l;
  }
  for (let i = 0; i < m.n * 2; i++) uv16[vBase * 2 + i] = Math.round(Math.min(1, Math.max(0, m.uv[i])) * 65535);
  for (let i = 0; i < m.idx.length; i++) {
    if (m.idx[i] >= m.n) throw new Error('index out of range');
    indices[iBase + i] = m.idx[i] + vBase;
  }
  parts.push({ name: m.name, firstIndex: iBase, indexCount: m.idx.length, textured: true, color: [1, 1, 1] });
  vBase += m.n;
  iBase += m.idx.length;
}
console.log('parts', JSON.stringify(parts));
console.log('vertices', total, 'triangles', indices.length / 3);

const arrays = [positions, normals, uv16, indices];
const names = ['positions', 'normals', 'uvs', 'indices'];
const layout = {};
let off = 0;
const bufs = arrays.map((a, i) => {
  layout[names[i]] = { byteOffset: off, byteLength: a.byteLength };
  off += a.byteLength;
  off = (off + 3) & ~3;
  return Buffer.from(a.buffer, a.byteOffset, a.byteLength);
});
const out = Buffer.alloc(off);
names.forEach((nm, i) => bufs[i].copy(out, layout[nm].byteOffset));
writeFileSync(join(OUT, 'skull.bin'), out);
console.log('skull.bin', out.length, 'bytes');

// ---------- colour texture: albedo x AO, empty atlas texels filled with the mean bone colour ----------
const albedo = PNG.sync.read(readFileSync(join(SRC, 'skull_albedo.png')));
const ao = PNG.sync.read(readFileSync(join(SRC, 'skull_ao.png')));
if (albedo.width !== ao.width || albedo.height !== ao.height) throw new Error('bake size mismatch');
const covered = (i) => albedo.data[i] + albedo.data[i + 1] + albedo.data[i + 2] > 30;
const mean = [0, 0, 0];
let nCov = 0;
for (let i = 0; i < albedo.data.length; i += 4) if (covered(i)) { for (let c = 0; c < 3; c++) mean[c] += albedo.data[i + c]; nCov++; }
for (let c = 0; c < 3; c++) mean[c] /= nCov;
const S = TEX_SIZE;
const fx = albedo.width / S, fy = albedo.height / S;
const rgb = new Uint8Array(S * S * 3);
for (let y = 0; y < S; y++) {
  for (let x = 0; x < S; x++) {
    const s = [0, 0, 0];
    let k = 0;
    for (let yy = Math.floor(y * fy); yy < Math.floor((y + 1) * fy); yy++)
      for (let xx = Math.floor(x * fx); xx < Math.floor((x + 1) * fx); xx++) {
        const i = (yy * albedo.width + xx) * 4;
        if (!covered(i)) continue;
        const occ = 1 - AO_STRENGTH * (1 - ao.data[i] / 255);
        for (let c = 0; c < 3; c++) s[c] += albedo.data[i + c] * occ;
        k++;
      }
    const o = (y * S + x) * 3;
    for (let c = 0; c < 3; c++) rgb[o + c] = Math.round(k ? s[c] / k : mean[c]);
  }
}
const meanHex = '#' + mean.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
console.log('mean bone albedo', meanHex, 'atlas coverage', (nCov / (albedo.width * albedo.height)).toFixed(3));
const { png: pngBuf, palette } = encodeIndexedPng(rgb, S, S, TEX_COLORS);
writeFileSync(join(OUT, 'skull_color.png'), pngBuf);
console.log('skull_color.png', pngBuf.length, 'bytes,', palette.length, 'palette entries');

const header = {
  version: 2,
  units: 'cm',
  note: '"Yorick" virtual skull by Mariano Coretti (CC BY 3.0), decimated: cranium + mandible + upper / lower teeth, +Y up, face toward +Z, see skull.LICENSE.txt',
  vertexCount: total,
  indexCount: indices.length,
  indexType: 'uint16',
  uvType: 'unorm16',
  layout,
  parts,
  meanAlbedo: meanHex,
  bounds: { min: r3(min), max: r3(max) },
  anchors: { eyeL: r3(eyeL), eyeR: r3(eyeR), noseTip: r3(noseTip), chin: r3(chinPt) },
};
writeFileSync(join(OUT, 'skull.json'), JSON.stringify(header, null, 1) + '\n');
console.log('done');
