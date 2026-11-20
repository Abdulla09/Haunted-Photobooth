// Original procedural jack-o'-lantern head, authored from scratch for this
// project (no external models, scans or textures): a signed distance field
// of a lumpy, leaning, squashed pumpkin with 11 uneven ribs and sharp
// grooves, a 2.5 cm wall, an aggressive carved face (slanted eyes with sharp
// inner points, a wide jagged grin with long upper fangs and lower teeth)
// cut through the front wall with bevelled outer edges into the closed
// hollow, and a thick gnarled, twisted stem curling up and back,
// polygonized with our surface-nets mesher (scripts/lib/sdf-mesh.mjs).
//
//   node scripts/build-procedural-pumpkin.mjs
//
// Writes (mask-asset layout, see src/passes/maskAsset.ts):
//   public/models/pumpkin.json   header (counts, byte layout, parts, bounds, anchors)
//   public/models/pumpkin.bin    Float32 positions (cm), Float32 normals, Unorm16 UVs, Uint16 indices
//
// Model space is MediaPipe's canonical face space (cm; +Y up, +Z out of the
// face, +X = the wearer's left), so the anchors land on the face with a fit
// close to identity: the eyes are carved over the canonical eyes, the nose
// over the nose, the mouth over the mouth.
// Two grids: the carved front (z > ZC) is meshed finer than the rest so the
// cut edges stay crisp; the two meshes overlap by OVERLAP cm (both lie on the
// same SDF surface, so the overlap is invisible) and their clip caps are dropped.
// Parts (one shared vertex buffer): shell (outer skin), interior (inner wall
// and the cut faces of the carving), stem.
// UV channel (no image texture): u = ambient openness 0..1 (SDF probes along
// the normal; 0 = occluded crevice / groove), v = wall coordinate by the
// vertex's own surface: skin 0..0.5 (0.5 x rim glow: 0.5 at the edge of a
// carved opening, 0 from RIM cm away), cut faces 0.5..1 (0.5 at the outer
// skin, 1 at the inner wall), inner wall 1; stem: 0.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clamp, cullHidden, ellipsoid, hyp2, march, mix, openness, packMaskAsset, roundCone, smax, smin, surfaceNets } from './lib/sdf-mesh.mjs';

const ROOT = join(import.meta.dirname, '..');
const OUT = join(ROOT, 'public', 'models');
const r3 = (p) => p.map((c) => Math.round(c * 1000) / 1000);

// ---------------------------------------------------------------- noise
function hash3(i, j, k) {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 1440662683)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** Smooth value noise 0..1. */
function vnoise(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
  const fx = x - i, fy = y - j, fz = z - k;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
  const l = (a, b, t) => a + (b - a) * t;
  const c = (di, dj, dk) => hash3(i + di, j + dj, k + dk);
  return l(
    l(l(c(0, 0, 0), c(1, 0, 0), ux), l(c(0, 1, 0), c(1, 1, 0), ux), uy),
    l(l(c(0, 0, 1), c(1, 0, 1), ux), l(c(0, 1, 1), c(1, 1, 1), ux), uy),
    uz,
  );
}

// ---------------------------------------------------------------- body
/** Body centre (canonical cm: a little below the eyes, behind them) and radii (~26 x 21 x 23 cm, squashed). */
const C = [0, -1.2, -3.6];
const R = [12.9, 10.6, 11.4];
/** Rib count, groove depth (fraction of the horizontal radius), wall thickness (cm). */
const RIBS = 11, GROOVE = 0.095, WALL = 2.5;
/** Dimples where the stem enters and at the blossom end: depth, radius (cm). */
const DIMPLE_TOP = [2.0, 3.6], DIMPLE_BOT = [1.2, 3.0];
/** Per-groove depth factors (uneven ribs). */
const GROOVE_VAR = Array.from({ length: RIBS }, (_, n) => 0.75 + 0.5 * hash3(n, 17, 3));

const warp = (t) => 0.09 * Math.sin(t + 0.8) + 0.05 * Math.sin(2 * t + 2.1) + 0.03 * Math.sin(3 * t + 0.4);
/** Lobe shape at azimuth theta (0 = front): radial factor. A rib is centred on the front. */
function lobes(theta) {
  // uneven rib widths: warp the azimuth
  const tw = theta + warp(theta) - warp(0); // the front rib stays centred
  const s = Math.sin((RIBS * tw) / 2 + Math.PI / 2);
  const u = Math.sqrt(s * s + 0.012) / Math.sqrt(1.012); // |s| with a hairline rounding in the crease
  const g = (1 - u) * (1 - u); // 1 in the crease (V-shaped, sharp), 0 mid-rib (round)
  const n = (((Math.round((RIBS * tw) / (2 * Math.PI) + 0.5) % RIBS) + RIBS) % RIBS);
  const bulge = 1 + 0.025 * Math.sin(3 * theta + 0.5) + 0.014 * Math.sin(5 * theta + 2.6);
  return bulge * (1 - GROOVE * GROOVE_VAR[n] * g);
}

/** Outer skin SDF (approximate, accurate near the surface). */
function outer(x, y, z) {
  // a lean: the top sits ~0.8 cm to the wearer's right and slightly back
  const lean = clamp((y - C[1]) / R[1], -1.2, 1.2);
  const px = x - C[0] + 0.8 * lean, py = y - C[1], pz = z - C[2] + 0.35 * lean;
  const rho = hyp2(px, pz);
  const m = lobes(Math.atan2(px, pz));
  // dimples: pull the surface toward the centre near the axis, top and bottom
  const top = clamp((py + 2) / 4, 0, 1), sTop = top * top * (3 - 2 * top);
  const dTop = DIMPLE_TOP[0] * Math.exp(-((rho / DIMPLE_TOP[1]) ** 2));
  const dBot = DIMPLE_BOT[0] * Math.exp(-((rho / DIMPLE_BOT[1]) ** 2));
  const qy = py + mix(-dBot, dTop, sTop);
  const ry = R[1] * (py < 0 ? 0.95 : 1.0); // flatter where it sits
  const d = ellipsoid(px / m, qy, pz / m, 0, 0, 0, R[0], ry, R[2]) * m;
  // lumps: broad, low bumps
  const lump = 0.5 * (vnoise(x * 0.17 + 3.1, y * 0.17, z * 0.17) - 0.5) + 0.2 * (vnoise(x * 0.42, y * 0.42 + 5.3, z * 0.42) - 0.5);
  // ... mostly kept off the carved face so the eye holes stay level and symmetric
  const faceZone = clamp((pz / R[2] - 0.45) / 0.3, 0, 1) * (1 - clamp((Math.abs(py) - 7) / 3, 0, 1));
  return d + lump * (1 - 0.85 * faceZone);
}

// ---------------------------------------------------------------- carving
/** 2-D signed distance to a simple polygon (negative inside; any winding, may be concave). */
function poly2(px, py, P) {
  let d = Infinity, s = 1;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const [ax, ay] = P[j], [bx, by] = P[i];
    const ex = bx - ax, ey = by - ay, wx = px - ax, wy = py - ay;
    const t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey), 0, 1);
    d = Math.min(d, hyp2(wx - ex * t, wy - ey * t));
    const c1 = py >= ay, c2 = py < by, c3 = ex * wy > ey * wx;
    if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s = -s;
  }
  return s * d;
}
/** Area centroid of a polygon. */
function centroid(P) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const k = P[j][0] * P[i][1] - P[i][0] * P[j][1];
    a += k; cx += (P[j][0] + P[i][0]) * k; cy += (P[j][1] + P[i][1]) * k;
  }
  return [cx / (3 * a), cy / (3 * a)];
}
const moveTo = (P, [tx, ty]) => { const [cx, cy] = centroid(P); return P.map(([x, y]) => [x - cx + tx, y - cy + ty]); };
/**
 * Eyes (the wearer's left on +x): an angry slanted blade: a sharp inner point
 * low by the nose, the top edge rising outward like a frown, a notch in the
 * lower lid. The centroid sits where the old eye holes were (over the eyes).
 */
const EYE_L = moveTo([[0, 0.55], [2.6, 2.35], [5.0, 3.85], [5.55, 2.6], [4.95, 1.2], [3.7, 0.15], [2.75, 0.75], [1.7, -0.05]], [3.55, 2.62]);
const EYE_R = EYE_L.map(([x, y]) => [-x, y]).reverse();
/** Nose: a small jagged triangle. */
const NOSE = [[-1.15, -1.75], [-0.3, -1.45], [0.25, -1.9], [1.15, -1.6], [0.1, 0.35]];
/** Mouth: between an upper and a lower parabola meeting in sharp upturned corners (a grin). */
const MOUTH_HI = (x) => -2.95 + 0.055 * x * x;
const MOUTH_LO = (x) => -7.35 + 0.14 * x * x;
/** Fangs left in the wall: [centre x, half width, length, tip lean] hanging from the upper lip / rising from the lower. */
const FANGS_UP = [[-1.5, 0.85, 2.9, 0.22], [1.5, 0.85, 2.9, -0.22], [-4.1, 0.72, 1.95, 0.15], [4.1, 0.72, 1.95, -0.15]];
const TEETH_LO = [[0, 0.75, 1.6, 0], [-2.8, 0.7, 1.75, -0.1], [2.8, 0.7, 1.75, 0.1], [-5.1, 0.5, 1.0, 0], [5.1, 0.5, 1.0, 0]];
const fangTri = ([cx, hw, len, lean], lip, dir) => {
  const y0 = lip(cx);
  return [[cx - hw, lip(cx - hw) + 0.9 * dir], [cx + hw, lip(cx + hw) + 0.9 * dir], [cx + lean, y0 - len * dir]];
};
const FANG_TRIS = [...FANGS_UP.map((f) => fangTri(f, MOUTH_HI, 1)), ...TEETH_LO.map((f) => fangTri(f, MOUTH_LO, -1))];
function mouth2(x, y) {
  let d = Math.max((y - MOUTH_HI(x)) / hyp2(1, 0.11 * x), (MOUTH_LO(x) - y) / hyp2(1, 0.28 * x));
  for (const T of FANG_TRIS) d = Math.max(d, -poly2(x, y, T));
  return d;
}
/** 2-D distance to the face openings (negative inside a hole). */
const face2 = (x, y) => Math.min(poly2(x, y, EYE_L), poly2(x, y, EYE_R), poly2(x, y, NOSE), mouth2(x, y));
/** Bevel: the openings widen by BEVEL cm over the outer CHAMFER fraction of the wall. */
const BEVEL = 0.5, CHAMFER = 0.42;
/** The carving: the face outline extruded along z through the front wall only, chamfered at the skin. */
function carve(x, y, z, o = outer(x, y, z)) {
  const s = clamp((o / WALL + CHAMFER) / CHAMFER, 0, 1);
  return Math.max(face2(x, y) - BEVEL * s, C[2] + 1.5 - z);
}
const CARVE_K = 0.16; // rounds the knife edges a little (and keeps them clean at the grid size)
/** Wall between the outer skin and the inner cavity, minus the carving. */
function shell(x, y, z) {
  const o = outer(x, y, z);
  return smax(Math.max(o, -(o + WALL)), -carve(x, y, z, o), CARVE_K);
}

// ---------------------------------------------------------------- stem
/** Stem centreline: up out of the top dimple, thick, curving up and back and a little to the wearer's left. [x, y, z, r]. */
const STEM = [
  [0, 6.8, -3.7, 2.05], [0.25, 8.7, -3.85, 1.75], [0.7, 10.4, -4.4, 1.5], [1.25, 11.8, -5.4, 1.3],
  [1.75, 12.8, -6.7, 1.12], [2.0, 13.25, -8.1, 0.95], [2.05, 13.2, -9.2, 0.82],
];
const STEM_LEN = [0];
for (let i = 1; i < STEM.length; i++) {
  const a = STEM[i - 1], b = STEM[i];
  STEM_LEN.push(STEM_LEN[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
}
function stem(x, y, z) {
  let d = Infinity, best = Infinity, bs = 0, bi = 0, bt = 0;
  for (let i = 0; i < STEM.length - 1; i++) {
    const a = STEM[i], b = STEM[i + 1];
    const di = roundCone(x, y, z, a, b, a[3], b[3]);
    d = smin(d, di, 0.4);
    if (di < best) {
      const ex = b[0] - a[0], ey = b[1] - a[1], ez = b[2] - a[2];
      bt = clamp(((x - a[0]) * ex + (y - a[1]) * ey + (z - a[2]) * ez) / (ex * ex + ey * ey + ez * ez), 0, 1);
      best = di; bi = i; bs = STEM_LEN[i] + bt * (STEM_LEN[i + 1] - STEM_LEN[i]);
    }
  }
  // flared foot where it grows out of the flesh
  d = smin(d, roundCone(x, y, z, [0, 7.4, -3.7], [0.1, 8.8, -3.8], 2.7, 1.8), 0.7);
  // twisted angular ridges around the local axis, fading out at the cut tip
  const a = STEM[bi], b = STEM[bi + 1];
  let ax = b[0] - a[0], ay = b[1] - a[1], az = b[2] - a[2];
  const al = Math.hypot(ax, ay, az); ax /= al; ay /= al; az /= al;
  const ox = x - (a[0] + (b[0] - a[0]) * bt), oy = y - (a[1] + (b[1] - a[1]) * bt), oz = z - (a[2] + (b[2] - a[2]) * bt);
  // frame: e1 = axis x X, e2 = axis x e1
  let e1x = 0, e1y = az, e1z = -ay;
  const e1l = Math.hypot(e1y, e1z) || 1; e1y /= e1l; e1z /= e1l;
  const e2x = ay * e1z - az * e1y, e2y = az * e1x - ax * e1z, e2z = ax * e1y - ay * e1x;
  const ang = Math.atan2(ox * e2x + oy * e2y + oz * e2z, ox * e1x + oy * e1y + oz * e1z);
  const fade = clamp((STEM_LEN[STEM_LEN.length - 1] - bs) / 1.5, 0, 1);
  const ridge = Math.abs(Math.cos(3.5 * ang + 0.55 * bs)); // 7 ridges, twisting along the stem
  d += fade * (0.22 * (0.5 - ridge) + 0.3 * (vnoise(x * 0.9, y * 0.9 + 11, z * 0.9) - 0.5));
  // a flat, slightly slanted cut at the tip
  const end = STEM[STEM.length - 1];
  return Math.max(d, (z - end[2]) * -0.94 + (y - end[1]) * 0.34 - 0.15);
}

const scene = (x, y, z) => Math.min(shell(x, y, z), stem(x, y, z));

// ---------------------------------------------------------------- mesh
const t0 = Date.now();
/** Fine grid for the carved front (z > ZC), coarse for the rest; OVERLAP cm shared. */
const ZC = 0.4, OVERLAP = 0.6, H_FINE = 0.29, H_COARSE = 0.55, H_STEM = 0.24;
const BMIN = [-14.8, -13.0, -16.6], BMAX = [14.8, 11.0, 10.0];

/** Drops the flat caps a clipping plane z = zp leaves on a mesh. */
function dropCaps(m, zp) {
  const P = m.pos;
  const keep = [];
  for (let t = 0; t < m.tris.length; t += 3) {
    const a = m.tris[t], b = m.tris[t + 1], c = m.tris[t + 2];
    const onPlane = [a, b, c].every((v) => Math.abs(P[v * 3 + 2] - zp) < 0.03);
    if (onPlane) {
      const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], wx = P[c * 3] - P[a * 3], wy = P[c * 3 + 1] - P[a * 3 + 1];
      if (Math.abs(ux * wy - uy * wx) > 1e-9) continue;
    }
    keep.push(a, b, c);
  }
  return { ...m, tris: keep };
}
/**
 * Re-orients triangles CCW against the SDF gradient at their centroid (the
 * mesher orients by the averaged vertex normals, which can flip a triangle
 * straddling a sharp knife edge; a flipped one would render as a dark back face).
 */
function orient(m, f) {
  const P = m.pos, T = m.tris;
  let flipped = 0;
  for (let t = 0; t < T.length; t += 3) {
    const a = T[t] * 3, b = T[t + 1] * 3, c = T[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const wx = P[c] - P[a], wy = P[c + 1] - P[a + 1], wz = P[c + 2] - P[a + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const cx = (P[a] + P[b] + P[c]) / 3, cy = (P[a + 1] + P[b + 1] + P[c + 1]) / 3, cz = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
    const e = 0.02;
    const gx = f(cx + e, cy, cz) - f(cx - e, cy, cz), gy = f(cx, cy + e, cz) - f(cx, cy - e, cz), gz = f(cx, cy, cz + e) - f(cx, cy, cz - e);
    if (nx * gx + ny * gy + nz * gz < 0) {
      const s = T[t + 1]; T[t + 1] = T[t + 2]; T[t + 2] = s;
      flipped++;
    }
  }
  return flipped;
}
/** Concatenates meshes (positions, normals, triangles). */
function merge(...ms) {
  const pos = [], nor = [], tris = [];
  for (const m of ms) {
    const base = pos.length / 3;
    for (let i = 0; i < m.pos.length; i++) { pos.push(m.pos[i]); nor.push(m.nor[i]); }
    for (const v of m.tris) tris.push(v + base);
  }
  return { pos: new Float32Array(pos), nor: new Float32Array(nor), tris };
}
const rawFine = dropCaps(surfaceNets((x, y, z) => Math.max(shell(x, y, z), ZC - z), [BMIN[0], BMIN[1], ZC - 1], BMAX, H_FINE), ZC);
const rawCoarse = dropCaps(surfaceNets((x, y, z) => Math.max(shell(x, y, z), z - (ZC + OVERLAP)), BMIN, [BMAX[0], BMAX[1], ZC + OVERLAP + 1], H_COARSE), ZC + OVERLAP);
const rawShell = merge(rawFine, rawCoarse);
console.log('re-oriented', orient(rawShell, shell), 'shell triangles');
const rawStem = cullHidden(surfaceNets(stem, [-3.4, 4.0, -11.6], [5.4, 15.6, -0.4], H_STEM), outer); // also drops any of the foot inside the hollow

/** Which surface of the wall a point lies on: 'shell' (outer skin), 'cut' (carving) or 'inner'. */
function surfaceKind(x, y, z) {
  const o = outer(x, y, z);
  const dOut = Math.abs(o), dIn = Math.abs(o + WALL), dCut = Math.abs(carve(x, y, z, o));
  if (dOut <= dIn && dOut <= dCut) return 'shell';
  return dCut < dIn ? 'cut' : 'inner';
}

const allPos = [], allNor = [], allUv = [], allIdx = [], parts = [], stats = [];
let vbase = 0;
/** Appends the triangles of `m` (a subset given by `tris`) as one part with its own vertices. */
function addPart(name, m, tris, uvOf, color) {
  const remap = new Map();
  const first = allIdx.length;
  for (const v of tris) {
    let k = remap.get(v);
    if (k === undefined) {
      k = vbase + remap.size;
      remap.set(v, k);
      const x = m.pos[v * 3], y = m.pos[v * 3 + 1], z = m.pos[v * 3 + 2];
      const nx = m.nor[v * 3], ny = m.nor[v * 3 + 1], nz = m.nor[v * 3 + 2];
      allPos.push(x, y, z);
      allNor.push(nx, ny, nz);
      allUv.push(openness(scene, x, y, z, nx, ny, nz), uvOf(x, y, z));
    }
    allIdx.push(k);
  }
  vbase += remap.size;
  parts.push({ name, firstIndex: first, indexCount: tris.length, textured: false, color });
  stats.push(`${name}: ${remap.size} verts, ${tris.length / 3} tris`);
}

const shellTris = [], innerTris = [];
for (let t = 0; t < rawShell.tris.length; t += 3) {
  const a = rawShell.tris[t], b = rawShell.tris[t + 1], c = rawShell.tris[t + 2];
  const P = rawShell.pos;
  const cx = (P[a * 3] + P[b * 3] + P[c * 3]) / 3, cy = (P[a * 3 + 1] + P[b * 3 + 1] + P[c * 3 + 1]) / 3, cz = (P[a * 3 + 2] + P[b * 3 + 2] + P[c * 3 + 2]) / 3;
  (surfaceKind(cx, cy, cz) === 'shell' ? shellTris : innerTris).push(a, b, c);
}
/** Rim glow reach on the outer skin around the openings, cm. */
const RIM = 2.2;
/**
 * Wall coordinate per vertex (by the vertex's own surface, so a triangle
 * straddling the knife edge blends instead of making a sawtooth): skin
 * 0..0.5 (0.5 * rim glow), cut faces 0.5..1 (depth through the wall), inner wall 1.
 */
function wallOf(x, y, z) {
  const kind = surfaceKind(x, y, z);
  if (kind === 'inner') return 1;
  if (kind === 'cut') return 0.5 + 0.5 * clamp(-outer(x, y, z) / WALL, 0, 1);
  return z < C[2] + 2 ? 0 : 0.5 * (1 - clamp((face2(x, y) - BEVEL) / RIM, 0, 1));
}
const srgb = (hex) => [0, 2, 4].map((i) => Math.round((parseInt(hex.slice(1 + i, 3 + i), 16) / 255) * 1000) / 1000);
addPart('shell', rawShell, shellTris, wallOf, srgb('#D9531A'));
addPart('interior', rawShell, innerTris, wallOf, srgb('#F2B860'));
addPart('stem', rawStem, rawStem.tris, () => 0, srgb('#4A3F22'));
if (vbase >= 65536) throw new Error(`too many vertices for uint16 indices: ${vbase}`);

// ---------------------------------------------------------------- anchors
const front = (x, y) => {
  const hit = march(outer, [x, y, 30], [0, 0, -1], 40);
  if (!hit) throw new Error(`no front surface at ${x}, ${y}`);
  return r3(hit);
};
/** The eye holes at the mean depth of the two (the lumpy skin is not exactly symmetric; keeps the fit level). */
const eyeZ = (front(...centroid(EYE_L))[2] + front(...centroid(EYE_R))[2]) / 2;
const anchors = {
  eyeL: r3([...centroid(EYE_L), eyeZ]),
  eyeR: r3([...centroid(EYE_R), eyeZ]),
  noseTip: front(...centroid(NOSE)),
  /** The middle of the grin. */
  mouth: front(0, (MOUTH_HI(0) + MOUTH_LO(0)) / 2),
  /** The front of the shell at the canonical chin height. */
  chin: front(0, -9.4),
  /** No moving jaw: the body centre (unused). */
  jawHinge: r3(C),
};

// ---------------------------------------------------------------- write
const n = vbase, m = allIdx.length;
const bmin = [Infinity, Infinity, Infinity], bmax = [-Infinity, -Infinity, -Infinity];
for (let v = 0; v < n; v++) for (let c = 0; c < 3; c++) { bmin[c] = Math.min(bmin[c], allPos[v * 3 + c]); bmax[c] = Math.max(bmax[c], allPos[v * 3 + c]); }
const { bin, layout } = packMaskAsset(allPos, allNor, allUv, allIdx);
const header = {
  version: 2,
  units: 'cm',
  note: "Original procedural jack-o'-lantern (SDF + surface nets, scripts/build-procedural-pumpkin.mjs) in canonical face space, +Y up, +Z front. No texture: uv.x = ambient openness 0..1; uv.y = wall coordinate (shell and interior): skin 0..0.5 (half the rim glow, 0.5 at the edge of an opening), cut faces 0.5..1 (outer skin .. inner wall), inner wall 1; stem: 0. Anchors: the carved features on the outer skin (chin: the skin at the canonical chin height); jawHinge unused (no moving jaw).",
  vertexCount: n,
  indexCount: m,
  indexType: 'uint16',
  uvType: 'unorm16',
  layout,
  parts,
  bounds: { min: r3(bmin), max: r3(bmax) },
  wall: WALL,
  candle: r3([0, C[1] - R[1] * 0.95 + WALL + 2.4, C[2] - 0.5]),
  anchors,
};
writeFileSync(join(OUT, 'pumpkin.bin'), bin);
writeFileSync(join(OUT, 'pumpkin.json'), JSON.stringify(header, null, 1) + '\n');
console.log(stats.join('\n'));
console.log(`total ${n} verts, ${m / 3} tris, bin ${(bin.length / 1024).toFixed(0)} KiB, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log('bounds', header.bounds, '\nanchors', anchors, '\ncandle', header.candle, '\neye', r3(centroid(EYE_L)));
