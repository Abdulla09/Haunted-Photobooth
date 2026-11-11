// One-off asset build: the sculpted Spider-Man head (assets-src/spider-man,
// CC-BY-4.0 by Kuzzy) into the compact Spider-Man mask asset.
//
//   node scripts/build-mask-asset.mjs
//
// Reads scene.gltf / scene.bin and keeps all three meshes with their node
// transforms applied (metres, +Y up), converted to cm, in one vertex buffer:
//   part 0 "head"   mesh 2, textured (baseColor)
//   part 1 "glass"  mesh 0, white lens glass, flat material colour
//   part 2 "frames" mesh 1, black lens frames, flat material colour
// The centroid of each lens (mesh 0, split by x) gives the eye anchors. The
// nose tip and the chin are found on the head's centre line. Writes:
//   public/models/spider_mask.json        header (counts, byte layout, parts, anchors, bounds)
//   public/models/spider_mask.bin         Float32 positions, Float32 normals, Unorm16 UVs, Uint16 indices
//   public/models/spider_mask_color.png   baseColor box-downscaled to 1024^2 (sRGB, indexed 256 colours)
//   public/models/spider_mask.LICENSE.txt
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { encodeIndexedPng } from './indexedPng.mjs';

const ROOT = join(import.meta.dirname, '..');
const SRC = join(ROOT, 'assets-src', 'spider-man');
const OUT = join(ROOT, 'public', 'models');
const TEX_SIZE = Number(process.env.TEX_SIZE ?? 1024);
/** Palette size of the indexed colour PNG (keeps it small; the toon shading posterizes anyway). */
const TEX_COLORS = Number(process.env.TEX_COLORS ?? 256);

const gltf = JSON.parse(readFileSync(join(SRC, 'scene.gltf'), 'utf8'));
const bin = readFileSync(join(SRC, gltf.buffers[0].uri));

// ---------- matrices (column-major, glTF) ----------
const IDENT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
function nodeLocal(n) {
  if (n.matrix) return n.matrix;
  if (n.translation || n.rotation || n.scale) throw new Error('TRS nodes not supported');
  return IDENT;
}
/** World matrix of the node that references `mesh`. */
function meshWorld(meshIndex) {
  const parent = new Map();
  gltf.nodes.forEach((n, i) => (n.children ?? []).forEach((c) => parent.set(c, i)));
  const ni = gltf.nodes.findIndex((n) => n.mesh === meshIndex);
  const chain = [];
  for (let i = ni; i !== undefined; i = parent.get(i)) chain.unshift(i);
  return chain.reduce((m, i) => mul(m, nodeLocal(gltf.nodes[i])), IDENT);
}

// ---------- accessors ----------
function accessor(i) {
  const a = gltf.accessors[i];
  const bv = gltf.bufferViews[a.bufferView];
  const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
  const size = { 5126: 4, 5125: 4, 5123: 2 }[a.componentType];
  const stride = bv.byteStride ?? comps * size;
  const base = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const out = a.componentType === 5126 ? new Float32Array(a.count * comps) : new Uint32Array(a.count * comps);
  for (let e = 0; e < a.count; e++) {
    for (let c = 0; c < comps; c++) {
      const off = base + e * stride + c * size;
      out[e * comps + c] =
        a.componentType === 5126 ? bin.readFloatLE(off) : a.componentType === 5125 ? bin.readUInt32LE(off) : bin.readUInt16LE(off);
    }
  }
  return out;
}

function loadMesh(meshIndex, unit) {
  const prim = gltf.meshes[meshIndex].primitives[0];
  const M = meshWorld(meshIndex);
  const pos = accessor(prim.attributes.POSITION);
  const nrm = accessor(prim.attributes.NORMAL);
  const uv = accessor(prim.attributes.TEXCOORD_0);
  const idx = accessor(prim.indices);
  const n = pos.length / 3;
  const P = new Float32Array(n * 3);
  const N = new Float32Array(n * 3);
  for (let v = 0; v < n; v++) {
    const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
    for (let r = 0; r < 3; r++) P[v * 3 + r] = (M[r] * x + M[4 + r] * y + M[8 + r] * z + M[12 + r]) * unit;
    // All node matrices are rotation * uniform scale: the upper 3x3 transforms normals (renormalized).
    const nx = nrm[v * 3], ny = nrm[v * 3 + 1], nz = nrm[v * 3 + 2];
    let a = M[0] * nx + M[4] * ny + M[8] * nz, b = M[1] * nx + M[5] * ny + M[9] * nz, c = M[2] * nx + M[6] * ny + M[10] * nz;
    const l = Math.hypot(a, b, c) || 1;
    N[v * 3] = a / l; N[v * 3 + 1] = b / l; N[v * 3 + 2] = c / l;
  }
  // Mirror check: a negative determinant would flip the winding.
  const det =
    M[0] * (M[5] * M[10] - M[9] * M[6]) - M[4] * (M[1] * M[10] - M[9] * M[2]) + M[8] * (M[1] * M[6] - M[5] * M[2]);
  if (!(det > 0)) throw new Error(`mesh ${meshIndex}: mirrored node transform (det ${det})`);
  const material = gltf.materials[prim.material];
  return { P, N, uv, idx, n, material };
}

const CM = 100;
const head = loadMesh(2, CM);
const lens = loadMesh(0, CM);
const frames = loadMesh(1, CM);

// ---------- orientation & anchors ----------
const centroid = (P, filter = () => true) => {
  let x = 0, y = 0, z = 0, k = 0;
  for (let v = 0; v < P.length / 3; v++) if (filter(v)) { x += P[v * 3]; y += P[v * 3 + 1]; z += P[v * 3 + 2]; k++; }
  return [x / k, y / k, z / k];
};
const hc = centroid(head.P);
const lc = centroid(lens.P);
// Facing direction (horizontal): from the head centroid toward the lenses.
const fwdRaw = [lc[0] - hc[0], 0, lc[2] - hc[2]];
const fl = Math.hypot(fwdRaw[0], fwdRaw[2]);
const fwd = [fwdRaw[0] / fl, 0, fwdRaw[2] / fl];
console.log('head centroid cm', hc.map((v) => +v.toFixed(2)), 'facing', fwd.map((v) => +v.toFixed(3)));
if (Math.abs(fwd[2]) < 0.9) throw new Error('expected the head to face +-Z');
// Subject's left = up x forward.
const left = [fwd[2], 0, -fwd[0]];
const side = (p) => p[0] * left[0] + p[2] * left[2] - (hc[0] * left[0] + hc[2] * left[2]);
const eyeL = centroid(lens.P, (v) => side([lens.P[v * 3], 0, lens.P[v * 3 + 2]]) > 0);
const eyeR = centroid(lens.P, (v) => side([lens.P[v * 3], 0, lens.P[v * 3 + 2]]) <= 0);

// Centre-line profile of the head: front-most point per height bin (|lateral| < 0.6 cm).
const P = head.P;
const fwdOf = (v) => P[v * 3] * fwd[0] + P[v * 3 + 2] * fwd[2];
const latOf = (v) => side([P[v * 3], 0, P[v * 3 + 2]]);
let nose = -1;
for (let v = 0; v < head.n; v++) {
  if (Math.abs(latOf(v)) > 0.6) continue;
  if (P[v * 3 + 1] > (eyeL[1] + eyeR[1]) / 2) continue; // below the eyes
  if (nose < 0 || fwdOf(v) > fwdOf(nose)) nose = v;
}
const noseTip = [P[nose * 3], P[nose * 3 + 1], P[nose * 3 + 2]];
// Chin (menton): the centre-line point below the mouth most extreme in the down-forward direction.
const CHIN_DIR = [0, -0.6, 0.8]; // (up, forward) weights
let chin = -1;
const chinScore = (v) => CHIN_DIR[1] * P[v * 3 + 1] + CHIN_DIR[2] * fwdOf(v);
for (let v = 0; v < head.n; v++) {
  if (Math.abs(latOf(v)) > 0.6) continue;
  if (P[v * 3 + 1] > noseTip[1] - 4) continue;
  if (chin < 0 || chinScore(v) > chinScore(chin)) chin = v;
}
const chinPt = [P[chin * 3], P[chin * 3 + 1], P[chin * 3 + 2]];
const r3 = (a) => a.map((v) => +v.toFixed(3));
console.log('anchors cm: eyeL', r3(eyeL), 'eyeR', r3(eyeR), 'nose', r3(noseTip), 'chin', r3(chinPt));
{
  // Lens extents (lateral) for the fit tuning.
  let lo = Infinity, hi = -Infinity;
  for (let v = 0; v < lens.n; v++) {
    const s = side([lens.P[v * 3], 0, lens.P[v * 3 + 2]]);
    if (s > 0) { lo = Math.min(lo, s); hi = Math.max(hi, s); }
  }
  console.log('left lens lateral span cm', lo.toFixed(2), '..', hi.toFixed(2));
}

// ---------- merged buffers ----------
const meshes = [head, lens, frames];
const total = meshes.reduce((s, m) => s + m.n, 0);
if (total >= 65536) throw new Error('needs Uint32 indices');
const positions = new Float32Array(total * 3);
const normals = new Float32Array(total * 3);
const uv16 = new Uint16Array(total * 2);
const indices = new Uint16Array(meshes.reduce((s, m) => s + m.idx.length, 0));
const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
const linearToSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const parts = [];
const partNames = ['head', 'glass', 'frames'];
let vBase = 0, iBase = 0;
meshes.forEach((m, k) => {
  positions.set(m.P, vBase * 3);
  normals.set(m.N, vBase * 3);
  if (k === 0) for (let i = 0; i < m.n * 2; i++) uv16[vBase * 2 + i] = Math.round(Math.min(1, Math.max(0, m.uv[i])) * 65535);
  for (let i = 0; i < m.idx.length; i++) {
    if (m.idx[i] >= m.n) throw new Error('index out of range');
    indices[iBase + i] = m.idx[i] + vBase;
  }
  for (let v = 0; v < m.n; v++) for (let c = 0; c < 3; c++) { min[c] = Math.min(min[c], m.P[v * 3 + c]); max[c] = Math.max(max[c], m.P[v * 3 + c]); }
  const f = m.material.pbrMetallicRoughness.baseColorFactor ?? [1, 1, 1, 1];
  parts.push({
    name: partNames[k],
    firstIndex: iBase,
    indexCount: m.idx.length,
    textured: k === 0,
    // sRGB flat colour of the material (the head's factor is ignored: the texture carries the colour).
    color: k === 0 ? [1, 1, 1] : r3(f.slice(0, 3).map(linearToSrgb)),
  });
  vBase += m.n;
  iBase += m.idx.length;
});
console.log('parts', JSON.stringify(parts));
console.log('bounds cm', r3(min), r3(max));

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
writeFileSync(join(OUT, 'spider_mask.bin'), out);

// ---------- colour texture ----------
const mat = head.material;
const texIndex = mat.pbrMetallicRoughness.baseColorTexture.index;
const img = PNG.sync.read(readFileSync(join(SRC, gltf.images[gltf.textures[texIndex].source].uri)));
console.log('baseColor', img.width, 'x', img.height);
const S = TEX_SIZE;
const fx = img.width / S, fy = img.height / S;
const rgb = new Uint8Array(S * S * 3);
// Dominant red: median of the saturated red fabric pixels.
const reds = [[], [], []];
for (let y = 0; y < S; y++) {
  for (let x = 0; x < S; x++) {
    let r = 0, g = 0, b = 0, k = 0;
    for (let yy = Math.floor(y * fy); yy < Math.floor((y + 1) * fy); yy++)
      for (let xx = Math.floor(x * fx); xx < Math.floor((x + 1) * fx); xx++) {
        const i = (yy * img.width + xx) * 4;
        r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; k++;
      }
    r /= k; g /= k; b /= k;
    if (r - Math.max(g, b) > 80) { reds[0].push(r); reds[1].push(g); reds[2].push(b); }
    const o = (y * S + x) * 3;
    rgb[o] = Math.round(r); rgb[o + 1] = Math.round(g); rgb[o + 2] = Math.round(b);
  }
}
const median = (a) => a.sort((p, q2) => p - q2)[a.length >> 1];
const red = reds.map((a) => Math.round(median(a)));
const redHex = '#' + red.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
console.log('dominant red', redHex, 'from', reds[0].length, 'texels');
const { png: pngBuf, palette } = encodeIndexedPng(rgb, S, S, TEX_COLORS);
console.log('palette entries', palette.length);
writeFileSync(join(OUT, 'spider_mask_color.png'), pngBuf);
console.log('spider_mask_color.png', pngBuf.length, 'bytes');

const header = {
  version: 2,
  units: 'cm',
  note: '"Spider-Man" by Kuzzy (CC-BY-4.0): head + lens glass + lens frames, +Y up, see spider_mask.LICENSE.txt',
  vertexCount: total,
  indexCount: indices.length,
  indexType: 'uint16',
  uvType: 'unorm16',
  layout,
  parts,
  dominantRed: redHex,
  bounds: { min: r3(min), max: r3(max) },
  anchors: { eyeL: r3(eyeL), eyeR: r3(eyeR), noseTip: r3(noseTip), chin: r3(chinPt) },
};
writeFileSync(join(OUT, 'spider_mask.json'), JSON.stringify(header, null, 1) + '\n');
console.log('spider_mask.bin', out.length, 'bytes');
copyFileSync(join(SRC, 'license.txt'), join(OUT, 'spider_mask.LICENSE.txt'));
console.log('done');
