// Original procedural skull geometry, authored from scratch for this project.
// No external models, scans, textures or third-party code: the skull is a
// signed distance field (SDF) built from our own primitives (ellipsoids,
// round cones, rounded boxes, swept bands) combined with smooth unions and
// smooth subtractions, polygonized with a surface-nets mesher implemented
// below. Proportions follow an average adult human skull (cm).
//
//   node scripts/build-procedural-skull.mjs
//
// Writes (same layout as the mask asset, see src/passes/maskAsset.ts):
//   public/models/skull.json   header (counts, byte layout, parts, bounds, anchors)
//   public/models/skull.bin    Float32 positions (cm), Float32 normals, Unorm16 UVs, Uint16 indices
//
// Axes: +Y up, +Z out of the face, +X = the skull's own left. Symmetric about x = 0.
// Parts (one shared vertex buffer): cranium, mandible, teethUpper, teethLower.
// UV channel (no image texture): u = ambient openness 0..1 (1 = open, 0 =
// fully occluded; SDF probes along the normal against the whole skull),
// v = recess depth 0..1 (depth below the uncarved outer envelope / 4 cm:
// deep in the orbits and the nasal cavity, 0 on the outer surface).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const OUT = join(ROOT, 'public', 'models');

// ---------------------------------------------------------------- math
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const mix = (a, b, t) => a + (b - a) * t;
const hyp2 = (a, b) => Math.sqrt(a * a + b * b);
const hyp3 = (a, b, c) => Math.sqrt(a * a + b * b + c * c);
/** Polynomial smooth minimum (blend radius k). */
function smin(a, b, k) {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
const smax = (a, b, k) => -smin(-a, -b, k);
/** a minus b, smoothed. */
const ssub = (a, b, k) => smax(a, -b, k);

// ---------------------------------------------------------------- primitives
/** Ellipsoid, distance approximation that is accurate near the surface. */
function ellipsoid(x, y, z, cx, cy, cz, rx, ry, rz) {
  const px = x - cx, py = y - cy, pz = z - cz;
  const k0 = hyp3(px / rx, py / ry, pz / rz);
  const k1 = hyp3(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
  if (k1 < 1e-9) return -Math.min(rx, ry, rz);
  return (k0 * (k0 - 1)) / k1;
}
/** Segment a->b with radius linearly varying ra->rb. */
function roundCone(x, y, z, a, b, ra, rb) {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2];
  const px = x - a[0], py = y - a[1], pz = z - a[2];
  const t = clamp((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz), 0, 1);
  return hyp3(px - bx * t, py - by * t, pz - bz * t) - mix(ra, rb, t);
}
/** Rounded box centred at the origin (half extents include the rounding). */
function rbox(px, py, pz, hx, hy, hz, r) {
  const qx = Math.abs(px) - hx + r, qy = Math.abs(py) - hy + r, qz = Math.abs(pz) - hz + r;
  return hyp3(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
}
/** 2-D rounded rectangle. */
function rrect(px, py, hx, hy, r) {
  const qx = Math.abs(px) - hx + r, qy = Math.abs(py) - hy + r;
  return hyp2(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
/** 2-D segment with varying radius. */
function roundCone2(px, py, ax, ay, bx, by, ra, rb) {
  const dx = bx - ax, dy = by - ay;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0, 1);
  return hyp2(px - ax - dx * t, py - ay - dy * t) - mix(ra, rb, t);
}

/** Catmull-Rom densified polyline of control points [x, z, ...attrs]. */
function densify(ctrl, per = 8) {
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

/**
 * Band swept along a curve in the xz plane. Control points: [x, z, yCentre,
 * halfHeight, halfWidth]. Cross-section is a rounded rectangle (radius r).
 */
function makeSweep(ctrl, r) {
  const pts = densify(ctrl);
  return { pts, r };
}
function sweep(S, x, y, z) {
  const P = S.pts;
  let best = Infinity, bi = 0, bt = 0;
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[i], b = P[i + 1];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz), 0, 1);
    const ex = x - a[0] - dx * t, ez = z - a[1] - dz * t;
    const d = ex * ex + ez * ez;
    if (d < best) { best = d; bi = i; bt = t; }
  }
  const a = P[bi], b = P[bi + 1];
  const yc = mix(a[2], b[2], bt), hy = mix(a[3], b[3], bt), hw = mix(a[4], b[4], bt);
  return rrect(Math.sqrt(best), y - yc, hw, hy, S.r);
}

/** Orthonormal frame: forward f, lateral l (roughly), up = f x l re-orthogonalised. */
function frame(origin, f, l) {
  const n = (v) => { const m = hyp3(v[0], v[1], v[2]); return v.map((c) => c / m); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  f = n(f);
  let u = n(cross(f, l));
  if (u[1] < 0) u = u.map((c) => -c);
  l = n(cross(u, f));
  if (l[0] < 0) l = l.map((c) => -c);
  return { o: origin, f, l, u };
}
const deg = Math.PI / 180;

// ---------------------------------------------------------------- anatomy
// Orbit (left, x > 0; the right one is mirrored through |x|).
const ORBIT = (() => {
  const yaw = 20 * deg, roll = 9 * deg;
  const f = [Math.sin(yaw), 0, Math.cos(yaw)];
  const l = [Math.cos(yaw) * Math.cos(roll), -Math.sin(roll), -Math.sin(yaw) * Math.cos(roll)];
  return { ...frame([3.05, -0.45, 6.85], f, l), hx: 2.0, hy: 1.78, cr: 1.2, depth: 4.6 };
})();
function orbitLocal(ax, y, z) {
  const { o, f, l, u } = ORBIT;
  const px = ax - o[0], py = y - o[1], pz = z - o[2];
  return [px * l[0] + py * l[1] + pz * l[2], px * u[0] + py * u[1] + pz * u[2], px * f[0] + py * f[1] + pz * f[2]];
}
function orbitCavity(ax, y, z) {
  const [lx, ly, lz] = orbitLocal(ax, y, z);
  const s = 1 + 0.105 * Math.min(lz, 0); // tapers toward the apex
  const d2 = rrect(lx / s, (ly - 0.12 * Math.min(lz, 0)) / s, ORBIT.hx, ORBIT.hy, ORBIT.cr) * s;
  const dz = Math.max(-ORBIT.depth - lz, lz - 4);
  return smax(d2, dz, 1.2);
}
function orbitRim(ax, y, z) {
  const [lx, ly, lz] = orbitLocal(ax, y, z);
  const d2 = rrect(lx, ly, ORBIT.hx + 0.08, ORBIT.hy + 0.08, ORBIT.cr + 0.05);
  // thicker at the top (supraorbital margin)
  const r = 0.2 + 0.18 * clamp(ly / ORBIT.hy, 0, 1);
  return hyp2(d2, (lz + 0.5) * 0.8) - r;
}

// Dental arches (half arch, from the midline): [x, z] of the tooth centreline.
const ARCH_UP = densify([[0, 7.85], [0.85, 7.72], [1.45, 7.38], [1.9, 6.8], [2.2, 6.0], [2.45, 5.15], [2.68, 4.15], [2.82, 3.3], [2.9, 2.4], [2.94, 1.7]], 16);
const ARCH_LO = densify([[0, 7.42], [0.7, 7.31], [1.25, 6.98], [1.68, 6.45], [1.98, 5.75], [2.24, 4.95], [2.48, 3.95], [2.62, 3.1], [2.72, 2.2], [2.78, 1.5]], 16);
// type, width, crown height, thickness, incisal edge y
const TEETH_UP = [
  ['I', 0.86, 1.05, 0.72, -7.3], ['I', 0.66, 0.9, 0.64, -7.22], ['C', 0.78, 1.02, 0.8, -7.34],
  ['P', 0.7, 0.82, 0.88, -7.2], ['P', 0.67, 0.78, 0.88, -7.17], ['M', 1.0, 0.72, 1.02, -7.12], ['M', 0.9, 0.68, 0.98, -7.1],
];
const TEETH_LO = [
  ['I', 0.53, 0.9, 0.6, -7.46], ['I', 0.59, 0.9, 0.62, -7.46], ['C', 0.69, 1.05, 0.74, -7.52],
  ['P', 0.7, 0.85, 0.78, -7.4], ['P', 0.71, 0.82, 0.82, -7.37], ['M', 1.1, 0.75, 1.0, -7.32], ['M', 1.0, 0.72, 0.98, -7.3],
];
function placeTeeth(arch, spec, upper) {
  const cum = [0];
  for (let i = 1; i < arch.length; i++) cum.push(cum[i - 1] + hyp2(arch[i][0] - arch[i - 1][0], arch[i][1] - arch[i - 1][1]));
  const at = (s) => {
    let i = 1;
    while (i < arch.length - 1 && cum[i] < s) i++;
    const t = (s - cum[i - 1]) / (cum[i] - cum[i - 1]);
    const a = arch[i - 1], b = arch[i];
    const tx = b[0] - a[0], tz = b[1] - a[1], m = hyp2(tx, tz);
    return { x: mix(a[0], b[0], t), z: mix(a[1], b[1], t), tx: tx / m, tz: tz / m };
  };
  const out = [];
  let s = 0;
  for (const [type, w, h, th, edge] of spec) {
    const c = at(s + w / 2);
    out.push({ type, w, h, th, edge, upper, ...c, tilt: type === 'I' ? (upper ? 0.22 : 0.12) : type === 'C' ? 0.1 : 0.03 });
    s += w;
  }
  return out;
}
const UP_TEETH = placeTeeth(ARCH_UP, TEETH_UP, true);
const LO_TEETH = placeTeeth(ARCH_LO, TEETH_LO, false);
const EMBED = 0.4;

function tooth(T, ax, y, z) {
  const px = ax - T.x, pz = z - T.z;
  const lx = px * T.tx + pz * T.tz; // along the arch
  let lz = -px * T.tz + pz * T.tx; // outward (labial)
  const r = T.upper ? y - T.edge : T.edge - y; // rootward distance from the edge
  lz += T.tilt * (r - T.h * 0.5);
  const u = clamp(r / T.h, 0, 1);
  let tw, tt;
  if (T.type === 'I') { tw = 1 - 0.15 * u * u; tt = 0.42 + 0.58 * Math.min(u * 1.5, 1); }
  else if (T.type === 'C') { tw = 0.5 + 0.5 * Math.min(u * 1.8, 1); tt = 0.6 + 0.4 * Math.min(u * 1.8, 1); }
  else { tw = 1 - 0.18 * u; tt = 1 - 0.12 * u; }
  const hx = Math.max(T.w * 0.5 * tw - 0.018, 0.08), hz = Math.max(T.th * 0.5 * tt, 0.08);
  const hy = (T.h + EMBED) * 0.5;
  const rr = Math.min(0.11, hx * 0.7, hz * 0.7);
  let d = rbox(lx, r - hy, lz, hx, hy, hz, rr);
  if (T.type === 'P' || T.type === 'M') {
    // shallow occlusal groove between the cusps
    d = smax(d, -(hyp2(lx * 0.8, r + 0.1) - 0.16), 0.08);
  }
  return d;
}
function teethSdf(list, x, y, z) {
  const ax = Math.abs(x);
  let d = Infinity;
  for (const T of list) {
    // cheap bound
    const bx = ax - T.x, bz = z - T.z;
    if (bx * bx + bz * bz > 2.5) continue;
    d = Math.min(d, tooth(T, ax, y, z));
  }
  return d === Infinity ? 1.5 : d;
}

// Bands: [x, z, yCentre, halfHeight, halfWidth]
// Alveolar bands stop short of the crowns; interdental septa (below) scallop the gum line between the teeth.
const ALV_UP = makeSweep([[0, 7.72, -5.5, 0.84, 0.5], [0.85, 7.6, -5.5, 0.84, 0.5], [1.45, 7.26, -5.5, 0.84, 0.55], [1.9, 6.68, -5.48, 0.82, 0.6],
  [2.2, 5.9, -5.47, 0.82, 0.66], [2.45, 5.05, -5.47, 0.82, 0.7], [2.7, 4.05, -5.45, 0.84, 0.72], [2.85, 3.0, -5.4, 0.9, 0.7], [2.95, 1.9, -5.35, 0.9, 0.62]], 0.42);
const ALV_LO = makeSweep([[0, 7.3, -9.12, 0.8, 0.46], [0.7, 7.2, -9.12, 0.8, 0.48], [1.25, 6.86, -9.07, 0.78, 0.55], [1.68, 6.33, -9.04, 0.76, 0.62],
  [1.98, 5.65, -8.98, 0.72, 0.76], [2.24, 4.85, -8.95, 0.72, 0.8], [2.5, 3.85, -8.95, 0.72, 0.82], [2.75, 2.7, -8.9, 0.75, 0.75], [3.2, 1.9, -8.6, 0.8, 0.6]], 0.4);
// Lower border of the mandible: U-shaped in plan, gonion ~5 cm from the midline (bigonial ~10 cm).
const MAND_BASE = makeSweep([[0, 7.25, -10.4, 0.85, 0.6], [1.5, 6.9, -10.25, 0.8, 0.58], [2.8, 5.85, -10.05, 0.75, 0.55],
  [3.85, 4.25, -9.85, 0.7, 0.52], [4.55, 2.5, -9.65, 0.65, 0.48], [4.95, 0.9, -9.45, 0.58, 0.42], [5.05, 0.0, -9.25, 0.5, 0.38]], 0.45);
// Mid-height web of the body: bridges the alveolar arch and the wider lower border (the outer face slopes outward).
const MAND_BODY = makeSweep([[0, 7.3, -9.7, 0.6, 0.55], [1.45, 7.0, -9.65, 0.6, 0.58], [2.65, 5.95, -9.55, 0.65, 0.62], [3.6, 4.45, -9.4, 0.7, 0.62],
  [4.3, 2.8, -9.25, 0.75, 0.58], [4.7, 1.4, -9.05, 0.75, 0.5], [4.9, 0.6, -8.8, 0.75, 0.42]], 0.4);
// Zygomatic arch: bows outward in plan (bizygomatic ~13 cm) and rises slightly toward the ear.
const ZYG_ARCH = makeSweep([[5.3, 4.5, -2.6, 0.8, 0.55], [6.1, 3.0, -2.5, 0.62, 0.36], [6.45, 1.2, -2.38, 0.5, 0.28],
  [6.35, -0.5, -2.3, 0.46, 0.28], [5.95, -1.5, -2.2, 0.48, 0.38], [5.3, -2.1, -2.1, 0.5, 0.5]], 0.22);

const RAMUS = (() => {
  const a = 20 * deg;
  return { c: [4.9, -7.0, 0.45], u: [0, Math.cos(a), -Math.sin(a)], f: [0, Math.sin(a), Math.cos(a)] };
})();

/** Interdental bone septa: small tapered pegs between neighbouring teeth reaching toward the crowns (scalloped alveolar margin). */
function makeSepta(list, upper) {
  const out = [];
  const add = (x, z, tx, tz, th) => {
    const nx = tz, nz = -tx; // outward (labial) normal of the arch
    const o = th * 0.25;
    const y0 = upper ? -5.95 : -8.75, y1 = upper ? -6.7 : -8.02;
    out.push({ a: [x + nx * o, y0, z + nz * o], b: [x + nx * o, y1, z + nz * o] });
  };
  add(0, list[0].z + 0.02, 1, 0, list[0].th);
  for (let i = 0; i < list.length - 1; i++) {
    const A = list[i], B = list[i + 1];
    const x = (A.x + A.tx * A.w * 0.5 + B.x - B.tx * B.w * 0.5) / 2, z = (A.z + A.tz * A.w * 0.5 + B.z - B.tz * B.w * 0.5) / 2;
    add(x, z, (A.tx + B.tx) / 2, (A.tz + B.tz) / 2, (A.th + B.th) / 2);
  }
  return out;
}
function septaSdf(S, ax, y, z) {
  let d = Infinity;
  for (const s of S) {
    const bx = ax - s.a[0], bz = z - s.a[2];
    if (bx * bx + bz * bz > 1.5) continue;
    d = Math.min(d, roundCone(ax, y, z, s.a, s.b, 0.3, 0.07));
  }
  return d;
}
const SEPTA_UP = makeSepta(UP_TEETH, true);
const SEPTA_LO = makeSepta(LO_TEETH, false);
const CONDYLE = [4.95, -2.95, -0.85];
const CONDYLE_R = [0.95, 0.45, 0.52];

// ---------------------------------------------------------------- part SDFs
/** Cranium + face (without the mandible and teeth). Returns [sdf, outer envelope]. */
function craniumBoth(x, y, z) {
  const ax = Math.abs(x);
  // vault: frontal (narrower) + parietal mass (widest) + lower temporal sides
  let d = ellipsoid(x, y, z, 0, 2.0, -1.0, 6.5, 6.9, 8.4);
  d = smin(d, ellipsoid(x, y, z, 0, 4.5, 2.0, 5.3, 4.6, 5.0), 1.5); // upright, rounded forehead
  d = smin(d, ellipsoid(x, y, z, 0, 3.7, -4.0, 7.4, 6.1, 6.4), 2.0); // parietal eminences (max breadth ~14.8 cm)
  d = smin(d, ellipsoid(x, y, z, 0, 0.3, -3.0, 6.5, 4.6, 5.5), 1.5);
  // occipital underside rises toward the back (inion), foramen magnum level in front
  d = smax(d, (-4.6 - 0.4 * (z + 2.5) - y) / 1.077, 1.5);
  // cranial base, pterygoid mass behind the maxilla, mastoids
  d = smin(d, ellipsoid(x, y, z, 0, -2.3, -1.4, 4.4, 2.6, 6.0), 1.5);
  d = smin(d, ellipsoid(x, y, z, 0, -4.4, 1.6, 3.4, 1.9, 2.4), 1.0);
  d = smin(d, roundCone(ax, y, z, [4.8, -2.8, -3.0], [4.7, -4.0, -3.2], 0.8, 0.55), 1.0);
  // upper face, maxilla, zygomatic buttress, alveolar process
  d = smin(d, ellipsoid(x, y, z, 0, -0.7, 3.0, 5.3, 3.2, 5.0), 1.2);
  d = smin(d, ellipsoid(x, y, z, 0, -4.6, 5.0, 2.7, 1.8, 3.0), 1.2);
  d = smin(d, roundCone(ax, y, z, [4.6, -2.7, 4.8], [2.5, -5.2, 5.4], 0.8, 0.45), 1.2);
  d = smin(d, sweep(ALV_UP, ax, y, z), 0.7);
  d = smin(d, septaSdf(SEPTA_UP, ax, y, z), 0.15);
  // zygoma body (cheekbone), prominent and sweeping back into the arch
  d = smin(d, ellipsoid(ax, y, z, 5.15, -2.4, 4.85, 1.65, 1.4, 1.35), 0.9);
  d = smin(d, roundCone(ax, y, z, [5.4, -2.6, 4.6], [6.1, -2.5, 3.0], 0.75, 0.5), 0.6);
  // lateral orbital wall + frontal process of the zygoma (solid behind the lateral rim)
  d = smin(d, ellipsoid(ax, y, z, 4.4, -0.6, 4.3, 1.3, 2.0, 2.2), 1.0);
  d = smin(d, roundCone(ax, y, z, [5.05, -2.1, 5.0], [5.1, 0.9, 5.2], 0.75, 0.6), 0.8);
  // orbital rims, glabella
  d = smin(d, orbitRim(ax, y, z), 1.2);
  d = smin(d, ellipsoid(x, y, z, 0, 1.35, 7.55, 1.6, 0.95, 0.75), 0.8);
  d = smin(d, ellipsoid(ax, y, z, 2.4, 1.45, 7.2, 2.1, 0.65, 0.6), 1.0); // brow ridge
  d = smin(d, roundCone(x * 1.25, y, z, [0, 0.2, 7.95], [0, -2.15, 8.3], 0.45, 0.28), 0.8); // nasal bones
  // additions that are not carved
  const add = sweep(ZYG_ARCH, ax, y, z);
  const env = smin(d, add, 0.5);
  // carve: temporal fossa, glenoid fossa, ear canal, orbits, nasal aperture
  d = ssub(d, ellipsoid(ax, y, z, 6.9, 0.4, 1.3, 1.8, 3.2, 3.6), 1.8);
  d = ssub(d, ellipsoid(ax, y, z, CONDYLE[0], CONDYLE[1], CONDYLE[2], CONDYLE_R[0] + 0.15, CONDYLE_R[1] + 0.12, CONDYLE_R[2] + 0.15), 0.3);
  d = ssub(d, roundCone(ax, y, z, [4.4, -2.85, -2.45], [7, -2.85, -2.45], 0.42, 0.42), 0.15);
  d = ssub(d, orbitCavity(ax, y, z), 0.3);
  const nasal = smax(roundCone2(x, y, 0, -4.35, 0, -2.75, 1.32, 0.6), Math.max(4.6 - z, z - 12), 0.6);
  d = ssub(d, nasal, 0.45);
  d = smin(d, add, 0.5);
  // inside the nasal cavity: septum, conchae, anterior nasal spine
  let inner = rbox(x, y + 3.9, z - 5.2, 0.08, 1.2, 0.7, 0.06);
  inner = Math.min(inner, ellipsoid(ax, y, z, 1.0, -3.6, 5.2, 0.35, 0.3, 1.0));
  inner = Math.min(inner, roundCone(x, y, z, [0, -5.3, 7.4], [0, -5.25, 8.35], 0.22, 0.05));
  d = smin(d, inner, 0.15);
  return [d, Math.min(env, inner)];
}

function mandibleRaw(x, y, z) {
  const ax = Math.abs(x);
  let d = sweep(MAND_BASE, ax, y, z);
  d = smin(d, sweep(MAND_BODY, ax, y, z), 0.9);
  d = smin(d, sweep(ALV_LO, ax, y, z), 1.0);
  d = smin(d, septaSdf(SEPTA_LO, ax, y, z), 0.15);
  d = smin(d, ellipsoid(x, y, z, 0, -9.75, 7.3, 1.5, 1.05, 0.42), 0.8); // fills the incisive fossa (no pit above the chin)
  d = smin(d, ellipsoid(x, y, z, 0, -10.5, 7.55, 1.45, 0.8, 0.5), 0.8); // mental protuberance
  d = smin(d, ellipsoid(ax, y, z, 1.3, -10.85, 7.12, 0.6, 0.48, 0.42), 0.5); // mental tubercles
  d = smin(d, roundCone(ax, y, z, [1.3, -10.85, 7.15], [0, -10.0, 7.68], 0.32, 0.4), 0.5); // mental triangle
  // external oblique line: from the body below the molars up the front of the ramus
  d = smin(d, roundCone(ax, y, z, [3.7, -9.0, 3.9], [4.85, -5.5, 1.2], 0.55, 0.36), 0.9);
  // ramus
  const { c, u, f } = RAMUS;
  const px = ax - c[0], py = y - c[1], pz = z - c[2];
  // the plate leans outward toward the gonial angle (the angles flare)
  const ramus = rbox(px + 0.08 * py, py * u[1] + pz * u[2], py * f[1] + pz * f[2], 0.34, 2.6, 1.45, 0.3);
  d = smin(d, ramus, 0.7);
  d = smin(d, roundCone(ax, y, z, [4.8, -4.7, 1.0], [4.65, -3.55, 1.55], 0.55, 0.22), 0.4); // coronoid
  d = smin(d, roundCone(ax, y, z, [4.95, -4.7, -0.55], [4.95, -3.2, -0.85], 0.5, 0.38), 0.35); // condylar neck
  d = smin(d, ellipsoid(ax, y, z, ...CONDYLE, ...CONDYLE_R), 0.3);
  d = ssub(d, ellipsoid(ax, y, z, 4.85, -3.45, 0.35, 1.4, 0.75, 0.75), 0.25); // mandibular notch
  return d;
}

// Face height: everything below FACE_Y0 is compressed vertically by FACE_K
// (the parts are authored in design space; mesh, anchors and hinge are in model space).
const FACE_Y0 = -1.0, FACE_K = 0.93;
/** Model y -> design y. */
const wy = (y) => (y < FACE_Y0 ? FACE_Y0 + (y - FACE_Y0) / FACE_K : y);
/** Design y -> model y. */
const uy = (y) => (y < FACE_Y0 ? FACE_Y0 + (y - FACE_Y0) * FACE_K : y);
const warped = (f) => (x, y, z) => f(x, wy(y), z) * (y < FACE_Y0 ? FACE_K : 1);
const craniumW = (x, y, z) => { const r = craniumBoth(x, wy(y), z); const k = y < FACE_Y0 ? FACE_K : 1; return [r[0] * k, r[1] * k]; };
const cranium = (x, y, z) => craniumW(x, y, z)[0];
const mandible = warped(mandibleRaw);
const teethUpper = warped((x, y, z) => teethSdf(UP_TEETH, x, y, z));
const teethLower = warped((x, y, z) => teethSdf(LO_TEETH, x, y, z));

// ---------------------------------------------------------------- cervical spine
// Seven cervical vertebrae hanging below the foramen magnum (model space, no
// face warp): C1 (atlas, a ring with lateral masses and the widest transverse
// processes, no body), C2 (axis: body + dens rising into the atlas ring,
// heavy bifid spinous process), C3-C7 (rounded bodies growing downward,
// pedicles + laminae around the canal, slanted articular pillars, transverse
// processes with the foramen transversarium, spinous processes pointing back
// and down, bifid up to C6, C7 the longest). Intervertebral discs fill the
// gaps between the bodies a little recessed (stored as recess, drawn darker).
// Total ~12.8 cm from the cranial base, a slight lordosis (forward bulge in
// the middle) and the lower end a little further back.
/** 2-D ellipse distance approximation (accurate near the outline). */
function ell2(px, pz, rx, rz) {
  const k0 = hyp2(px / rx, pz / rz), k1 = hyp2(px / (rx * rx), pz / (rz * rz));
  return k1 < 1e-9 ? -Math.min(rx, rz) : (k0 * (k0 - 1)) / k1;
}
/** Midline z of the cranial base above the spine (foramen magnum region). */
const FM_Z = -2.4;
const SPINE_TOP_Y = (() => {
  // lowest cranium underside over the atlas footprint, a small gap below it
  let y = Infinity;
  for (const [x, z] of [[0, FM_Z], [0, FM_Z + 1.0], [0, FM_Z - 1.2], [1.45, FM_Z + 0.7], [1.45, FM_Z - 0.3], [2.6, FM_Z + 0.6]]) {
    const hit = march(cranium, [x, -25, z], [0, 1, 0]);
    if (hit) y = Math.min(y, hit[1]);
  }
  return y - 0.12;
})();
const SPINE_LEN = 12.8;
/** Body-centre z at height y: lordosis (forward in the middle) and the lower end further back. */
const spineZ = (y) => {
  const u = clamp((SPINE_TOP_Y - y) / SPINE_LEN, 0, 1);
  return FM_Z + 1.65 + 0.55 * Math.sin(Math.PI * u) - 0.9 * u;
};
// Levels top -> bottom: name, half-height of the body, width scale, transverse half-span, spinous length.
const VERTEBRAE = (() => {
  const out = [];
  let y = SPINE_TOP_Y - 0.55; // atlas centre (lateral masses ~1.1 cm tall)
  out.push({ name: 'C1', yc: y, h: 0.55, s: 1, tp: 3.6, sp: 0 });
  y -= 0.55 + 0.2 + 0.95;
  out.push({ name: 'C2', yc: y, h: 0.95, s: 1, tp: 2.15, sp: 1.6 });
  let prevH = 0.95;
  const typ = [[0.64, 1.0, 2.4, 1.15], [0.66, 1.05, 2.5, 1.25], [0.68, 1.1, 2.6, 1.45], [0.7, 1.2, 2.8, 1.85], [0.72, 1.3, 3.3, 2.75]];
  typ.forEach(([h, s, tp, sp], i) => {
    y -= prevH + 0.5 + h; // disc ~0.5 cm
    out.push({ name: `C${i + 3}`, yc: y, h, s, tp, sp });
    prevH = h;
  });
  for (const V of out) V.zb = spineZ(V.yc);
  return out;
})();
const SPINE_BOTTOM_Y = VERTEBRAE[6].yc - VERTEBRAE[6].h;

/** Spinous process from the back of the arch, down and back; bifid tip (C2-C6) or a knob (C7). */
function spinous(V, ax, ly, lz, cz) {
  const L = V.sp;
  const a = [0, -0.05, cz - 0.85], b = [0, -0.3 - 0.28 * L, cz - 0.85 - L];
  let d = roundCone(ax * 1.35, ly, lz, a, b, 0.38, 0.27);
  if (V.name === 'C7') d = smin(d, ellipsoid(ax, ly, lz, 0, b[1] - 0.05, b[2], 0.38, 0.32, 0.3), 0.2);
  else d = smin(d, ellipsoid(ax, ly, lz, 0.26, b[1] - 0.05, b[2] + 0.05, 0.24, 0.26, 0.26), 0.15);
  return d;
}
/** Body, arch, pillars, transverse and spinous processes of C2-C7 (local: ly, lz about the body centre). */
function typicalVertebra(V, ax, ly, lz) {
  const s = V.s, bw = 0.9 * s, bd = 0.78 * s, bh = V.h;
  // body: rounded elliptic cylinder, slightly waisted, uncinate lips on the top sides
  const waist = 1 - 0.06 * (1 - (ly / bh) ** 2);
  let d = smax(ell2(ax / waist, lz / waist, bw, bd) * waist, Math.abs(ly) - bh, 0.28);
  d = smin(d, ellipsoid(ax, ly, lz, bw * 0.82, bh - 0.02, -0.15, 0.22, 0.2, 0.42), 0.15);
  // canal ring: pedicles + laminae
  const cz = -bd - 0.68;
  let ring = smax(ell2(ax, lz - cz, 1.42 * Math.sqrt(s), 1.02), -ell2(ax, lz - cz, 1.08, 0.7), 0.12);
  ring = smax(ring, Math.abs(ly + 0.08) - 0.4, 0.18);
  d = smin(d, ring, 0.25);
  // articular pillars, slanted like the facets
  d = smin(d, roundCone(ax, ly, lz, [1.32 * s, bh + 0.2, cz + 0.6], [1.32 * s, -bh - 0.2, cz - 0.05], 0.42, 0.42), 0.25);
  // transverse processes with anterior / posterior tubercles and the foramen transversarium
  const tip = [V.tp, -0.08, -0.7];
  d = smin(d, roundCone(ax, ly, lz, [0.7 * s, 0.08, -0.35], tip, 0.38, 0.28), 0.3);
  d = smin(d, ellipsoid(ax, ly, lz, tip[0] - 0.05, tip[1] - 0.05, tip[2], 0.28, 0.24, 0.42), 0.15);
  d = ssub(d, roundCone(ax, ly, lz, [1.42 * s, 1, -0.62], [1.42 * s, -1, -0.62], 0.19, 0.19), 0.06);
  d = smin(d, spinous(V, ax, ly, lz, cz), 0.25);
  if (V.name === 'C2') {
    // dens rising into the atlas ring, broad superior facets
    d = smin(d, roundCone(ax, ly, lz, [0, bh, -0.05], [0, bh + 1.45, -0.05], 0.48, 0.3), 0.3);
    d = smin(d, ellipsoid(ax, ly, lz, 1.2, bh - 0.05, -0.6, 0.62, 0.3, 0.6), 0.25);
  }
  return d;
}
/** C1: anterior and posterior arches around the canal, lateral masses, the widest transverse processes. */
function atlas(V, ax, ly, lz) {
  const cz = -1.0;
  let ring = smax(ell2(ax, lz - cz, 1.78, 1.78), -ell2(ax, lz - cz, 1.36, 1.42), 0.12);
  ring = smax(ring, Math.abs(ly) - 0.36, 0.15);
  let d = ring;
  d = smin(d, ellipsoid(ax, ly, lz, 1.45, 0, cz + 0.3, 0.62, V.h, 0.95), 0.3); // lateral masses
  d = smin(d, ellipsoid(ax, ly, lz, 0, 0, cz + 1.78, 0.5, 0.45, 0.3), 0.2); // anterior tubercle
  d = smin(d, ellipsoid(ax, ly, lz, 0, -0.05, cz - 1.78, 0.45, 0.36, 0.3), 0.2); // posterior tubercle
  const tip = [V.tp, -0.05, cz + 0.05];
  d = smin(d, roundCone(ax, ly, lz, [1.7, 0, cz + 0.2], tip, 0.42, 0.3), 0.3);
  d = smin(d, ellipsoid(ax, ly, lz, tip[0], tip[1] - 0.03, tip[2], 0.38, 0.36, 0.48), 0.2);
  d = ssub(d, roundCone(ax, ly, lz, [2.15, 1, cz + 0.15], [2.15, -1, cz + 0.15], 0.21, 0.21), 0.06);
  return d;
}
const SPINE_BOX = { c: [0, (SPINE_TOP_Y + SPINE_BOTTOM_Y) / 2 - 0.6, FM_Z - 0.6], h: [3.9, (SPINE_TOP_Y - SPINE_BOTTOM_Y) / 2 + 1.6, 3.6] };
/** Vertebrae only (no discs). */
function vertebrae(x, y, z) {
  const B = SPINE_BOX;
  const box = rbox(x - B.c[0], y - B.c[1], z - B.c[2], B.h[0], B.h[1], B.h[2], 0.5);
  if (box > 0.3) return box;
  const ax = Math.abs(x);
  let d = Infinity;
  for (const V of VERTEBRAE) {
    const ly = y - V.yc;
    if (Math.abs(ly) > 3.4) { d = Math.min(d, Math.abs(ly) - 3.2); continue; }
    d = Math.min(d, V.name === 'C1' ? atlas(V, ax, ly, z - V.zb) : typicalVertebra(V, ax, ly, z - V.zb));
  }
  return d;
}
/** Intervertebral discs between the bodies of C2-C7, slightly narrower than the bodies. */
function discs(x, y, z) {
  const ax = Math.abs(x);
  let d = Infinity;
  for (let i = 1; i < 6; i++) {
    const A = VERTEBRAE[i], B = VERTEBRAE[i + 1];
    const top = A.yc - A.h, bot = B.yc + B.h, yc = (top + bot) / 2, s = (A.s + B.s) / 2;
    const ly = y - yc;
    if (Math.abs(ly) > 1.5) { d = Math.min(d, Math.abs(ly) - 1.4); continue; }
    const lz = z - spineZ(yc);
    d = Math.min(d, smax(ell2(ax, lz, 0.84 * s, 0.72 * s), Math.abs(ly) - ((top - bot) / 2 + 0.12), 0.12));
  }
  return d;
}
const spine = (x, y, z) => Math.min(vertebrae(x, y, z), discs(x, y, z));
const scene = (x, y, z) => Math.min(cranium(x, y, z), mandible(x, y, z), teethUpper(x, y, z), teethLower(x, y, z), spine(x, y, z));

// ---------------------------------------------------------------- surface nets
function gradient(f, x, y, z, e = 0.01) {
  return [f(x + e, y, z) - f(x - e, y, z), f(x, y + e, z) - f(x, y - e, z), f(x, y, z + e) - f(x, y, z - e)];
}
function surfaceNets(f, bmin, bmax, h) {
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
function openness(x, y, z, nx, ny, nz) {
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
function cullHidden(m, other) {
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

// ---------------------------------------------------------------- build
const bone = (x, y, z) => Math.min(cranium(x, y, z), mandible(x, y, z));
const PARTS = [
  { name: 'cranium', f: cranium, env: (x, y, z) => craniumW(x, y, z)[1], bmin: [-7.8, -7.4, -12.2], bmax: [7.8, 9.8, 10.2], h: 0.32, color: [0.89, 0.84, 0.72] },
  { name: 'mandible', f: mandible, env: null, hiddenBy: cranium, bmin: [-6.2, -12.2, -2.2], bmax: [6.2, -1.6, 8.9], h: 0.23, color: [0.89, 0.84, 0.72] },
  { name: 'teethUpper', f: teethUpper, env: null, hiddenBy: bone, bmin: [-3.6, -7.6, 2.4], bmax: [3.6, -5.4, 8.8], h: 0.115, color: [0.93, 0.9, 0.8] },
  { name: 'teethLower', f: teethLower, env: null, hiddenBy: bone, bmin: [-3.6, -9.2, 2.4], bmax: [3.6, -6.8, 8.6], h: 0.115, color: [0.93, 0.9, 0.8] },
  // discs marked as a shallow recess (drawn darker than the bone)
  { name: 'spine', f: spine, env: null, recess: (x, y, z) => (discs(x, y, z) < vertebrae(x, y, z) - 0.01 ? 0.16 : 0), hiddenBy: bone, bmin: [-4.6, SPINE_BOTTOM_Y - 2.2, -8.2], bmax: [4.6, SPINE_TOP_Y + 0.7, 1.8], h: 0.31, color: [0.89, 0.84, 0.72] },
];

const t0 = Date.now();
const allPos = [], allNor = [], allUv = [], allIdx = [], parts = [], stats = [];
let vbase = 0, spineFirstVertex = 0;
for (const part of PARTS) {
  if (part.name === 'spine') spineFirstVertex = vbase;
  const raw = surfaceNets(part.f, part.bmin, part.bmax, part.h);
  const m = part.hiddenBy ? cullHidden(raw, part.hiddenBy) : raw;
  const nv = m.pos.length / 3;
  for (let v = 0; v < nv; v++) {
    const x = m.pos[v * 3], y = m.pos[v * 3 + 1], z = m.pos[v * 3 + 2];
    const nx = m.nor[v * 3], ny = m.nor[v * 3 + 1], nz = m.nor[v * 3 + 2];
    allPos.push(x, y, z);
    allNor.push(nx, ny, nz);
    const recess = part.env ? clamp(-part.env(x, y, z) / 4, 0, 1) : part.recess ? part.recess(x, y, z) : 0;
    allUv.push(openness(x, y, z, nx, ny, nz), recess);
  }
  parts.push({ name: part.name, firstIndex: allIdx.length, indexCount: m.tris.length, textured: false, color: part.color });
  for (const i of m.tris) allIdx.push(i + vbase);
  vbase += nv;
  stats.push(`${part.name}: grid ${m.grid.join('x')} @ ${part.h * 10} mm, ${nv} verts, ${m.tris.length / 3} tris`);
}
if (vbase >= 65536) throw new Error(`too many vertices for uint16 indices: ${vbase}`);

// ---------------------------------------------------------------- anchors (ray casts on the SDF)
function march(f, o, dir, maxT = 30) {
  let t = 0;
  for (let i = 0; i < 400 && t < maxT; i++) {
    const d = f(o[0] + dir[0] * t, o[1] + dir[1] * t, o[2] + dir[2] * t);
    if (d < 1e-4) return [o[0] + dir[0] * t, o[1] + dir[1] * t, o[2] + dir[2] * t];
    t += Math.max(d * 0.7, 2e-4);
  }
  return null;
}
const r3 = (p) => p.map((c) => Math.round(c * 1000) / 1000);
function eyeAnchor(sign) {
  const { o, l, u, f, hx, hy } = ORBIT;
  // front of the rim at its four sides, cast along -forward
  const zs = [];
  for (const [a, b] of [[hx + 0.1, 0], [-hx - 0.1, 0], [0, hy + 0.1], [0, -hy - 0.1]]) {
    const p = [o[0] + l[0] * a + u[0] * b + f[0] * 10, o[1] + l[1] * a + u[1] * b + f[1] * 10, o[2] + l[2] * a + u[2] * b + f[2] * 10];
    const hit = march(cranium, p, [-f[0], -f[1], -f[2]]);
    zs.push((hit[0] - o[0]) * f[0] + (hit[1] - o[1]) * f[1] + (hit[2] - o[2]) * f[2]);
  }
  const off = zs.reduce((a, b) => a + b, 0) / zs.length;
  return r3([sign * (o[0] + f[0] * off), o[1] + f[1] * off, o[2] + f[2] * off]);
}
function noseTipAnchor() {
  let prev = null;
  for (let y = 0.5; y > -4; y -= 0.01) {
    const hit = march(cranium, [0, y, 20], [0, 0, -1]);
    if (prev && hit[2] < prev[2] - 1) return r3([0, prev[1], prev[2]]);
    prev = hit;
  }
  throw new Error('nasal aperture not found');
}
function chinAnchor() {
  let best = null;
  for (let z = 5; z < 9.5; z += 0.01) {
    const hit = march(mandible, [0, -20, z], [0, 1, 0]);
    if (hit && (!best || hit[1] < best[1])) best = hit;
  }
  return r3([0, best[1], best[2]]);
}
function mouthAnchor() {
  const ci = UP_TEETH[0], li = LO_TEETH[0];
  const mid = uy((ci.edge + li.edge) / 2);
  const top = march(teethUpper, [0.2, mid, ci.z], [0, 1, 0]);
  const bot = march(teethLower, [0.2, mid, li.z], [0, -1, 0]);
  const fu = march(teethUpper, [0.2, top[1] + 0.25, 20], [0, 0, -1]);
  const fl = march(teethLower, [0.2, bot[1] - 0.25, 20], [0, 0, -1]);
  return r3([0, (top[1] + bot[1]) / 2, (fu[2] + fl[2]) / 2]);
}
const anchors = {
  eyeL: eyeAnchor(1),
  eyeR: eyeAnchor(-1),
  noseTip: noseTipAnchor(),
  chin: chinAnchor(),
  mouth: mouthAnchor(),
  jawHinge: r3([0, uy(CONDYLE[1]), CONDYLE[2]]),
};

// ---------------------------------------------------------------- write
const n = vbase, m = allIdx.length;
const bmin = [Infinity, Infinity, Infinity], bmax = [-Infinity, -Infinity, -Infinity];
// skull bounds (the spine is reported separately)
for (let v = 0; v < spineFirstVertex; v++) for (let c = 0; c < 3; c++) { bmin[c] = Math.min(bmin[c], allPos[v * 3 + c]); bmax[c] = Math.max(bmax[c], allPos[v * 3 + c]); }
const smin3 = [Infinity, Infinity, Infinity], smax3 = [-Infinity, -Infinity, -Infinity];
for (let v = spineFirstVertex; v < n; v++) for (let c = 0; c < 3; c++) { smin3[c] = Math.min(smin3[c], allPos[v * 3 + c]); smax3[c] = Math.max(smax3[c], allPos[v * 3 + c]); }
const posB = Buffer.from(new Float32Array(allPos).buffer);
const norB = Buffer.from(new Float32Array(allNor).buffer);
const uvB = Buffer.from(new Uint16Array(allUv.map((u) => Math.round(clamp(u, 0, 1) * 65535))).buffer);
const idxB = Buffer.from(new Uint16Array(allIdx).buffer);
let off = 0;
const range = (b) => { const r = { byteOffset: off, byteLength: b.length }; off += b.length; return r; };
const layout = { positions: range(posB), normals: range(norB), uvs: range(uvB), indices: range(idxB) };
const bin = Buffer.concat([posB, norB, uvB, idxB]);
const header = {
  version: 2,
  units: 'cm',
  note: 'Original procedural skull (SDF + surface nets, scripts/build-procedural-skull.mjs), +Y up, +Z front. No texture: uv.x = ambient openness 0..1 (0 = occluded crevice), uv.y = recess depth below the outer envelope / 4 cm (orbits, nasal cavity; 0.16 on the intervertebral discs of the spine). bounds: the skull without the spine; spine.top / spine.bottom: the axis ends of the cervical column (model cm). jawHinge = midpoint of the condyle centres (jaw rotation axis is x through it).',
  vertexCount: n,
  indexCount: m,
  indexType: 'uint16',
  uvType: 'unorm16',
  layout,
  parts,
  bounds: { min: r3(bmin), max: r3(bmax) },
  anchors,
  spine: { top: r3([0, SPINE_TOP_Y, spineZ(SPINE_TOP_Y)]), bottom: r3([0, SPINE_BOTTOM_Y, spineZ(SPINE_BOTTOM_Y)]), bounds: { min: r3(smin3), max: r3(smax3) } },
};
writeFileSync(join(OUT, 'skull.bin'), bin);
writeFileSync(join(OUT, 'skull.json'), JSON.stringify(header, null, 1) + '\n');
console.log(stats.join('\n'));
console.log(`total ${n} verts, ${m / 3} tris, bin ${(bin.length / 1024).toFixed(0)} KiB, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log('bounds', header.bounds, '\nanchors', anchors);
