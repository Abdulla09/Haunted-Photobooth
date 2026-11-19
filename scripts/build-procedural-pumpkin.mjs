// Original procedural jack-o'-lantern head, authored from scratch for this
// project (no external models, scans or textures): a signed distance field
// of a ribbed, slightly asymmetric squashed sphere with a ~1.8 cm wall, a
// carved face cut through the front wall into the hollow interior and a
// curled stem, polygonized with our surface-nets mesher (scripts/lib/sdf-mesh.mjs).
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
// over the nose, the mouth over the mouth line.
// Parts (one shared vertex buffer): shell (outer skin), interior (inner wall
// and the cut faces of the carving), stem.
// UV channel (no image texture): u = ambient openness 0..1 (SDF probes along
// the normal; 0 = occluded crevice), v = per part: shell: groove 0..1 (1 at
// the bottom of a groove between two ribs); interior: 1 on the cut faces of
// the carving, 0 on the inner wall; stem: 0.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clamp, cullHidden, ellipsoid, hyp2, hyp3, march, mix, openness, packMaskAsset, roundCone, smax, smin, surfaceNets } from './lib/sdf-mesh.mjs';

const ROOT = join(import.meta.dirname, '..');
const OUT = join(ROOT, 'public', 'models');
const r3 = (p) => p.map((c) => Math.round(c * 1000) / 1000);

// ---------------------------------------------------------------- body
/** Body centre (canonical cm: a little below the eyes, behind them) and radii (26 x 22 x 23 cm). */
const C = [0, -1.0, -3.6];
const R = [12.75, 10.9, 11.4];
/** Rib count, groove depth (fraction of the horizontal radius), wall thickness (cm). */
const RIBS = 9, GROOVE = 0.055, WALL = 1.8;
/** Dimples where the stem enters and at the blossom end: depth, radius (cm). */
const DIMPLE_TOP = [1.7, 3.4], DIMPLE_BOT = [1.1, 3.0];

/** Lobe shape at azimuth theta (0 = front): [radial factor, groove 0..1]. A rib is centred on the front. */
function lobes(theta) {
  // uneven rib widths and bulges: slight asymmetry
  const tw = theta + 0.07 * Math.sin(theta + 0.8) + 0.035 * Math.sin(2 * theta + 2.1);
  const u = Math.abs(Math.sin((RIBS * tw) / 2 + Math.PI / 2));
  const g = (1 - u) * (1 - u); // 1 in the crease, 0 mid-rib; V-shaped crease, round ribs
  const bulge = 1 + 0.022 * Math.sin(3 * theta + 0.5) + 0.012 * Math.sin(5 * theta + 2.6);
  return [bulge * (1 - GROOVE * g), g];
}

/** Outer skin SDF (approximate, accurate near the surface). */
function outer(x, y, z) {
  const px = x - C[0], py = y - C[1], pz = z - C[2];
  const rho = hyp2(px, pz);
  const [m] = lobes(Math.atan2(px, pz));
  // dimples: pull the surface toward the centre near the axis, top and bottom
  const top = clamp((py + 2) / 4, 0, 1), sTop = top * top * (3 - 2 * top);
  const dTop = DIMPLE_TOP[0] * Math.exp(-((rho / DIMPLE_TOP[1]) ** 2));
  const dBot = DIMPLE_BOT[0] * Math.exp(-((rho / DIMPLE_BOT[1]) ** 2));
  const qy = py + mix(-dBot, dTop, sTop);
  // a slight lean: the top sits 0.4 cm to the wearer's right, the body is a bit fuller low
  const lean = -0.4 * clamp(py / R[1], -1, 1);
  const ry = R[1] * (py < 0 ? 0.98 : 1.0);
  return ellipsoid(px / m - lean, qy, pz / m, 0, 0, 0, R[0], ry, R[2]) * m;
}

// ---------------------------------------------------------------- carving
/** 2-D distance to a segment. */
function seg2(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0, 1);
  return hyp2(px - ax - dx * t, py - ay - dy * t);
}
/** 2-D signed distance to a triangle (negative inside). */
function tri2(px, py, T) {
  const [[ax, ay], [bx, by], [cx, cy]] = T;
  const d = Math.min(seg2(px, py, ax, ay, bx, by), seg2(px, py, bx, by, cx, cy), seg2(px, py, cx, cy, ax, ay));
  const e = (x0, y0, x1, y1) => (x1 - x0) * (py - y0) - (y1 - y0) * (px - x0);
  const s0 = e(ax, ay, bx, by), s1 = e(bx, by, cx, cy), s2 = e(cx, cy, ax, ay);
  const inside = (s0 >= 0 && s1 >= 0 && s2 >= 0) || (s0 <= 0 && s1 <= 0 && s2 <= 0);
  return inside ? -d : d;
}
/** Eye triangles (the wearer's left on +x): flat-ish base slanting up outward, apex leaning in (a mean look). */
const EYE_L = [[1.15, 1.05], [6.15, 1.5], [3.35, 5.45]];
const EYE_R = EYE_L.map(([x, y]) => [-x, y]);
const NOSE = [[-1.3, -2.0], [1.3, -2.0], [0, 0.25]];
/** Mouth: between an upper and a lower parabola, corners up (a grin). */
const MOUTH_HI = (x) => -3.2 + 0.05 * x * x;
const MOUTH_LO = (x) => -6.7 + 0.1 * x * x;
/** Square teeth left in the wall: [centre x, half width, height] hanging from the top / rising from the bottom edge. */
const TEETH_UP = [[-2.35, 0.85, 1.45], [2.35, 0.85, 1.45]];
const TEETH_LO = [[0, 1.0, 1.4], [-5.15, 0.6, 1.0], [5.15, 0.6, 1.0]];
function mouth2(x, y) {
  let d = Math.max((y - MOUTH_HI(x)) / hyp2(1, 0.1 * x), (MOUTH_LO(x) - y) / hyp2(1, 0.2 * x));
  for (const [cx, hw, h] of TEETH_UP) d = Math.max(d, -Math.max(Math.abs(x - cx) - hw, MOUTH_HI(cx) - h - y));
  for (const [cx, hw, h] of TEETH_LO) d = Math.max(d, -Math.max(Math.abs(x - cx) - hw, y - (MOUTH_LO(cx) + h)));
  return d;
}
/** The carving: the face outline extruded along z through the front wall only. */
function carve(x, y, z) {
  const d = Math.min(tri2(x, y, EYE_L), tri2(x, y, EYE_R), tri2(x, y, NOSE), mouth2(x, y));
  return Math.max(d, C[2] + 1.5 - z);
}
const CARVE_K = 0.22;
/** Wall between the outer skin and the inner cavity, minus the carving. */
function shell(x, y, z) {
  const o = outer(x, y, z);
  return smax(Math.max(o, -(o + WALL)), -carve(x, y, z), CARVE_K);
}

// ---------------------------------------------------------------- stem
/** Stem centreline: up out of the top dimple, bending to the wearer's left and curling over. [x, y, z, r]. */
const STEM = [
  [0, 7.2, -3.6, 1.75], [0.1, 9.4, -3.75, 1.45], [0.55, 11.3, -4.0, 1.22], [1.5, 12.7, -4.3, 1.02],
  [2.8, 13.25, -4.5, 0.86], [3.9, 12.7, -4.5, 0.72], [4.25, 11.75, -4.35, 0.6],
];
function stem(x, y, z) {
  let d = Infinity;
  for (let i = 0; i < STEM.length - 1; i++) {
    const a = STEM[i], b = STEM[i + 1];
    d = smin(d, roundCone(x, y, z, a, b, a[3], b[3]), 0.35);
  }
  // flared foot where it grows out of the flesh
  d = smin(d, roundCone(x, y, z, [0, 7.6, -3.6], [0, 9.0, -3.65], 2.35, 1.5), 0.6);
  // angular ridges along the lower stem (6 around the vertical axis), fading out toward the curl
  const fade = clamp((11.8 - y) / 3, 0, 1);
  d += 0.09 * fade * Math.cos(6 * Math.atan2(x - 0.2, z - C[2]));
  return d;
}

const scene = (x, y, z) => Math.min(shell(x, y, z), stem(x, y, z));

// ---------------------------------------------------------------- mesh
const t0 = Date.now();
const H_SHELL = 0.45, H_STEM = 0.22;
const rawShell = surfaceNets(shell, [-14.2, -12.6, -16.4], [14.2, 11.4, 9.4], H_SHELL);
const rawStem = cullHidden(surfaceNets(stem, [-3.2, 5.0, -7.0], [5.8, 14.8, -0.6], H_STEM), shell);

/** Which surface of the wall a point lies on: 'shell' (outer skin), 'cut' (carving) or 'inner'. */
function surfaceKind(x, y, z) {
  const o = outer(x, y, z);
  const dOut = Math.abs(o), dIn = Math.abs(o + WALL), dCut = Math.abs(carve(x, y, z));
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
const srgb = (hex) => [0, 2, 4].map((i) => Math.round((parseInt(hex.slice(1 + i, 3 + i), 16) / 255) * 1000) / 1000);
addPart('shell', rawShell, shellTris, (x, y, z) => lobes(Math.atan2(x - C[0], z - C[2]))[1], srgb('#F07A12'));
addPart('interior', rawShell, innerTris, (x, y, z) => (surfaceKind(x, y, z) === 'cut' ? 1 : 0), srgb('#F6A313'));
addPart('stem', rawStem, rawStem.tris, () => 0, srgb('#4B5B21'));
if (vbase >= 65536) throw new Error(`too many vertices for uint16 indices: ${vbase}`);

// ---------------------------------------------------------------- anchors
const front = (x, y) => {
  const hit = march(outer, [x, y, 30], [0, 0, -1], 40);
  if (!hit) throw new Error(`no front surface at ${x}, ${y}`);
  return r3(hit);
};
const centroid = (T) => [(T[0][0] + T[1][0] + T[2][0]) / 3, (T[0][1] + T[1][1] + T[2][1]) / 3];
// mouth: the middle of the opening above the centre lower tooth
const mouthY = (MOUTH_HI(0) + MOUTH_LO(0) + TEETH_LO[0][2]) / 2;
const anchors = {
  eyeL: front(...centroid(EYE_L)),
  eyeR: front(...centroid(EYE_R)),
  noseTip: front(...centroid(NOSE)),
  mouth: front(0, mouthY),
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
  note: "Original procedural jack-o'-lantern (SDF + surface nets, scripts/build-procedural-pumpkin.mjs) in canonical face space, +Y up, +Z front. No texture: uv.x = ambient openness 0..1; uv.y = shell: rib groove 0..1, interior: 1 on the carving's cut faces / 0 on the inner wall, stem: 0. Anchors: the carved features on the outer skin (chin: the skin at the canonical chin height); jawHinge unused (no moving jaw).",
  vertexCount: n,
  indexCount: m,
  indexType: 'uint16',
  uvType: 'unorm16',
  layout,
  parts,
  bounds: { min: r3(bmin), max: r3(bmax) },
  wall: WALL,
  candle: r3([0, C[1] - R[1] + WALL + 2.2, C[2] - 0.5]),
  anchors,
};
writeFileSync(join(OUT, 'pumpkin.bin'), bin);
writeFileSync(join(OUT, 'pumpkin.json'), JSON.stringify(header, null, 1) + '\n');
console.log(stats.join('\n'));
console.log(`total ${n} verts, ${m / 3} tris, bin ${(bin.length / 1024).toFixed(0)} KiB, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log('bounds', header.bounds, '\nanchors', anchors, '\ncandle', header.candle);
