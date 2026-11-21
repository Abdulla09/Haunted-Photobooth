// Original procedural "stalker" head, authored from scratch for this project
// (no external models, scans or textures): a gaunt, angular silhouette head
// meant to be rendered near-black with burning eyes. Built as signed
// distance fields in MediaPipe's canonical face space and polygonized with
// our surface-nets mesher (scripts/lib/sdf-mesh.mjs):
//   - the skull: a sharp front-view outline (wide brow, a pinched temple,
//     pointed cheekbones, hollow cheeks, an angular jaw and a pointed chin)
//     intersected with a sharp side-view profile (overhanging brow ridge,
//     recessed eye band) and rounded off by one large ellipsoid;
//   - a narrow wedge nose, pointed angular ears swept up and back, a few
//     sharp spiky hair tufts over the crown (one hooking over the forehead);
//   - a thin neck leaning the head slightly forward, running down past the
//     collar line (the shader tucks it under the shirt like the mummy's);
//   - the lower face below a jagged grin line is a separate jaw part
//     (closed solids on both sides of the cut) rotating about the hinge;
//   - two almond (vesica) eyes slanted inner-corner-down, the emissive part.
// The grin slit and the glow are shading (src/shaders/stalker.frag.glsl).
//
//   node scripts/build-procedural-stalker.mjs
//
// Writes (mask-asset layout, see src/passes/maskAsset.ts):
//   public/models/stalker.json  header (counts, byte layout, parts, bounds, anchors, grin, eyes, neck)
//   public/models/stalker.bin   Float32 positions (cm), Float32 normals, Unorm16 UVs, Uint16 indices
//
// Model space = canonical face space (cm; +Y up, +Z out of the face, +X =
// the wearer's left); symmetric about x = 0. Anchors are the canonical
// landmarks (identity fit, src/passes/stalkerMath.ts STALKER_FIT).
// Parts: head (rigid), jaw (rotates about anchors.jawHinge), eye (both eyes).
// UV channel: head / jaw: u = ambient openness, v = 0 on the outer skin,
// 0.5 on the cut faces of the jaw split, 1 on the cut faces inside the grin
// (the mouth interior); eye: u = 0.5, v = distance from the eye centre 0..1.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clamp, ellipsoid, hyp2, march, openness, packMaskAsset, roundCone, smax, smin, surfaceNets } from './lib/sdf-mesh.mjs';

const ROOT = join(import.meta.dirname, '..');
const OUT = join(ROOT, 'public', 'models');
const r3 = (p) => p.map((c) => Math.round(c * 1000) / 1000);
const t0 = Date.now();

// ---------------------------------------------------------------- 2-D helpers
/** Signed distance to a closed polygon [[u, v], ...] (negative inside; any winding). */
function sdPolygon(px, py, P) {
  let d = (px - P[0][0]) ** 2 + (py - P[0][1]) ** 2;
  let s = 1;
  for (let i = 0, j = P.length - 1; i < P.length; j = i, i++) {
    const ex = P[j][0] - P[i][0], ey = P[j][1] - P[i][1];
    const wx = px - P[i][0], wy = py - P[i][1];
    const t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey), 0, 1);
    const bx = wx - ex * t, by = wy - ey * t;
    d = Math.min(d, bx * bx + by * by);
    const c1 = py >= P[i][1], c2 = py < P[j][1], c3 = ex * wy > ey * wx;
    if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s = -s;
  }
  return s * Math.sqrt(d);
}
const mirrorOutline = (half) => [...half, ...half.slice(1, -1).reverse().map(([x, y]) => [-x, y])];

// ---------------------------------------------------------------- skull
/** Front-view outline (x, y), the wearer's left half from the crown down to the chin, mirrored. */
const FRONT = mirrorOutline([
  [0, 13.6], [2.8, 13.3], [5.4, 12.0], [7.2, 9.4], [7.7, 6.5], [7.2, 4.3], [8.05, 1.3],
  [6.75, -1.5], [6.45, -4.2], [6.2, -5.8], [4.2, -8.6], [1.3, -10.9], [0, -11.4],
]);
/** Side-view profile (z, y): brow ridge, recessed eye band, cheek, mouth, pointed chin, jaw, back of the head. */
const SIDE = [
  [1.0, 13.6], [4.3, 10.6], [5.5, 7.0], [6.6, 4.5], [4.9, 3.7], [4.75, 1.6], [5.9, -0.3], [6.5, -2.6],
  [6.4, -5.2], [5.8, -8.6], [4.7, -11.2], [2.4, -11.5], [-0.5, -9.4], [-3.5, -6.8],
  [-9.5, -5.0], [-11.6, -2.4], [-12.8, 2.5], [-12.2, 8.0], [-9.0, 12.2], [-4.5, 13.9],
];
function skull(x, y, z) {
  let d = Math.max(sdPolygon(x, y, FRONT), sdPolygon(z, y, SIDE));
  return smax(d, ellipsoid(x, y, z, 0, 0, -2.5, 9.8, 15.0, 12.0), 1.2);
}

/** Wedge nose: a triangle in (z, y), narrow in x (wider toward the tip). */
const NOSE = [[5.4, 3.2], [8.2, -1.6], [5.8, -2.9]];
function nose(x, y, z) {
  const w = 0.45 + 0.55 * clamp((3.2 - y) / 5.0, 0, 1);
  return Math.max(sdPolygon(z, y, NOSE), Math.abs(x) - w);
}

/** Pointed ears (x, y triangle, ~0.7 cm thick around EAR_Z, swept back toward the tip). */
const EAR = [[6.9, -0.4], [7.0, 5.2], [11.2, 8.6]];
const EAR_Z = -3.1;
function ear(x, y, z) {
  const ax = Math.abs(x);
  const back = 0.35 * Math.max(ax - 7, 0); // tips swept back
  const tri = sdPolygon(ax, y, EAR);
  const thick = 0.32 + 0.12 * clamp((5.2 - y) / 5, 0, 1) * clamp((9 - ax) / 2, 0, 1);
  return Math.max(tri, Math.abs(z - (EAR_Z - back)) - thick);
}

/** Spiky hair tufts: [base, tip, base radius]. */
const SPIKES = [
  [[-4.5, 10.5, -2.0], [-8.4, 15.4, -1.6], 2.0],
  [[-1.8, 12.0, -1.8], [-3.9, 18.2, -0.8], 2.2],
  [[1.2, 12.3, -2.6], [1.5, 19.2, -1.2], 2.3],
  [[4.0, 11.2, -2.2], [6.9, 16.8, -1.4], 2.1],
  [[6.0, 9.2, -2.8], [10.2, 12.6, -2.8], 1.6],
  [[0.6, 11.2, 1.0], [2.0, 13.4, 6.8], 1.5],
  [[0.0, 10.0, -8.0], [0.6, 14.6, -14.6], 2.4],
  [[-4.2, 9.0, -8.0], [-7.0, 12.8, -13.6], 2.0],
  [[4.6, 9.0, -8.0], [7.8, 12.2, -13.2], 2.0],
];
const SPIKE_TIP = 0.05;
function spikes(x, y, z) {
  let d = Infinity;
  for (const [a, b, r] of SPIKES) d = Math.min(d, roundCone(x, y, z, a, b, r, SPIKE_TIP));
  return d;
}

/** Thin neck from under the skull to past the collar; the head sits slightly forward of its base. */
const NECK = { top: [0, -6.0, -3.6], bottom: [0, -21.5, -4.4], wx: [4.5, 5.2], wz: [4.2, 4.8] };
function neck(x, y, z) {
  const [a, b] = [NECK.top, NECK.bottom];
  const t = clamp((a[1] - y) / (a[1] - b[1]), 0, 1);
  const cz = a[2] + (b[2] - a[2]) * t;
  const wx = NECK.wx[0] + (NECK.wx[1] - NECK.wx[0]) * t, wz = NECK.wz[0] + (NECK.wz[1] - NECK.wz[0]) * t;
  const r = (hyp2(x / wx, (z - cz) / wz) - 1) * Math.min(wx, wz);
  return Math.max(r, Math.max(y - a[1], b[1] - y));
}

/** The whole head, before the jaw split. */
function head(x, y, z) {
  let d = smin(skull(x, y, z), nose(x, y, z), 0.3);
  d = smin(d, ear(x, y, z), 0.5);
  d = smin(d, spikes(x, y, z), 0.6);
  return smin(d, neck(x, y, z), 1.2);
}

// ---------------------------------------------------------------- jaw split
/** Grin: centre height, corner rise, half width; jagged teeth (amplitude, period) along it. */
const GRIN = { y0: -4.45, rise: 1.75, halfWidth: 4.7, teeth: 0.3, period: 0.95, corner: -2.7 };
/** Jagged grin line height at x (corners curled up; flat at the corner height beyond the grin). */
function grinY(x) {
  const ax = Math.abs(x);
  if (ax >= GRIN.halfWidth) return GRIN.corner;
  const k = ax / GRIN.halfWidth;
  const base = GRIN.y0 + GRIN.rise * k ** 2.6;
  const ph = ax / GRIN.period;
  const tri = 1 - 2 * Math.abs(ph - Math.floor(ph) - 0.5) * 2; // -1..1 zigzag
  return base + GRIN.teeth * tri * (1 - k ** 3);
}
const JAW_BACK_Z = -2.6;
/** Jaw region (negative inside): below the grin, in front of JAW_BACK_Z, above the plane under the chin. */
function jawRegion(x, y, z) {
  return Math.max(y - grinY(x), JAW_BACK_Z - z, -8.6 - 0.6 * z - y);
}
/** Throat filler on the rigid part, hidden inside the closed jaw: fills the gap under the chin as the jaw swings down and back. */
const throat = (x, y, z) => ellipsoid(x, y, z, 0, -8.4, 0.4, 4.4, 3.0, 4.0);
const upper = (x, y, z) => Math.min(Math.max(head(x, y, z), -jawRegion(x, y, z)), throat(x, y, z));
const jaw = (x, y, z) => Math.max(head(x, y, z), jawRegion(x, y, z));
const HINGE = [0, -1.6, -4.0];

// ---------------------------------------------------------------- eyes
/** Almond eyes: centre (on the surface), slant (radians, inner corner down), vesica circle radius / offset. */
const EYE_VES = { R: 2.25, d: 1.93, thick: 0.34 };
const EYE_HALF_W = Math.sqrt(EYE_VES.R ** 2 - EYE_VES.d ** 2);
const EYE_HALF_H = EYE_VES.R - EYE_VES.d;
const EYES = [1, -1].map((sx) => {
  const ex = 3.25 * sx, ey = 2.55;
  const hit = march(head, [ex, ey, 30], [0, 0, -1], 40);
  if (!hit) throw new Error('no surface under the eye');
  return { sx, c: [ex, ey, hit[2] - 0.08], slant: 0.26 * sx }; // outer corner up on both sides
});
/** Eye-local 2-D coordinates (along the almond, across it) and depth offset. */
function eyeLocal(x, y, z, E) {
  const dx = x - E.c[0], dy = y - E.c[1];
  const c = Math.cos(E.slant), s = Math.sin(E.slant);
  return [c * dx + s * dy, -s * dx + c * dy, z - E.c[2]];
}
function eyeOne(x, y, z, E) {
  const [u, v, w] = eyeLocal(x, y, z, E);
  const ves = Math.max(hyp2(u, v - EYE_VES.d), hyp2(u, v + EYE_VES.d)) - EYE_VES.R;
  // a shallow dome: thicker in the middle
  const dome = Math.abs(w) - EYE_VES.thick * (0.55 + 0.45 * clamp(1 - hyp2(u / EYE_HALF_W, v / EYE_HALF_H), 0, 1));
  return Math.max(ves, dome);
}
const eyes = (x, y, z) => Math.min(...EYES.map((E) => eyeOne(x, y, z, E)));
/** 0 at the eye centre .. 1 on its rim. */
function eyeRadial(x, y, z) {
  let best = Infinity;
  for (const E of EYES) {
    const [u, v] = eyeLocal(x, y, z, E);
    best = Math.min(best, hyp2(u / EYE_HALF_W, v / EYE_HALF_H));
  }
  return clamp(best, 0, 1);
}
const scene = (x, y, z) => Math.min(head(x, y, z), eyes(x, y, z));

// ---------------------------------------------------------------- mesh
const H = 0.26;
const B0 = [-11.8, -22.2, -15.4], B1 = [11.8, 19.8, 9.0];
const rawUpper = surfaceNets(upper, B0, B1, H);
const rawJaw = surfaceNets(jaw, [-7.6, -12.4, -3.4], [7.6, -1.6, 7.6], H * 0.85);
const rawEyes = surfaceNets(eyes, [-5.4, 0.6, 2.4], [5.4, 4.6, 6.6], 0.07);

/** Surface tag: 0 outer skin, 0.5 cut face of the jaw split, 1 cut face inside the grin. */
function cutTag(x, y, z) {
  const j = jawRegion(x, y, z);
  if (Math.abs(j) > 0.12 || head(x, y, z) > -0.08) return 0;
  const onGrin = Math.abs(y - grinY(x)) < 0.14 && Math.abs(x) < GRIN.halfWidth + 0.3;
  return onGrin ? 1 : 0.5;
}

const allPos = [], allNor = [], allUv = [], allIdx = [], parts = [], stats = [];
let vbase = 0;
const srgb = (hex) => [0, 2, 4].map((i) => Math.round((parseInt(hex.slice(1 + i, 3 + i), 16) / 255) * 1000) / 1000);
function addPart(name, m, uvOf, color) {
  const nv = m.pos.length / 3;
  const first = allIdx.length;
  for (let v = 0; v < nv; v++) {
    const x = m.pos[v * 3], y = m.pos[v * 3 + 1], z = m.pos[v * 3 + 2];
    const nx = m.nor[v * 3], ny = m.nor[v * 3 + 1], nz = m.nor[v * 3 + 2];
    allPos.push(x, y, z);
    allNor.push(nx, ny, nz);
    allUv.push(...uvOf(x, y, z, nx, ny, nz));
  }
  for (const i of m.tris) allIdx.push(i + vbase);
  vbase += nv;
  parts.push({ name, firstIndex: first, indexCount: m.tris.length, textured: false, color });
  stats.push(`${name}: ${nv} verts, ${m.tris.length / 3} tris`);
}
const skinUv = (x, y, z, nx, ny, nz) => [openness(scene, x, y, z, nx, ny, nz), cutTag(x, y, z)];
addPart('head', rawUpper, skinUv, srgb('#060506'));
addPart('jaw', rawJaw, skinUv, srgb('#060506'));
addPart('eye', rawEyes, (x, y, z) => [0.5, eyeRadial(x, y, z)], srgb('#FFF4D8'));
if (vbase >= 65536) throw new Error(`too many vertices for uint16 indices: ${vbase}`);

// ---------------------------------------------------------------- write
const CANON = { eyeL: [3.1511455, 2.624618, 3.465663], noseTip: [0, -1.126865, 7.475604], mouth: [0, -4.45, 5.75], chin: [0, -9.403378, 4.264492] };
const n = vbase, m = allIdx.length;
const bmin = [Infinity, Infinity, Infinity], bmax = [-Infinity, -Infinity, -Infinity];
for (let v = 0; v < n; v++) for (let c = 0; c < 3; c++) { bmin[c] = Math.min(bmin[c], allPos[v * 3 + c]); bmax[c] = Math.max(bmax[c], allPos[v * 3 + c]); }
const { bin, layout } = packMaskAsset(allPos, allNor, allUv, allIdx);
const header = {
  version: 2,
  units: 'cm',
  note: 'Original procedural stalker head (SDF + surface nets, scripts/build-procedural-stalker.mjs) in canonical face space, +Y up, +Z front. No texture: head / jaw uv.x = ambient openness, uv.y = 0 outer skin, 0.5 jaw-split cut face, 1 grin cut face (mouth interior); eye uv.y = distance from the eye centre 0..1. The jaw rotates about anchors.jawHinge (x axis). grin: the jagged grin line (y0, rise, halfWidth, teeth, period, corner) for the shader slit. Anchors are the canonical landmarks (identity fit).',
  vertexCount: n,
  indexCount: m,
  indexType: 'uint16',
  uvType: 'unorm16',
  layout,
  parts,
  bounds: { min: r3(bmin), max: r3(bmax) },
  grin: GRIN,
  eyes: EYES.map((E) => ({ centre: r3(E.c), slant: Math.round(E.slant * 1000) / 1000, halfWidth: Math.round(EYE_HALF_W * 1000) / 1000, halfHeight: Math.round(EYE_HALF_H * 1000) / 1000 })),
  neck: NECK,
  anchors: {
    eyeL: r3(CANON.eyeL),
    eyeR: r3([-CANON.eyeL[0], CANON.eyeL[1], CANON.eyeL[2]]),
    noseTip: r3(CANON.noseTip),
    mouth: r3(CANON.mouth),
    chin: r3(CANON.chin),
    jawHinge: HINGE,
  },
};
writeFileSync(join(OUT, 'stalker.bin'), bin);
writeFileSync(join(OUT, 'stalker.json'), JSON.stringify(header, null, 1) + '\n');
console.log(stats.join('\n'));
console.log(`total ${n} verts, ${m / 3} tris, bin ${(bin.length / 1024).toFixed(0)} KiB, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log('bounds', header.bounds, '\neyes', header.eyes);
