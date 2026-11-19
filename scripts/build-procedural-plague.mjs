// Original procedural plague doctor mask, authored from scratch for this
// project (no external models, scans or textures): our own interpretation of
// the historical 17th-century beaked mask as signed distance fields: a fitted
// leather hood covering the head, ears and jaw (wrapping under the chin into
// a short cowl), a raised face plate with a stitched seam around it, a long
// tapering beak curving down with a stitched ridge along the top and the
// sides and two small nostril holes near the base, and two round glass eye
// lenses in brass cups with riveted rims. Polygonized with our surface-nets
// mesher (scripts/lib/sdf-mesh.mjs).
//
//   node scripts/build-procedural-plague.mjs
//
// Writes (mask-asset layout, see src/passes/maskAsset.ts):
//   public/models/plague.json   header (counts, byte layout, parts, bounds, anchors)
//   public/models/plague.bin    Float32 positions (cm), Float32 normals, Unorm16 UVs, Uint16 indices
//
// Model space is MediaPipe's canonical face space (cm; +Y up, +Z out of the
// face, +X = the wearer's left), so the fit is close to the identity: the
// lenses sit in front of the canonical eyes, the beak root over the nose and
// mouth, the hood around the head.
// Parts (one shared vertex buffer): leather (hood + face plate + beak +
// seams), brass (lens cups, rims, rivets), glass (the two lenses).
// UV channel (no image texture): u = ambient openness 0..1 (SDF probes along
// the normal; 0 = occluded crevice), v = per part: leather: seam ridge 0..1
// (1 on a stitched ridge); brass: 1 on the rivets; glass: radial distance
// from the lens centre 0..1.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clamp, cullHidden, densify, ellipsoid, hyp2, hyp3, march, mix, openness, packMaskAsset, smax, smin, surfaceNets } from './lib/sdf-mesh.mjs';

const ROOT = join(import.meta.dirname, '..');
const OUT = join(ROOT, 'public', 'models');
const r3 = (p) => p.map((c) => Math.round(c * 1000) / 1000);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => { const l = hyp3(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };

// ---------------------------------------------------------------- hood
/** Cranium (crown ~14 cm above the origin, ~19 cm wide over the ears), jaw / chin, cowl flaring onto the neck. */
function hood(x, y, z) {
  const cran = ellipsoid(x, y, z, 0, 3.0, -3.2, 9.4, 11.0, 9.7);
  const jaw = ellipsoid(x, y, z, 0, -4.6, -0.6, 7.9, 7.5, 8.3);
  const cowl = ellipsoid(x, y, z, 0, -11.7, -2.8, 9.9, 5.2, 9.9);
  let d = smin(cran, jaw, 3.0);
  d = smin(d, cowl, 3.2);
  // front bib of the cowl, hanging over the collar
  d = smin(d, ellipsoid(x, y, z, 0, -14.6, -0.8, 7.6, 4.8, 6.6), 2.5);
  return d;
}

/** Face plate outline in x/y (2-D ellipse distance, negative inside): forehead to under the chin. */
const PLATE = { cy: -0.6, rx: 7.0, ry: 8.9 };
function plate2(x, y) {
  const px = x / PLATE.rx, py = (y - PLATE.cy) / PLATE.ry;
  const k0 = hyp2(px, py), k1 = hyp2(px / PLATE.rx, py / PLATE.ry);
  return k1 < 1e-9 ? -PLATE.rx : (k0 * (k0 - 1)) / k1;
}
const PLATE_RAISE = 0.35, SEAM_R = 0.36, STITCH = 1.15;
/** Hood + raised face plate (front only). */
function hoodPlate(x, y, z) {
  const h = hood(x, y, z);
  if (z < -2) return h;
  const p = Math.max(h - PLATE_RAISE, plate2(x, y));
  return Math.min(h, p);
}
/** Stitched seam ridge on the plate edge: radius beaded every STITCH cm along the outline. */
function plateSeam(x, y, z) {
  if (z < -1) return Infinity;
  const e = plate2(x, y);
  if (Math.abs(e) > 2) return Infinity;
  const h = hood(x, y, z) - PLATE_RAISE * 0.5;
  const ang = Math.atan2((y - PLATE.cy) / PLATE.ry, x / PLATE.rx);
  const per = 2 * Math.PI * Math.sqrt((PLATE.rx ** 2 + PLATE.ry ** 2) / 2);
  const bead = 0.07 * Math.cos((ang * per) / STITCH);
  return hyp2(e, h) - SEAM_R - bead;
}
/** Seam along the crown's midline, from the plate edge over the top to the back. */
function crownSeam(x, y, z) {
  if (Math.abs(x) > 2 || y < -2) return Infinity;
  const e = plate2(x, y);
  const fade = clamp((e + 0.2) / 1.2, 0, 1) * clamp((y + 2) / 4, 0, 1);
  if (fade <= 0) return Infinity;
  const h = hood(x, y, z);
  const bead = 0.06 * Math.cos(((y * 0.6 - z) * 2 * Math.PI) / STITCH);
  return hyp2(x, h) - SEAM_R * fade - bead * fade + 0.02;
}

// ---------------------------------------------------------------- beak
/** Beak centreline [x, y, z, radius]: rooted between the lenses over the nose and mouth, ~20 cm long, curving down. */
const BEAK_CTRL = [
  [0, -2.0, 3.0, 4.15],
  [0, -2.0, 6.5, 3.8],
  [0, -2.25, 10.0, 3.05],
  [0, -2.95, 14.0, 2.25],
  [0, -4.15, 18.0, 1.5],
  [0, -5.8, 21.8, 0.85],
  [0, -7.5, 24.8, 0.42],
];
const BEAK = densify(BEAK_CTRL, 10);
/** Horizontal squash of the beak's cross-section (taller than wide). */
const BEAK_SX = 0.84;
const BEAK_LEN = (() => { let L = 0; for (let i = 1; i < BEAK.length; i++) L += hyp3(BEAK[i][0] - BEAK[i - 1][0], BEAK[i][1] - BEAK[i - 1][1], BEAK[i][2] - BEAK[i - 1][2]); return L; })();
/** Nearest centreline point: { d (cross-section distance), qx, qu (local horizontal / up offsets), s (arc length), r, T, U, c }. */
function beakFrame(x, y, z) {
  let best = null, s0 = 0;
  for (let i = 0; i < BEAK.length - 1; i++) {
    const a = BEAK[i], b = BEAK[i + 1];
    const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2];
    const L2 = bx * bx + by * by + bz * bz, L = Math.sqrt(L2);
    const t = clamp(((x - a[0]) * bx + (y - a[1]) * by + (z - a[2]) * bz) / L2, 0, 1);
    const cx = a[0] + bx * t, cy = a[1] + by * t, cz = a[2] + bz * t;
    const d2 = (x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2;
    if (!best || d2 < best.d2) best = { d2, i, t, c: [cx, cy, cz], T: [bx / L, by / L, bz / L], r: mix(a[3], b[3], t), s: s0 + L * t };
    s0 += L;
  }
  const T = best.T;
  const U = norm([0, T[2], -T[1]]); // up, perpendicular to the tangent in the y/z plane
  const q = [x - best.c[0], y - best.c[1], z - best.c[2]];
  const qx = q[0], qu = dot(q, U), qa = dot(q, T);
  return { ...best, U, qx, qu, qa };
}
function beakBody(x, y, z) {
  const f = beakFrame(x, y, z);
  // slightly peaked top: the cross-section rises toward the ridge
  const cs = hyp2(f.qx / BEAK_SX, f.qu);
  const up = cs > 1e-6 ? Math.max(f.qu / cs, 0) : 0;
  const r = f.r * (1 + 0.06 * up ** 6);
  const radial = (cs - r) * BEAK_SX;
  // capped at both ends (the root end is buried in the hood)
  const capped = (f.s >= BEAK_LEN - 1e-6 && f.qa > 0) || (f.s <= 1e-6 && f.qa < 0);
  return capped ? hyp2(Math.max(radial, 0), f.qa) + Math.min(radial, 0) : radial;
}
/** Stitched ridges along the beak top and both sides (fading out near the tip). */
function beakSeams(x, y, z) {
  if (z < 4) return Infinity;
  const f = beakFrame(x, y, z);
  const fade = clamp((BEAK_LEN - f.s) / 2.5, 0, 1);
  if (fade <= 0) return Infinity;
  const cs = hyp2(f.qx / BEAK_SX, f.qu);
  if (Math.abs(cs - f.r) > 1.5) return Infinity;
  const bead = 0.06 * Math.cos((f.s * 2 * Math.PI) / STITCH);
  const rr = mix(0.18, SEAM_R, clamp(f.r / 2.5, 0, 1)) * fade;
  // angular position around the axis, in arc length (cm) from each seam line
  const ang = Math.atan2(f.qu, f.qx / BEAK_SX);
  const radial = (cs - f.r) * BEAK_SX;
  let d = Infinity;
  for (const a0 of [Math.PI / 2, 0, Math.PI]) {
    let da = Math.abs(ang - a0);
    if (da > Math.PI) da = 2 * Math.PI - da;
    const w = da * f.r * (a0 === Math.PI / 2 ? 1 : BEAK_SX);
    d = Math.min(d, hyp2(w, radial) - rr - bead * fade);
  }
  return d;
}
/** Nostril holes: two small breathing holes on the upper sides of the beak near the root. */
function nostrilDirs() {
  const out = [];
  const s = 6.2; // arc length from the root
  let acc = 0;
  for (let i = 0; i < BEAK.length - 1; i++) {
    const a = BEAK[i], b = BEAK[i + 1];
    const L = hyp3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (acc + L >= s) {
      const t = (s - acc) / L;
      const c = [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
      const T = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
      const U = norm([0, T[2], -T[1]]);
      const r = mix(a[3], b[3], t);
      for (const sx of [1, -1]) {
        const ang = (52 * Math.PI) / 180;
        const N = norm([sx * Math.cos(ang), U[1] * Math.sin(ang), U[2] * Math.sin(ang)]);
        const P = [c[0] + sx * Math.cos(ang) * r * BEAK_SX, c[1] + U[1] * Math.sin(ang) * r, c[2] + U[2] * Math.sin(ang) * r];
        out.push({ P, N });
      }
      return out;
    }
    acc += L;
  }
  throw new Error('nostril position beyond the beak');
}
const NOSTRILS = nostrilDirs();
const NOSTRIL_R = 0.5;
function nostrils(x, y, z) {
  let d = Infinity;
  for (const { P, N } of NOSTRILS) {
    const q = [x - P[0], y - P[1], z - P[2]];
    const a = dot(q, N);
    const lat = hyp3(q[0] - N[0] * a, q[1] - N[1] * a, q[2] - N[2] * a);
    d = Math.min(d, Math.max(lat - NOSTRIL_R, -a - 1.3));
  }
  return d;
}

function leatherBase(x, y, z) {
  let d = smin(hoodPlate(x, y, z), beakBody(x, y, z), 1.1);
  return smax(d, -nostrils(x, y, z), 0.12);
}
function seams(x, y, z) {
  return Math.min(plateSeam(x, y, z), crownSeam(x, y, z), beakSeams(x, y, z));
}
const leather = (x, y, z) => smin(leatherBase(x, y, z), seams(x, y, z), 0.12);

// ---------------------------------------------------------------- lenses
/** Lens centres (at the lens plane) and outward axes; the cups stand ~1.6 cm proud of the face plate, axes turned out 14 degrees. */
const LENS_R = 2.05, CUP_R = 2.45, RIM_RING = 2.3, RIM_TUBE = 0.4, DOME = 0.6;
const LENSES = [1, -1].map((sx) => {
  const ex = 3.35 * sx, ey = 2.75;
  const surf = march(hoodPlate, [ex, ey, 30], [0, 0, -1], 40);
  if (!surf) throw new Error('no face plate under the lens');
  const a = (14 * Math.PI) / 180;
  const N = norm([sx * Math.sin(a), 0.04, Math.cos(a)]);
  const C = [ex + N[0] * 1.3, ey + N[1] * 1.3, surf[2] + N[2] * 1.3];
  return { C, N, sx };
});
/** Lens-local coordinates: [along the axis from the lens plane, radial distance, angle around the axis]. */
function lensLocal(x, y, z, L) {
  const q = [x - L.C[0], y - L.C[1], z - L.C[2]];
  const a = dot(q, L.N);
  const r = [q[0] - L.N[0] * a, q[1] - L.N[1] * a, q[2] - L.N[2] * a];
  const rl = hyp3(r[0], r[1], r[2]);
  // angle: 0 toward the wearer's outer side, measured in the plane (x / y)
  return [a, rl, Math.atan2(r[1], r[0] * L.sx)];
}
const RIVET_N = 6, RIVET_R = 0.27;
function brassOne(x, y, z, L) {
  const [a, rl, ang] = lensLocal(x, y, z, L);
  // cup: a capped cylinder from deep in the leather to just behind the lens plane
  const cupLen = 3.2, mid = -cupLen / 2 - 0.15;
  const cup = smax(rl - CUP_R, Math.abs(a - mid) - cupLen / 2, 0.15);
  // rim lip (torus) standing proud of the cup front
  const lip = hyp2(rl - RIM_RING, a - 0.12) - RIM_TUBE;
  let d = smin(cup, lip, 0.2);
  // a flared base flange where the cup meets the plate
  const flange = smax(rl - CUP_R - 0.55, Math.abs(a + 1.55) - 0.22, 0.12);
  d = smin(d, flange, 0.25);
  return d;
}
function rivetsOne(x, y, z, L) {
  const [a, rl, ang] = lensLocal(x, y, z, L);
  if (Math.abs(a + 0.75) > 1 || Math.abs(rl - CUP_R) > 1) return Infinity;
  const step = (2 * Math.PI) / RIVET_N;
  const k = Math.round((ang - step / 2) / step);
  const ak = k * step + step / 2;
  // rivet head on the cup's side wall
  const px = rl * Math.cos(ang - ak) - CUP_R, py = rl * Math.sin(ang - ak), pa = a + 0.75;
  return hyp3(px, py, pa) - RIVET_R;
}
const brass = (x, y, z) => {
  let d = Infinity;
  for (const L of LENSES) d = Math.min(d, brassOne(x, y, z, L), rivetsOne(x, y, z, L));
  return d;
};
const rivets = (x, y, z) => Math.min(...LENSES.map((L) => rivetsOne(x, y, z, L)));
/** Glass: a shallow dome cap filling the rim. */
function glassOne(x, y, z, L) {
  const [a, rl] = lensLocal(x, y, z, L);
  const R = (LENS_R ** 2 + DOME ** 2) / (2 * DOME);
  const sphere = hyp2(rl, a - (DOME - R)) - R;
  return Math.max(sphere, rl - (LENS_R + 0.15), -(a + 0.4));
}
const glass = (x, y, z) => Math.min(...LENSES.map((L) => glassOne(x, y, z, L)));

const scene = (x, y, z) => Math.min(leather(x, y, z), brass(x, y, z), glass(x, y, z));

// ---------------------------------------------------------------- mesh
const t0 = Date.now();
const H_LEATHER = 0.4, H_BRASS = 0.18, H_GLASS = 0.24;
const rawLeather = cullHidden(surfaceNets(leather, [-10.8, -20.6, -15.4], [10.8, 15.4, 26.2], H_LEATHER), (x, y, z) => Math.min(brass(x, y, z), glass(x, y, z)));
const lensBox = [[-7.2, -1.2, -0.5], [7.2, 6.8, 10.5]];
const rawBrass = cullHidden(surfaceNets(brass, lensBox[0], lensBox[1], H_BRASS), (x, y, z) => Math.min(leather(x, y, z), glass(x, y, z)));
const rawGlass = cullHidden(surfaceNets(glass, lensBox[0], lensBox[1], H_GLASS), (x, y, z) => Math.min(leather(x, y, z), brass(x, y, z)));

const allPos = [], allNor = [], allUv = [], allIdx = [], parts = [], stats = [];
let vbase = 0;
function addPart(name, m, uvOf, color) {
  const remap = new Map();
  const first = allIdx.length;
  for (const v of m.tris) {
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
  parts.push({ name, firstIndex: first, indexCount: m.tris.length, textured: false, color });
  stats.push(`${name}: ${remap.size} verts, ${m.tris.length / 3} tris`);
}
const srgb = (hex) => [0, 2, 4].map((i) => Math.round((parseInt(hex.slice(1 + i, 3 + i), 16) / 255) * 1000) / 1000);
addPart('leather', rawLeather, (x, y, z) => clamp(1 - (seams(x, y, z) - leatherBase(x, y, z) + 0.05) / 0.35, 0, 1), srgb('#2A1C14'));
addPart('brass', rawBrass, (x, y, z) => (rivets(x, y, z) < 0.05 ? 1 : 0), srgb('#B8862B'));
addPart('glass', rawGlass, (x, y, z) => {
  let best = Infinity;
  for (const L of LENSES) best = Math.min(best, lensLocal(x, y, z, L)[1]);
  return clamp(best / LENS_R, 0, 1);
}, srgb('#0E1A14'));
if (vbase >= 65536) throw new Error(`too many vertices for uint16 indices: ${vbase}`);

// ---------------------------------------------------------------- anchors
const CANON = { noseTip: [0, -1.126865, 7.475604], mouth: [0, -4.45, 5.75] };
const chinHit = march(leather, [0, -9.4, 30], [0, 0, -1], 40);
if (!chinHit) throw new Error('no hood surface at the chin');
const tip = BEAK[BEAK.length - 1];
const anchors = {
  /** Lens centres at the lens plane (in front of the eyes). */
  eyeL: r3(LENSES[0].C),
  eyeR: r3(LENSES[1].C),
  /** Inside the beak root, at the canonical nose tip. */
  noseTip: r3(CANON.noseTip),
  /** Inside the beak root, 1.2 cm in front of the canonical mouth line. */
  mouth: r3([CANON.mouth[0], CANON.mouth[1], CANON.mouth[2] + 1.2]),
  /** The hood's front at the canonical chin height. */
  chin: r3(chinHit),
  /** No moving jaw: the head centre (unused). */
  jawHinge: [0, 0, -3.4],
};

// ---------------------------------------------------------------- write
const n = vbase, m = allIdx.length;
const bmin = [Infinity, Infinity, Infinity], bmax = [-Infinity, -Infinity, -Infinity];
for (let v = 0; v < n; v++) for (let c = 0; c < 3; c++) { bmin[c] = Math.min(bmin[c], allPos[v * 3 + c]); bmax[c] = Math.max(bmax[c], allPos[v * 3 + c]); }
const { bin, layout } = packMaskAsset(allPos, allNor, allUv, allIdx);
const header = {
  version: 2,
  units: 'cm',
  note: 'Original procedural plague doctor mask (SDF + surface nets, scripts/build-procedural-plague.mjs) in canonical face space, +Y up, +Z front. No texture: uv.x = ambient openness 0..1; uv.y = leather: stitched seam ridge 0..1, brass: 1 on the rivets, glass: radial distance from the lens centre 0..1. Anchors: eyes = lens centres; noseTip / mouth inside the beak root; chin = the hood front at the canonical chin height; jawHinge unused (no moving jaw).',
  vertexCount: n,
  indexCount: m,
  indexType: 'uint16',
  uvType: 'unorm16',
  layout,
  parts,
  bounds: { min: r3(bmin), max: r3(bmax) },
  beakTip: r3(tip.slice(0, 3)),
  lensRadius: LENS_R,
  anchors,
};
writeFileSync(join(OUT, 'plague.bin'), bin);
writeFileSync(join(OUT, 'plague.json'), JSON.stringify(header, null, 1) + '\n');
console.log(stats.join('\n'));
console.log(`total ${n} verts, ${m / 3} tris, bin ${(bin.length / 1024).toFixed(0)} KiB, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log('bounds', header.bounds, '\nanchors', anchors, '\nbeak length', BEAK_LEN.toFixed(1), 'tip', header.beakTip);
