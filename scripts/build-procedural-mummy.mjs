// Original procedural mummy head wrap, authored for this project: a bandaged
// head (cranium, jaw, an anatomical ~11-12 cm neck running down past the
// collar line, tucked under the shirt by the shader) whose front is MediaPipe's canonical face
// surface pushed out by FACE_OFFSET (the face mesh is Apache-2.0 MediaPipe
// data read from the face landmarker bundle we ship, see NOTICE and
// scripts/lib/canonical-face.mjs), polygonized with our surface-nets mesher
// (scripts/lib/sdf-mesh.mjs), plus one short loose bandage end at the temple. The
// bandage strips themselves are drawn procedurally in the shader
// (src/passes/mummyMath.ts, src/shaders/mummy.frag.glsl).
//
//   node scripts/build-procedural-mummy.mjs
//
// Writes (mask-asset layout, see src/passes/maskAsset.ts, plus a binding block):
//   public/models/mummy.json  header (counts, byte layout, parts, anchors, rest landmarks)
//   public/models/mummy.bin   Float32 positions (cm), Float32 normals, Unorm16 UVs, Uint16 indices,
//                             Uint16 joints (4 landmark indices per vertex), Unorm16 weights (4 per vertex)
//
// Model space = the app's mirrored canonical face space (cm; +Y up, +Z out
// of the face). The mesh is symmetric about x = 0 so it is the canonical
// space too; the face landmarks are stored mirrored (x negated), which is
// where landmark i sits in the mirrored model space (src/inference/poseMath.ts).
// Each vertex near the face is bound to its 4 nearest landmarks (inverse
// square distance weights, fading to 0 away from the face) so the front
// follows the live face per frame; vertices above / below the lip line only
// bind to landmarks on the same side, so the mouth opens.
// Parts: wrap (the head and neck), loose (the short hanging end).
// UV channel: wrap: u = ambient openness, v = lip side (1 above the mouth
// line, 0 below, 0.5 elsewhere); loose: u = across the ribbon 0..1, v = along 0..1.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadCanonicalFace } from './lib/canonical-face.mjs';
import { clamp, ellipsoid, hyp3, openness, packMaskAsset, smin, surfaceNets } from './lib/sdf-mesh.mjs';

const ROOT = join(import.meta.dirname, '..');
const OUT = join(ROOT, 'public', 'models');
const r3 = (p) => p.map((c) => Math.round(c * 1000) / 1000);
const t0 = Date.now();

// ---------------------------------------------------------------- canonical face
const face = loadCanonicalFace(join(ROOT, 'public', 'models', 'face_landmarker.task'));
const FP = face.positions, FT = face.triangles;
const NL = 468;
/** Wrap surface distance in front of the face skin, cm. */
const FACE_OFFSET = 0.75;

// point-triangle distance (closest point, Ericson 5.1.5)
function triDist2(px, py, pz, a, b, c) {
  const ax = FP[a * 3], ay = FP[a * 3 + 1], az = FP[a * 3 + 2];
  const abx = FP[b * 3] - ax, aby = FP[b * 3 + 1] - ay, abz = FP[b * 3 + 2] - az;
  const acx = FP[c * 3] - ax, acy = FP[c * 3 + 1] - ay, acz = FP[c * 3 + 2] - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  const q = (u, v) => { const x = ax + abx * u + acx * v - px, y = ay + aby * u + acy * v - py, z = az + abz * u + acz * v - pz; return x * x + y * y + z * z; };
  if (d1 <= 0 && d2 <= 0) return q(0, 0);
  const bpx = apx - abx, bpy = apy - aby, bpz = apz - abz;
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return q(1, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return q(d1 / (d1 - d3), 0);
  const cpx = apx - acx, cpy = apy - acy, cpz = apz - acz;
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return q(0, 1);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return q(0, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + (d5 - d6)); return q(1 - w, w); }
  const den = 1 / (va + vb + vc);
  return q(vb * den, vc * den);
}
// bucket grid of triangles (bbox grown by REACH)
const REACH = 2.2, BC = 1.5, B0 = [-10, -12, -6], BN = [14, 16, 11];
const buckets = Array.from({ length: BN[0] * BN[1] * BN[2] }, () => []);
for (let t = 0; t < FT.length; t += 3) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const v of [FT[t], FT[t + 1], FT[t + 2]]) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], FP[v * 3 + c]); hi[c] = Math.max(hi[c], FP[v * 3 + c]); }
  const i0 = lo.map((v, c) => clamp(Math.floor((v - REACH - B0[c]) / BC), 0, BN[c] - 1));
  const i1 = hi.map((v, c) => clamp(Math.floor((v + REACH - B0[c]) / BC), 0, BN[c] - 1));
  for (let k = i0[2]; k <= i1[2]; k++) for (let j = i0[1]; j <= i1[1]; j++) for (let i = i0[0]; i <= i1[0]; i++) buckets[i + BN[0] * (j + BN[1] * k)].push(t);
}
/** Unsigned distance to the canonical face surface, capped at REACH. */
function faceUdist(x, y, z) {
  const i = Math.floor((x - B0[0]) / BC), j = Math.floor((y - B0[1]) / BC), k = Math.floor((z - B0[2]) / BC);
  if (i < 0 || j < 0 || k < 0 || i >= BN[0] || j >= BN[1] || k >= BN[2]) return REACH;
  let best = REACH * REACH;
  for (const t of buckets[i + BN[0] * (j + BN[1] * k)]) best = Math.min(best, triDist2(x, y, z, FT[t], FT[t + 1], FT[t + 2]));
  return Math.sqrt(best);
}
// front height map: max z of the face surface seen from the front (holes for eyes / mouth filled)
const HR = 0.15, H0 = [-8.2, -10.2], HN = [Math.ceil(16.4 / HR), Math.ceil(19 / HR)];
const HM = new Float32Array(HN[0] * HN[1]).fill(NaN);
for (let t = 0; t < FT.length; t += 3) {
  const [a, b, c] = [FT[t], FT[t + 1], FT[t + 2]];
  const X = [FP[a * 3], FP[b * 3], FP[c * 3]], Y = [FP[a * 3 + 1], FP[b * 3 + 1], FP[c * 3 + 1]], Z = [FP[a * 3 + 2], FP[b * 3 + 2], FP[c * 3 + 2]];
  const den = (Y[1] - Y[2]) * (X[0] - X[2]) + (X[2] - X[1]) * (Y[0] - Y[2]);
  if (Math.abs(den) < 1e-9) continue;
  const i0 = Math.max(0, Math.floor((Math.min(...X) - H0[0]) / HR)), i1 = Math.min(HN[0] - 1, Math.ceil((Math.max(...X) - H0[0]) / HR));
  const j0 = Math.max(0, Math.floor((Math.min(...Y) - H0[1]) / HR)), j1 = Math.min(HN[1] - 1, Math.ceil((Math.max(...Y) - H0[1]) / HR));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const px = H0[0] + i * HR, py = H0[1] + j * HR;
    const l0 = ((Y[1] - Y[2]) * (px - X[2]) + (X[2] - X[1]) * (py - Y[2])) / den;
    const l1 = ((Y[2] - Y[0]) * (px - X[2]) + (X[0] - X[2]) * (py - Y[2])) / den;
    const l2 = 1 - l0 - l1;
    if (l0 < -1e-6 || l1 < -1e-6 || l2 < -1e-6) continue;
    const zz = l0 * Z[0] + l1 * Z[1] + l2 * Z[2];
    const id = i + HN[0] * j;
    if (!(HM[id] >= zz)) HM[id] = zz;
  }
}
for (let it = 0; it < 40; it++) {
  const fill = [];
  for (let j = 1; j < HN[1] - 1; j++) for (let i = 1; i < HN[0] - 1; i++) {
    const id = i + HN[0] * j;
    if (!Number.isNaN(HM[id])) continue;
    let s = 0, n = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const v = HM[id + di + HN[0] * dj]; if (!Number.isNaN(v)) { s += v; n++; } }
    if (n >= 6) fill.push([id, s / n]);
  }
  if (!fill.length) break;
  for (const [id, v] of fill) HM[id] = v;
}
function heightAt(x, y) {
  const i = Math.round((x - H0[0]) / HR), j = Math.round((y - H0[1]) / HR);
  if (i < 0 || j < 0 || i >= HN[0] || j >= HN[1]) return NaN;
  return HM[i + HN[0] * j];
}
/** The face front: a solid behind the canonical face, its surface FACE_OFFSET in front of the skin, cut off behind z = -3.5. */
function faceSolid(x, y, z) {
  const u = faceUdist(x, y, z);
  const h = heightAt(x, y);
  const s = !Number.isNaN(h) && z < h ? -u : u;
  return Math.max(s - FACE_OFFSET, -(z + 3.5));
}

// ---------------------------------------------------------------- head
/** Cranium (crown ~14.8 cm above the origin, covering hair and ears), jaw, neck stub; the face front blended in. */
function head(x, y, z) {
  const cran = ellipsoid(x, y, z, 0, 4.2, -4.6, 8.6, 10.6, 9.6);
  const jaw = ellipsoid(x, y, z, 0, -4.8, -1.9, 6.7, 6.0, 7.0);
  let d = smin(cran, jaw, 2.5);
  d = smin(d, faceSolid(x, y, z), 1.2);
  // anatomical neck behind the jaw, slightly wider toward the collar, running
  // down past the collar line (the shader tucks it under the shirt)
  d = smin(d, neck(x, y, z), 1.0);
  return d;
}

/** Neck: NECK_TOP .. NECK_BOTTOM (centres, cm), elliptical cross-section, half-width wx, half-depth wz (top, bottom). */
const NECK = { top: [0, -6.5, -4.4], bottom: [0, -21.0, -2.6], wx: [5.4, 5.9], wz: [5.0, 5.4] };
function neck(x, y, z) {
  const [t0, t1] = [NECK.top, NECK.bottom];
  const t = clamp((t0[1] - y) / (t0[1] - t1[1]), 0, 1);
  const cz = t0[2] + (t1[2] - t0[2]) * t;
  const wx = NECK.wx[0] + (NECK.wx[1] - NECK.wx[0]) * t, wz = NECK.wz[0] + (NECK.wz[1] - NECK.wz[0]) * t;
  // ellipse distance (scaled, conservative), capped at both ends
  const k = Math.min(wx, wz);
  const r = (Math.hypot(x / wx, (z - cz) / wz) - 1) * k;
  const cap = Math.max(y - t0[1], t1[1] - y);
  return Math.max(r, cap);
}

const H = 0.4;
const raw = surfaceNets(head, [-10.4, -21.6, -15.6], [10.4, 16.4, 9.6], H);

// ---------------------------------------------------------------- binding
const MOUTH_Y = -4.28;
/** 1 above the lip line, -1 below, 0 away from the mouth (no split). */
function lipSide(x, y, z) {
  if (Math.abs(x) > 3.4 || y < -7.5 || y > -1.5 || z < 0) return 0;
  return y > MOUTH_Y ? 1 : -1;
}
// rest landmarks in the mirrored model space
const REST = [];
for (let i = 0; i < NL; i++) REST.push(-FP[i * 3], FP[i * 3 + 1], FP[i * 3 + 2]);
const restSide = Array.from({ length: NL }, (_, i) => lipSide(REST[i * 3], REST[i * 3 + 1], REST[i * 3 + 2]));
const BIND_FULL = 1.6, BIND_ZERO = 3.6;
function bind(x, y, z) {
  const side = lipSide(x, y, z);
  const best = [];
  for (let i = 0; i < NL; i++) {
    if (side !== 0 && restSide[i] !== 0 && restSide[i] !== side) continue;
    const d = hyp3(REST[i * 3] - x, REST[i * 3 + 1] - y, REST[i * 3 + 2] - z);
    if (best.length < 4 || d < best[3][1]) {
      best.push([i, d]);
      best.sort((a, b) => a[1] - b[1]);
      if (best.length > 4) best.pop();
    }
  }
  const dmin = best[0][1];
  const t = clamp((BIND_ZERO - dmin) / (BIND_ZERO - BIND_FULL), 0, 1);
  const fall = t * t * (3 - 2 * t);
  const w = best.map(([, d]) => 1 / (d * d + 0.25));
  const ws = w.reduce((a, b) => a + b, 0);
  return { joints: best.map(([i]) => i), weights: w.map((v) => (v / ws) * fall), side };
}

// ---------------------------------------------------------------- loose ends
/** Ribbons [centre path points, width direction], width 3 cm, hanging from the wrap. */
const RIBBONS = [
  // a short frayed end coming loose at the left temple, hanging a few cm past the ear
  { path: [[-8.0, 4.6, -3.2], [-8.8, 3.0, -3.0], [-8.75, 1.3, -2.8], [-8.3, -0.5, -2.6], [-7.7, -2.2, -2.4]], wdir: [-0.30, 0.0, -0.95], width: 2.6 },
];
const ALONG = 18, ACROSS = 5;
function ribbonMesh(rb) {
  const pos = [], nor = [], uv = [], tris = [];
  const P = rb.path;
  const sample = (s) => {
    const f = s * (P.length - 1), i = Math.min(Math.floor(f), P.length - 2), t = f - i;
    // a slight sideways sag wave so the end twists a little
    const p = [0, 1, 2].map((c) => P[i][c] + (P[i + 1][c] - P[i][c]) * t);
    const tan = [0, 1, 2].map((c) => P[i + 1][c] - P[i][c]);
    return { p, tan };
  };
  for (let a = 0; a <= ALONG; a++) {
    const s = a / ALONG;
    const { p, tan } = sample(s);
    const tw = 0.35 * Math.sin(s * 3.1);
    const wd = [rb.wdir[0] * Math.cos(tw) + rb.wdir[2] * Math.sin(tw), rb.wdir[1], rb.wdir[2] * Math.cos(tw) - rb.wdir[0] * Math.sin(tw)];
    // normal = wd x tan
    let n = [wd[1] * tan[2] - wd[2] * tan[1], wd[2] * tan[0] - wd[0] * tan[2], wd[0] * tan[1] - wd[1] * tan[0]];
    const nl = hyp3(n[0], n[1], n[2]) || 1;
    n = n.map((c) => c / nl);
    if (n[2] < 0 && rb.wdir[2] < 0.5) n = n.map((c) => -c);
    // narrow a little toward the end, with a soft cross-section bulge
    const wHalf = (rb.width / 2) * (1 - 0.18 * s);
    for (let b = 0; b <= ACROSS; b++) {
      const u = b / ACROSS, k = (u - 0.5) * 2;
      const bulge = 0.12 * (1 - k * k);
      pos.push(p[0] + wd[0] * k * wHalf + n[0] * bulge, p[1] + wd[1] * k * wHalf + n[1] * bulge, p[2] + wd[2] * k * wHalf + n[2] * bulge);
      nor.push(n[0], n[1], n[2]);
      uv.push(u, s);
    }
  }
  const W = ACROSS + 1;
  for (let a = 0; a < ALONG; a++) for (let b = 0; b < ACROSS; b++) {
    const v0 = a * W + b, v1 = v0 + 1, v2 = v0 + W, v3 = v2 + 1;
    tris.push(v0, v2, v1, v1, v2, v3);
  }
  // orient CCW toward the stored normals
  for (let t = 0; t < tris.length; t += 3) {
    const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]];
    const e1 = [0, 1, 2].map((k) => pos[b * 3 + k] - pos[a * 3 + k]), e2 = [0, 1, 2].map((k) => pos[c * 3 + k] - pos[a * 3 + k]);
    const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    if (cr[0] * nor[a * 3] + cr[1] * nor[a * 3 + 1] + cr[2] * nor[a * 3 + 2] < 0) { tris[t + 1] = c; tris[t + 2] = b; }
  }
  return { pos, nor, uv, tris };
}

// ---------------------------------------------------------------- assemble
const allPos = [], allNor = [], allUv = [], allIdx = [], joints = [], weights = [], parts = [];
let bound = 0;
{
  const first = allIdx.length;
  const nv = raw.pos.length / 3;
  for (let v = 0; v < nv; v++) {
    const x = raw.pos[v * 3], y = raw.pos[v * 3 + 1], z = raw.pos[v * 3 + 2];
    const nx = raw.nor[v * 3], ny = raw.nor[v * 3 + 1], nz = raw.nor[v * 3 + 2];
    allPos.push(x, y, z);
    allNor.push(nx, ny, nz);
    const b = bind(x, y, z);
    allUv.push(openness(head, x, y, z, nx, ny, nz), b.side === 0 ? 0.5 : b.side > 0 ? 1 : 0);
    joints.push(...b.joints);
    weights.push(...b.weights);
    if (b.weights[0] > 0) bound++;
  }
  allIdx.push(...raw.tris);
  parts.push({ name: 'wrap', firstIndex: first, indexCount: raw.tris.length, textured: false, color: [0.91, 0.863, 0.753] });
}
for (const rb of RIBBONS) {
  const m = ribbonMesh(rb);
  const base = allPos.length / 3, first = allIdx.length;
  allPos.push(...m.pos); allNor.push(...m.nor); allUv.push(...m.uv);
  for (let v = 0; v < m.pos.length / 3; v++) { joints.push(0, 0, 0, 0); weights.push(0, 0, 0, 0); }
  allIdx.push(...m.tris.map((i) => i + base));
  if (parts[1]) parts[1].indexCount += m.tris.length;
  else parts.push({ name: 'loose', firstIndex: first, indexCount: m.tris.length, textured: false, color: [0.91, 0.863, 0.753] });
}
const n = allPos.length / 3, m = allIdx.length;
if (n >= 65536) throw new Error(`too many vertices for uint16 indices: ${n}`);

const { bin: base, layout } = packMaskAsset(allPos, allNor, allUv, allIdx);
const jB = Buffer.from(new Uint16Array(joints).buffer);
const wB = Buffer.from(new Uint16Array(weights.map((w) => Math.round(clamp(w, 0, 1) * 65535))).buffer);
const pad = Buffer.alloc((4 - (base.length % 4)) % 4);
const jOff = base.length + pad.length;
const binding = { joints: { byteOffset: jOff, byteLength: jB.length }, weights: { byteOffset: jOff + jB.length, byteLength: wB.length } };
const bin = Buffer.concat([base, pad, jB, wB]);

const bmin = [Infinity, Infinity, Infinity], bmax = [-Infinity, -Infinity, -Infinity];
for (let v = 0; v < n; v++) for (let c = 0; c < 3; c++) { bmin[c] = Math.min(bmin[c], allPos[v * 3 + c]); bmax[c] = Math.max(bmax[c], allPos[v * 3 + c]); }
const CANON = { eyeL: [3.1511455, 2.624618, 3.465663], noseTip: [0, -1.126865, 7.475604], mouth: [0, -4.45, 5.75], chin: [0, -9.403378, 4.264492] };
const header = {
  version: 2,
  units: 'cm',
  note: 'Original procedural mummy head wrap (SDF + surface nets, scripts/build-procedural-mummy.mjs) in canonical face space, +Y up, +Z front; the front is the MediaPipe canonical face surface (Apache-2.0, see NOTICE) offset outward. uv.x = ambient openness (wrap) / across (loose); uv.y = lip side (wrap: 1 above, 0 below, 0.5 elsewhere) / along (loose). binding: 4 landmark indices (uint16) + 4 unorm16 weights per vertex into rest (468 mirrored canonical landmarks). Anchors are the canonical landmarks (identity fit).',
  vertexCount: n,
  indexCount: m,
  indexType: 'uint16',
  uvType: 'unorm16',
  layout,
  binding,
  parts,
  bounds: { min: r3(bmin), max: r3(bmax) },
  faceOffset: FACE_OFFSET,
  neck: NECK,
  anchors: {
    eyeL: r3(CANON.eyeL),
    eyeR: r3([-CANON.eyeL[0], CANON.eyeL[1], CANON.eyeL[2]]),
    noseTip: r3(CANON.noseTip),
    mouth: r3(CANON.mouth),
    chin: r3(CANON.chin),
    jawHinge: [0, -1.5, -4.5],
  },
  rest: REST.map((v) => Math.round(v * 1000) / 1000),
};
writeFileSync(join(OUT, 'mummy.bin'), bin);
writeFileSync(join(OUT, 'mummy.json'), JSON.stringify(header) + '\n');
console.log(`wrap ${raw.pos.length / 3} verts, ${raw.tris.length / 3} tris (${bound} bound to the face); total ${n} verts, ${m / 3} tris, bin ${(bin.length / 1024).toFixed(0)} KiB, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log('bounds', header.bounds);
