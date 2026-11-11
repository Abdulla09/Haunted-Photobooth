// One-off asset build: the sculpted Spider-Man head (assets-src/spider-man,
// CC-BY-4.0 by Kuzzy) into the compact Spider-Noir mask asset.
//
//   node scripts/build-mask-asset.mjs
//
// Reads scene.gltf / scene.bin, keeps mesh 2 (the head) with its node
// transforms applied (metres, +Y up) and converts it to cm. The two MCU eye
// meshes (0: lens glass, 1: lens frames) are dropped; the centroid of each
// lens (mesh 0, split by x) gives the eye-socket anchors. The nose tip and the
// chin are found on the head's centre line. Writes:
//   public/models/noir_mask.json  header (counts, byte layout, anchors, bounds)
//   public/models/noir_mask.bin   Float32 positions, Float32 normals, Unorm16 UVs, Uint16 indices
//   public/models/noir_mask_web.png  web-line mask (lines = 255), from the baseColor texture
//   public/models/noir_mask.LICENSE.txt
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';

const ROOT = join(import.meta.dirname, '..');
const SRC = join(ROOT, 'assets-src', 'spider-man');
const OUT = join(ROOT, 'public', 'models');
const WEB_SIZE = Number(process.env.WEB_SIZE ?? 1024);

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
  return { P, N, uv, idx, n };
}

const CM = 100;
const head = loadMesh(2, CM);
const lens = loadMesh(0, CM);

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

// Centre-line profile of the head: front-most point per 0.5 cm height bin (|lateral| < 0.6 cm).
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
// Profile print for a sanity check.
{
  const bins = new Map();
  for (let v = 0; v < head.n; v++) {
    if (Math.abs(latOf(v)) > 0.6) continue;
    const b = Math.round(P[v * 3 + 1]);
    if (!bins.has(b) || fwdOf(v) > bins.get(b)) bins.set(b, fwdOf(v));
  }
  console.log('profile (y cm: forward cm)', [...bins.entries()].sort((a, b) => b[0] - a[0]).map(([y, f]) => `${y}:${f.toFixed(1)}`).join(' '));
}
console.log('anchors cm: eyeL', r3(eyeL), 'eyeR', r3(eyeR), 'nose', r3(noseTip), 'chin', r3(chinPt));

// ---------- bounds ----------
const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
for (let v = 0; v < head.n; v++) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], P[v * 3 + k]); max[k] = Math.max(max[k], P[v * 3 + k]); }
console.log('bounds cm', r3(min), r3(max));

// ---------- binary ----------
if (head.n >= 65536) throw new Error('needs Uint32 indices');
for (const i of head.idx) if (i >= head.n) throw new Error('index out of range');
const uv16 = new Uint16Array(head.n * 2);
for (let i = 0; i < uv16.length; i++) uv16[i] = Math.round(Math.min(1, Math.max(0, head.uv[i])) * 65535);
const idx16 = Uint16Array.from(head.idx);
const parts = [head.P, head.N, uv16, idx16];
const layout = {};
let off = 0;
const names = ['positions', 'normals', 'uvs', 'indices'];
const bufs = parts.map((a, i) => {
  layout[names[i]] = { byteOffset: off, byteLength: a.byteLength };
  off += a.byteLength;
  off = (off + 3) & ~3;
  return Buffer.from(a.buffer, a.byteOffset, a.byteLength);
});
const out = Buffer.alloc(off);
names.forEach((nm, i) => bufs[i].copy(out, layout[nm].byteOffset));
writeFileSync(join(OUT, 'noir_mask.bin'), out);
const header = {
  version: 1,
  units: 'cm',
  note: 'Head mesh of "Spider-Man" by Kuzzy (CC-BY-4.0), +Y up, see noir_mask.LICENSE.txt',
  vertexCount: head.n,
  indexCount: idx16.length,
  indexType: 'uint16',
  uvType: 'unorm16',
  layout,
  bounds: { min: r3(min), max: r3(max) },
  anchors: { eyeL: r3(eyeL), eyeR: r3(eyeR), noseTip: r3(noseTip), chin: r3(chinPt) },
};
writeFileSync(join(OUT, 'noir_mask.json'), JSON.stringify(header, null, 1) + '\n');
console.log('noir_mask.bin', out.length, 'bytes');

// ---------- web texture ----------
const mat = gltf.materials[gltf.meshes[2].primitives[0].material];
const texIndex = mat.pbrMetallicRoughness.baseColorTexture.index;
const img = PNG.sync.read(readFileSync(join(SRC, gltf.images[gltf.textures[texIndex].source].uri)));
console.log('baseColor', img.width, 'x', img.height);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// Per source pixel: red fabric = bright & saturated red; web lines = dark and / or unsaturated.
const lineAt = (i) => {
  const r = img.data[i] / 255, g = img.data[i + 1] / 255, b = img.data[i + 2] / 255;
  const redness = r - Math.max(g, b); // fabric ~0.4+, black lines ~0
  return 1 - smooth(Number(process.env.WEB_LO ?? 0.3), Number(process.env.WEB_HI ?? 0.5), redness);
};
const S = WEB_SIZE;
const f = img.width / S;
const png = new PNG({ width: S, height: S, colorType: 0, inputHasAlpha: false });
const hist = new Array(11).fill(0);
const small = new Float32Array(S * S);
for (let y = 0; y < S; y++) {
  for (let x = 0; x < S; x++) {
    let s = 0, k = 0;
    for (let yy = Math.floor(y * f); yy < Math.floor((y + 1) * f); yy++)
      for (let xx = Math.floor(x * f); xx < Math.floor((x + 1) * f); xx++) { s += lineAt((yy * img.width + xx) * 4); k++; }
    small[y * S + x] = s / k;
  }
}
// Lines are thin: drop filled dark regions (texture padding, unseen patches) where a 9x9 box is mostly "line".
const BOX = 4;
for (let y = 0; y < S; y++) {
  for (let x = 0; x < S; x++) {
    let s = 0, k = 0;
    for (let dy = -BOX; dy <= BOX; dy++) for (let dx = -BOX; dx <= BOX; dx++) {
      const yy = y + dy, xx = x + dx;
      if (yy < 0 || xx < 0 || yy >= S || xx >= S) continue;
      s += small[yy * S + xx]; k++;
    }
    const fill = s / k;
    const v = Math.round(small[y * S + x] * (1 - smooth(0.3, 0.45, fill)) * 255);
    png.data[(y * S + x) * 4] = png.data[(y * S + x) * 4 + 1] = png.data[(y * S + x) * 4 + 2] = v;
    png.data[(y * S + x) * 4 + 3] = 255;
    hist[Math.round(v / 25.5)]++;
  }
}
writeFileSync(join(OUT, 'noir_mask_web.png'), PNG.sync.write(png, { colorType: 0 }));
console.log('web histogram (0..1 in tenths)', hist.map((h) => (h / (S * S)).toFixed(3)).join(' '));
copyFileSync(join(SRC, 'license.txt'), join(OUT, 'noir_mask.LICENSE.txt'));
console.log('done');
