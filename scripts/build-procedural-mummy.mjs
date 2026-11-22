// Original procedural mummy head wrap, authored for this project: a bandaged
// head (cranium, jaw, an anatomical ~11-12 cm neck running down past the
// collar line, tucked under the shirt by the shader) whose front is MediaPipe's canonical face
// surface pushed out by FACE_OFFSET (the face mesh is Apache-2.0 MediaPipe
// data read from the face landmarker bundle we ship, see NOTICE and
// scripts/lib/canonical-face.mjs), polygonized with our surface-nets mesher
// (scripts/lib/sdf-mesh.mjs), with the decay carved in (gaping mouth, collapsed nose,
// slit eye, glowing-eye socket, sunken cheeks), plus torn strip flaps lifting off the
// outline, a bulging eyeball and long rotten teeth (upper / lower rows bound to the lips). The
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
// Parts: wrap (the head and neck), loose (torn flaps), eye, teethUpper, teethLower.
// UV channel: wrap: u = ambient openness, v = lip side (1 above the mouth
// line, 0 below, 0.5 elsewhere); loose: u = across the ribbon 0..1, v = along 0..1;
// eye: (longitude, latitude); teeth: (tooth seed, root 0 .. tip 1).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadCanonicalFace } from './lib/canonical-face.mjs';
import { clamp, ellipsoid, gradient, hyp3, march, openness, packMaskAsset, smin, ssub, surfaceNets } from './lib/sdf-mesh.mjs';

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

// ---------------------------------------------------------------- decay features
// Mirrored model space: the wearer's left eye is at -x. Keep in sync with src/passes/mummyMath.ts (mummyAsset.test.ts checks the header).
const FEATURES = {
  /** The bulging glowing eyeball (wearer's left): centre, radius, socket carve radius, gaze (model). */
  eye: { centre: [-3.15, 2.62, 3.85], radius: 1.5, socket: 2.0, gaze: [0.04, -0.03, 1] },
  /** The other eye: a deep dark slit (ellipsoid carve). */
  slit: { centre: [3.15, 2.62, 4.3], radii: [1.45, 0.3, 1.1] },
  /** The gaping mouth cavity (ellipsoid carve, always open). */
  mouth: { centre: [0, -4.3, 4.5], radii: [2.3, 1.3, 2.5] },
  /** The collapsed nose: the tip cut off, a pear-shaped cavity into the skull. */
  noseCut: { centre: [0, -0.9, 8.3], radii: [1.7, 2.2, 1.9] },
  nose: { centre: [0, -1.35, 6.3], radii: [0.55, 1.1, 1.4], spread: 0.3 },
  /** Sunken cheeks under the cheekbones (both sides, mirrored). */
  cheek: { centre: [3.7, -2.4, 5.9], radii: [1.7, 1.4, 1.2] },
};
const ell = (x, y, z, c, r) => ellipsoid(x, y, z, c[0], c[1], c[2], r[0], r[1], r[2]);
/** All the carved openings and hollows of the decayed face. */
function carves(x, y, z) {
  const F = FEATURES;
  let c = ell(x, y, z, F.mouth.centre, F.mouth.radii);
  c = Math.min(c, ell(x, y, z, F.slit.centre, F.slit.radii));
  c = Math.min(c, hyp3(x - F.eye.centre[0], y - F.eye.centre[1], z - F.eye.centre[2]) - F.eye.socket);
  const nc = F.nose.centre, s = F.nose.spread;
  c = Math.min(c, smin(ell(x, y, z, [nc[0] - s, nc[1], nc[2]], F.nose.radii), ell(x, y, z, [nc[0] + s, nc[1], nc[2]], F.nose.radii), 0.4));
  return c;
}

// ---------------------------------------------------------------- head
/** Cranium (crown ~14.8 cm above the origin, covering hair and ears), jaw, neck stub; the face front blended in; the decay carved. */
function head(x, y, z) {
  const cran = ellipsoid(x, y, z, 0, 4.2, -4.6, 8.6, 10.6, 9.6);
  const jaw = ellipsoid(x, y, z, 0, -4.8, -1.9, 6.7, 6.0, 7.0);
  let d = smin(cran, jaw, 2.5);
  d = smin(d, faceSolid(x, y, z), 1.2);
  // anatomical neck behind the jaw, slightly wider toward the collar, running
  // down past the collar line (the shader tucks it under the shirt)
  d = smin(d, neck(x, y, z), 1.0);
  if (z > 0) {
    const F = FEATURES;
    d = ssub(d, ell(x, y, z, F.noseCut.centre, F.noseCut.radii), 0.8);
    d = ssub(d, ell(Math.abs(x), y, z, F.cheek.centre, F.cheek.radii), 1.0);
    d = ssub(d, carves(x, y, z), 0.3);
  }
  return d;
}

/**
 * Neck: NECK_TOP .. NECK_BOTTOM (centres, cm), elliptical cross-section, half-width wx, half-depth
 * wz (top, bottom), flaring below flare[0] (sternocleidomastoid / trapezius slopes) to the bottom
 * values by flare[1]; it grows into a shoulder yoke (an ellipsoid: centre, radii), so the bandaged
 * base spreads over the collar and the shoulder tops (the shader clips it at the shirt's neckline,
 * src/passes/neckBase.ts, and hangs it upright from the neck pivot).
 */
const NECK = { top: [0, -6.5, -4.4], bottom: [0, -24.0, -2.8], wx: [5.9, 10.2], wz: [5.0, 6.6], flare: [-10.5, -18.5] };
const YOKE = { centre: [0, -23.2, -3.4], radii: [15.5, 5.6, 8.2], k: 2.6 };
function neck(x, y, z) {
  const [t0, t1] = [NECK.top, NECK.bottom];
  const t = clamp((t0[1] - y) / (t0[1] - t1[1]), 0, 1);
  const cz = t0[2] + (t1[2] - t0[2]) * t;
  const f = clamp((NECK.flare[0] - y) / (NECK.flare[0] - NECK.flare[1]), 0, 1);
  const fs = f * f * (3 - 2 * f);
  const wx = NECK.wx[0] + (NECK.wx[1] - NECK.wx[0]) * fs, wz = NECK.wz[0] + (NECK.wz[1] - NECK.wz[0]) * fs;
  // ellipse distance (scaled, conservative), capped at both ends
  const k = Math.min(wx, wz);
  const r = (Math.hypot(x / wx, (z - cz) / wz) - 1) * k;
  const cap = Math.max(y - t0[1], t1[1] - y);
  const yoke = ellipsoid(x, y, z, ...YOKE.centre, ...YOKE.radii);
  return Math.max(smin(r * 0.85, yoke, YOKE.k), cap);
}

const H = 0.3;
const raw = surfaceNets(head, [-16.2, -24.6, -15.6], [16.2, 16.4, 9.9], H);
{
  // The base below the collar is always clipped (under the shirt): drop the yoke's underside and its far bottom.
  const P = raw.pos, N = raw.nor, keep = [];
  const hidden = (v) => P[v * 3 + 1] < -21.5 || (P[v * 3 + 1] < -17 && N[v * 3 + 1] < -0.3);
  for (let t = 0; t < raw.tris.length; t += 3) {
    const a = raw.tris[t], b = raw.tris[t + 1], c = raw.tris[t + 2];
    if (!(hidden(a) && hidden(b) && hidden(c))) keep.push(a, b, c);
  }
  const remap = new Int32Array(P.length / 3).fill(-1);
  const pos = [], nor = [];
  raw.tris = keep.map((v) => {
    if (remap[v] < 0) {
      remap[v] = pos.length / 3;
      pos.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
      nor.push(N[v * 3], N[v * 3 + 1], N[v * 3 + 2]);
    }
    return remap[v];
  });
  raw.pos = new Float32Array(pos);
  raw.nor = new Float32Array(nor);
  console.log('base cull', P.length / 3, '->', pos.length / 3);
}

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
const BIND_FULL = 2.1, BIND_ZERO = 4.0; // the carved hollows sit up to ~2 cm from the landmarks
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


/** Binding of a rigid part attached at `at` (full weight, the lip side of `at`). */
function bindRigid(at) {
  const b = bind(at[0], at[1], at[2]);
  const s = b.weights.reduce((a, c) => a + c, 0);
  if (!(s > 0)) throw new Error(`rigid part at ${at} is not near the face`);
  return { joints: b.joints, weights: b.weights.map((w) => w / s) };
}

let seedState = 0x6d756d79;
const rnd = () => {
  seedState = (seedState + 0x6d2b79f5) | 0;
  let t = Math.imul(seedState ^ (seedState >>> 15), 1 | seedState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const norm = (v) => { const l = hyp3(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const crossV = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// ---------------------------------------------------------------- loose flaps
/**
 * Torn strip ends lifting off the head outline: each a ribbon rooted just
 * under the wrap surface (found by a ray toward the head axis at angle th
 * around y, height y), running out along the surface normal and drooping
 * under its own weight (droop), curling sideways (curl), twisted a little.
 */
const FLAPS = [
  { th: -1.5, y: 4.4, L: 5.0, out: 0.35, droop: 0.9, curl: 0.1, width: 2.6 },
  { th: 1.62, y: 7.4, L: 4.2, out: 0.8, droop: 0.25, curl: -0.25, width: 2.2 },
  { th: 0.35, y: 13.2, L: 3.6, out: 0.9, droop: -0.1, curl: 0.35, width: 2.0 },
  { th: 1.35, y: -3.6, L: 3.4, out: 0.6, droop: 0.75, curl: 0.15, width: 1.9 },
  { th: -2.2, y: 9.5, L: 3.4, out: 0.8, droop: 0.4, curl: -0.2, width: 2.2 },
  { th: -1.25, y: -1.2, L: 3.0, out: 0.55, droop: 0.85, curl: -0.1, width: 1.7 },
  { th: 2.35, y: 1.5, L: 3.0, out: 0.7, droop: 0.6, curl: 0.25, width: 2.0 },
];
const ALONG = 22, ACROSS = 6;
function flapMesh(fl) {
  const o = [Math.sin(fl.th) * 30, fl.y, -4 + Math.cos(fl.th) * 30];
  const dir = norm([-o[0], 0, -o[2] - 4]);
  const hit = march(head, o, dir, 40);
  if (!hit) throw new Error('flap root not found');
  const nrm = norm(gradient(head, hit[0], hit[1], hit[2], 0.02));
  const side = norm(crossV([0, 1, 0], nrm));
  const at = (s) => {
    const k = fl.L * s;
    return [0, 1, 2].map((c) => hit[c] - nrm[c] * 0.35 + nrm[c] * (k * fl.out + 0.35 * Math.min(s * 6, 1)) - [0, 1, 0][c] * fl.droop * k * s + side[c] * fl.curl * k * s
      + (c === 1 ? fl.L * (1 - fl.out) * 0.0 : 0));
  };
  const pos = [], nor = [], uv = [], tris = [];
  for (let a = 0; a <= ALONG; a++) {
    const s = a / ALONG;
    const p = at(s), p2 = at(Math.min(s + 0.01, 1)), p1 = at(Math.max(s - 0.01, 0));
    const tan = norm([p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]]);
    // width lies across the path, facing the camera / outward half way
    const face = norm([nrm[0], nrm[1], nrm[2] + 1.4]);
    let wd = norm(crossV(tan, face));
    const tw = 0.5 * Math.sin(s * 2.7 + fl.th);
    const bn = norm(crossV(wd, tan));
    wd = norm([0, 1, 2].map((c) => wd[c] * Math.cos(tw) + bn[c] * Math.sin(tw)));
    let n = norm(crossV(wd, tan));
    if (n[0] * nrm[0] + n[1] * nrm[1] + (n[2] + 0.5) * (nrm[2] + 0.5) < 0) n = n.map((c) => -c);
    const wHalf = (fl.width / 2) * (1 - 0.25 * s);
    for (let b = 0; b <= ACROSS; b++) {
      const u = b / ACROSS, k = (u - 0.5) * 2;
      // a soft cupped cross-section with a ripple along it
      const bulge = 0.18 * (1 - k * k) + 0.08 * Math.sin(s * 9 + k * 2);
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
  orient(pos, nor, tris);
  return { pos, nor, uv, tris };
}
/** Orients triangles CCW toward the stored normals. */
function orient(pos, nor, tris) {
  for (let t = 0; t < tris.length; t += 3) {
    const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]];
    const e1 = [0, 1, 2].map((k) => pos[b * 3 + k] - pos[a * 3 + k]), e2 = [0, 1, 2].map((k) => pos[c * 3 + k] - pos[a * 3 + k]);
    const cr = crossV(e1, e2);
    const nx = nor[a * 3] + nor[b * 3] + nor[c * 3], ny = nor[a * 3 + 1] + nor[b * 3 + 1] + nor[c * 3 + 1], nz = nor[a * 3 + 2] + nor[b * 3 + 2] + nor[c * 3 + 2];
    if (cr[0] * nx + cr[1] * ny + cr[2] * nz < 0) { tris[t + 1] = c; tris[t + 2] = b; }
  }
}

// ---------------------------------------------------------------- eyeball
const EYE_LANDMARKS = [263, 362, 386, 374];
function eyeMesh() {
  const { centre: c, radius: r } = FEATURES.eye;
  const LAT = 30, LON = 44;
  const pos = [], nor = [], uv = [], tris = [];
  for (let i = 0; i <= LAT; i++) {
    const th = (i / LAT) * Math.PI;
    for (let j = 0; j <= LON; j++) {
      const ph = (j / LON) * 2 * Math.PI;
      const n = [Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th)]; // pole at +z (the front)
      pos.push(c[0] + n[0] * r, c[1] + n[1] * r, c[2] + n[2] * r);
      nor.push(...n);
      uv.push(j / LON, i / LAT);
    }
  }
  const W = LON + 1;
  for (let i = 0; i < LAT; i++) for (let j = 0; j < LON; j++) {
    const v0 = i * W + j, v1 = v0 + 1, v2 = v0 + W, v3 = v2 + 1;
    if (i > 0) tris.push(v0, v2, v1);
    if (i < LAT - 1) tris.push(v1, v2, v3);
  }
  orient(pos, nor, tris);
  return { pos, nor, uv, tris };
}

// ---------------------------------------------------------------- rotten teeth
/** Front surface z of the (uncarved) wrap at (x, y). */
const frontZ = (x, y) => heightAt(x, y) + FACE_OFFSET;
/**
 * One long uneven tooth: a tapered, slightly curved, lumpy prism from its
 * root (buried in the gum) toward its tip along `down` (-1 upper, +1 lower);
 * broken teeth end in a jagged flat break. uv = (tooth seed, along root 0 .. tip 1).
 */
function toothMesh(root, down, L, w, dpt, broken, seed, lean) {
  const RINGS = 8, AROUND = 10;
  const pos = [], nor = [], uv = [], tris = [];
  const jag = Array.from({ length: AROUND }, () => rnd());
  for (let r = 0; r <= RINGS; r++) {
    const t = r / RINGS;
    const cx = root[0] + lean * L * t * t, cy = root[1] + down * L * t, cz = root[2] - 0.12 * L * t * t;
    const taper = broken ? 1 - 0.3 * t : 1 - 0.78 * Math.pow(t, 1.6);
    for (let k = 0; k <= AROUND; k++) {
      const a = (k / AROUND) * 2 * Math.PI;
      const lump = 1 + 0.08 * Math.sin(a * 3 + seed * 17) * Math.sin(t * 5 + seed * 3);
      const hx = (w / 2) * taper * lump, hz = (dpt / 2) * taper * lump;
      let y = cy;
      if (r === RINGS && broken) y -= down * L * 0.22 * jag[k % AROUND];
      pos.push(cx + Math.cos(a) * hx, y, cz + Math.sin(a) * hz);
      const n = norm([Math.cos(a) / hx, 0.15 * -down, Math.sin(a) / hz]);
      nor.push(...n);
      uv.push(seed, t);
    }
  }
  const W = AROUND + 1;
  for (let r = 0; r < RINGS; r++) for (let k = 0; k < AROUND; k++) {
    const v0 = r * W + k, v1 = v0 + 1, v2 = v0 + W, v3 = v2 + 1;
    tris.push(v0, v2, v1, v1, v2, v3);
  }
  // tip cap
  const last = RINGS * W;
  const tc = pos.length / 3;
  let sx = 0, sy = 0, sz = 0;
  for (let k = 0; k < AROUND; k++) { sx += pos[(last + k) * 3]; sy += pos[(last + k) * 3 + 1]; sz += pos[(last + k) * 3 + 2]; }
  pos.push(sx / AROUND, sy / AROUND + down * (broken ? 0 : 0.05), sz / AROUND);
  nor.push(0, down, 0);
  uv.push(seed, 1);
  for (let k = 0; k < AROUND; k++) tris.push(last + k, tc, last + k + 1);
  orient(pos, nor, tris);
  return { pos, nor, uv, tris };
}
/** A row of teeth along the mouth: upper (down = -1) hangs from the top wall, lower stands on the bottom one. */
function teethRow(down) {
  const m = FEATURES.mouth;
  const yRoot = down < 0 ? m.centre[1] + m.radii[1] * 0.92 : m.centre[1] - m.radii[1] * 0.92;
  const out = [];
  const count = down < 0 ? 9 : 8;
  const half = m.radii[0] * 0.86;
  for (let i = 0; i < count; i++) {
    const f = (i + 0.5) / count;
    const x = -half + 2 * half * f + (rnd() - 0.5) * 0.18;
    if (rnd() < 0.16) continue; // missing tooth
    const edge = Math.sqrt(Math.max(1 - (x / m.radii[0]) ** 2, 0));
    const yr = m.centre[1] + (yRoot - m.centre[1]) * edge;
    const z = frontZ(x, yr) - (down < 0 ? 0.55 : 0.85) - 0.25 * (x / half) ** 2;
    const broken = rnd() < 0.3;
    const L = (down < 0 ? 1.45 : 1.15) * (0.7 + 0.65 * rnd()) * (broken ? 0.55 : 1);
    const w = 0.42 + 0.2 * rnd() - 0.1 * Math.abs(x / half);
    out.push({ mesh: toothMesh([x, yr - down * 0.35, z], down, L + 0.35, w, 0.36, broken, rnd(), (rnd() - 0.5) * 0.25), at: [x, yr + down * 0.1, z] });
  }
  return out;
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
  for (const i of raw.tris) allIdx.push(i);
  parts.push({ name: 'wrap', firstIndex: first, indexCount: raw.tris.length, textured: false, color: [0.91, 0.863, 0.753] });
}
/** Appends meshes as one part; `binding` gives each mesh's joints / weights (null: rigid with the head). */
function addPart(name, meshes, color, binding) {
  const first = allIdx.length;
  meshes.forEach((m, mi) => {
    const base = allPos.length / 3;
    allPos.push(...m.pos); allNor.push(...m.nor); allUv.push(...m.uv);
    const b = binding ? binding(mi) : null;
    for (let v = 0; v < m.pos.length / 3; v++) {
      joints.push(...(b ? b.joints : [0, 0, 0, 0]));
      weights.push(...(b ? b.weights : [0, 0, 0, 0]));
    }
    allIdx.push(...m.tris.map((i) => i + base));
  });
  parts.push({ name, firstIndex: first, indexCount: allIdx.length - first, textured: false, color });
}
addPart('loose', FLAPS.map(flapMesh), [0.91, 0.863, 0.753], null);
addPart('eye', [eyeMesh()], [0.788, 0.878, 0.353], () => ({ joints: EYE_LANDMARKS, weights: [0.25, 0.25, 0.25, 0.25] }));
for (const [name, down] of [['teethUpper', -1], ['teethLower', 1]]) {
  const row = teethRow(down);
  addPart(name, row.map((t) => t.mesh), [0.71, 0.604, 0.333], (i) => bindRigid(row[i].at));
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
  features: FEATURES,
  anchors: {
    eyeL: r3(CANON.eyeL),
    eyeR: r3([-CANON.eyeL[0], CANON.eyeL[1], CANON.eyeL[2]]),
    noseTip: r3(CANON.noseTip),
    mouth: r3(CANON.mouth),
    chin: r3(CANON.chin),
    jawHinge: [0, -1.5, -4.5],
    eyeGlow: r3(FEATURES.eye.centre),
  },
  rest: REST.map((v) => Math.round(v * 1000) / 1000),
};
writeFileSync(join(OUT, 'mummy.bin'), bin);
writeFileSync(join(OUT, 'mummy.json'), JSON.stringify(header) + '\n');
console.log(`wrap ${raw.pos.length / 3} verts, ${raw.tris.length / 3} tris (${bound} bound to the face); total ${n} verts, ${m / 3} tris, bin ${(bin.length / 1024).toFixed(0)} KiB, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log('bounds', header.bounds);
