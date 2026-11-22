// Original procedural horror jack-o'-lantern head, authored from scratch for
// this project (no external models, scans or textures): a signed distance
// field of a rotting pumpkin, polygonized with our surface-nets mesher
// (scripts/lib/sdf-mesh.mjs), plus generated tube / ellipsoid meshes for the
// pulp.
//
//   - the shell is lopsided and sagging: ten uneven ribs of varying width and
//     depth wandering over the height, the lower half bulging under its own
//     weight, broad lumps, soft rotten dents and a caved-in crater with
//     wrinkled rims on the wearer's right lower cheek;
//   - the face is hand-hacked: every outline is jittered and chipped
//     (ragged()), the knife walls wander through the 2.5 cm wall (chatter
//     noise) with an uneven bevel at the skin; narrow slanted angry eyes (the
//     wearer's left one larger and lower), a ragged nose hole and a huge wide
//     grin with a sagging lower lip and crooked, leaning, snapped teeth;
//   - the lower jaw is a separate part: the wall below a split line that runs
//     through the mouth between the upper and lower teeth and on past the
//     corners as a ragged crack down the cheeks, in front of a plane behind
//     the face; it rotates about anchors.jawHinge with the user's jaw;
//   - a gnarled, twisted, dried stem bent over sideways, split into fibres at
//     its broken end;
//   - stringy pulp strands spanning and dangling in the eye and mouth openings
//     and hanging from the ceiling inside, with a few seeds (parts pulp and
//     seeds; the mouth strands stretch with the jaw).
//
// Writes (mask-asset layout, see src/passes/maskAsset.ts):
//   public/models/pumpkin.json   header (counts, byte layout, parts, bounds, anchors, candle, drips, jaw)
//   public/models/pumpkin.bin    Float32 positions (cm), Float32 normals, Unorm16 UVs, Uint16 indices
//
// Model space is MediaPipe's canonical face space (cm; +Y up, +Z out of the
// face, +X = the wearer's left). The anchors are the nominal (symmetric) eye
// positions, nose, mouth and chin on the outer skin, so the fit stays close
// to the identity while the carved holes themselves are uneven.
// Parts (one shared vertex buffer): shell (outer skin above the jaw split),
// interior (inner wall and cut faces above the split), jaw (everything below
// it: skin, cut faces, inner wall), stem, pulp (strands), seeds.
// UV channel (no image texture): u = ambient openness 0..1; v on shell /
// interior / jaw = wall coordinate by the vertex's own surface: skin 0..0.5
// (0.5 x edge proximity: 0.5 at the edge of an opening or the crack, 0 from
// RIM cm away), cut faces 0.5..1 (0.5 at the outer skin, 1 at the inner
// wall), inner wall 1; stem: 0; pulp / seeds: v = jaw weight (0 rigid, 1
// follows the jaw fully; strands spanning the mouth blend along their length).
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
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ---------------------------------------------------------------- body
/** Body centre (canonical cm: a little below the eyes, behind them) and radii (~26 x 21 x 23 cm, squashed). */
const C = [0, -1.3, -3.6];
const R = [12.8, 10.3, 11.3];
/** Rib count, groove depth (fraction of the horizontal radius), wall thickness (cm). */
const RIBS = 10, GROOVE = 0.105, WALL = 2.5;
/** Dimples where the stem enters and at the blossom end: depth, radius (cm). */
const DIMPLE_TOP = [2.0, 3.6], DIMPLE_BOT = [1.2, 3.0];
/** Per-groove depth factors (very uneven ribs). */
const GROOVE_VAR = Array.from({ length: RIBS }, (_, n) => 0.5 + 1.0 * hash3(n, 29, 7));
/** Soft rotten dents: centre xyz, radius, depth (cm). */
const DENTS = [
  [9.6, 3.6, 2.6, 2.6, 0.75], // temple, the wearer's left
  [5.2, 7.6, 3.4, 2.4, 0.5],
  [-6.4, 6.4, 3.2, 2.2, 0.45],
  [-11.6, 0.6, -4.5, 3.2, 0.7],
  [2.8, -10.4, 0.6, 2.6, 0.55],
  [7.5, -6.8, -6.5, 3.0, 0.6],
];
/** The caved-in crater: the wearer's right lower cheek / jaw corner. Centre xyz, radius, depth (cm). */
const COLLAPSE = [-9.3, -6.3, 1.6, 4.2, 2.6];

const warp = (t) => 0.17 * Math.sin(t + 0.8) + 0.08 * Math.sin(2 * t + 2.1) + 0.05 * Math.sin(3 * t + 0.4);
/** Lobe shape at azimuth theta (0 = front) and height py: radial factor. */
function lobes(theta, py) {
  // uneven rib widths: warp the azimuth; the ribs wander a little over the height
  const tw = theta + warp(theta) - warp(0) + 0.05 * Math.sin(py * 0.22 + 2 * theta);
  const s = Math.sin((RIBS * tw) / 2 + Math.PI / 2);
  const u = Math.sqrt(s * s + 0.01) / Math.sqrt(1.01); // |s| with a hairline rounding in the crease
  const g = (1 - u) * (1 - u); // 1 in the crease (V-shaped), 0 mid-rib (round)
  const n = (((Math.round((RIBS * tw) / (2 * Math.PI) + 0.5) % RIBS) + RIBS) % RIBS);
  const bulge = 1 + 0.03 * Math.sin(3 * theta + 0.5) + 0.018 * Math.sin(5 * theta + 2.6) + 0.015 * Math.sin(1.7 * theta + 1.2);
  return bulge * (1 - GROOVE * GROOVE_VAR[n] * g);
}

/** Outer skin SDF (approximate, accurate near the surface). */
function outer(x, y, z) {
  // a lean: the top sits ~0.9 cm to the wearer's right and slightly back
  const lean = clamp((y - C[1]) / R[1], -1.2, 1.2);
  const px = x - C[0] + 0.9 * lean, py = y - C[1], pz = z - C[2] + 0.4 * lean;
  const rho = hyp2(px, pz);
  // lopsided (the wearer's left half fuller), the lower half sagging outward
  const low = clamp(-py / R[1], 0, 1);
  const m = lobes(Math.atan2(px, pz), py) * (1 + 0.07 * low * low) * (1 + 0.035 * Math.tanh(px / 5) - 0.02 * Math.tanh(pz / 8) * Math.tanh(px / 6));
  // dimples: pull the surface toward the centre near the axis, top and bottom
  const top = clamp((py + 2) / 4, 0, 1), sTop = top * top * (3 - 2 * top);
  const dTop = DIMPLE_TOP[0] * Math.exp(-((rho / DIMPLE_TOP[1]) ** 2));
  const dBot = DIMPLE_BOT[0] * Math.exp(-((rho / DIMPLE_BOT[1]) ** 2));
  const qy = py + mix(-dBot, dTop, sTop);
  const ry = R[1] * (py < 0 ? 0.92 : 1.0 - 0.05 * Math.tanh(px / 6)); // flatter where it sits, sloping top
  let d = ellipsoid(px / m, qy, pz / m, 0, 0, 0, R[0], ry, R[2]) * m;
  // lumps: broad, low bumps, a little damped on the carved face
  const lump = 0.6 * (vnoise(x * 0.17 + 3.1, y * 0.17, z * 0.17) - 0.5) + 0.28 * (vnoise(x * 0.42, y * 0.42 + 5.3, z * 0.42) - 0.5) + 0.1 * (vnoise(x * 1.1 + 2, y * 1.1, z * 1.1) - 0.5);
  const faceZone = clamp((pz / R[2] - 0.45) / 0.3, 0, 1) * (1 - clamp((Math.abs(py) - 7) / 3, 0, 1));
  d += lump * (1 - 0.5 * faceZone);
  // soft rotten dents
  for (const [cx, cy, cz, r, dep] of DENTS) {
    const q = ((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2) / (r * r);
    if (q < 9) d += dep * Math.exp(-q);
  }
  // the caved-in crater: a flat rotten floor, wrinkled folded rims
  const [cx, cy, cz, cr, cd] = COLLAPSE;
  const q = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2) / cr;
  if (q < 1.7) {
    d += cd * (1 - sstep(0.3, 1.05, q));
    const fold = Math.exp(-(((q - 0.85) / 0.28) ** 2));
    d += fold * 0.55 * (vnoise(x * 0.85 + 7, y * 0.85, z * 0.85) - 0.5) * 2 + (1 - sstep(0.2, 0.8, q)) * 0.3 * (vnoise(x * 1.4, y * 1.4 + 2, z * 1.4) - 0.5);
  }
  return d;
}

// ---------------------------------------------------------------- carving
/** Polygon with its bounding box (for a cheap far-away distance bound). */
function makePoly(P) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of P) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { P, bb: [x0, y0, x1, y1] };
}
/** 2-D signed distance to a simple polygon (negative inside; any winding, may be concave); a lower bound beyond 3 cm. */
function poly2(px, py, Q) {
  const [x0, y0, x1, y1] = Q.bb;
  const ox = Math.max(x0 - px, 0, px - x1), oy = Math.max(y0 - py, 0, py - y1);
  if (ox > 3 || oy > 3) return hyp2(ox, oy);
  const P = Q.P;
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
/**
 * Hand-hacked outline: every edge subdivided every ~seg cm, the new points
 * jittered across the edge by up to amp cm, some chipped out further (knife
 * slips). The original corners stay sharp.
 */
function ragged(P, seed, seg, amp) {
  const out = [];
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    out.push(a);
    const ex = b[0] - a[0], ey = b[1] - a[1], len = hyp2(ex, ey);
    const n = Math.max(1, Math.round(len / seg));
    const nx = -ey / len, ny = ex / len;
    for (let k = 1; k < n; k++) {
      const t = (k + 0.5 * (hash3(seed, i, k) - 0.5)) / n;
      const chip = hash3(seed + 13, i, k) < 0.18 ? 2.2 : 1;
      const o = amp * (2 * hash3(seed + 7, i, k) - 1) * chip;
      out.push([a[0] + ex * t + nx * o, a[1] + ey * t + ny * o]);
    }
  }
  return out;
}
/** Scales, rotates (degrees) and moves a polygon's centroid to `to`; mirror flips x (the other eye). */
function place(P, s, deg, to, mirror = false) {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a);
  let Q = P.map(([x, y]) => [s * (x * c - y * sn), s * (x * sn + y * c)]);
  if (mirror) Q = Q.map(([x, y]) => [-x, y]).reverse();
  const [cx, cy] = centroid(Q);
  return Q.map(([x, y]) => [x - cx + to[0], y - cy + to[1]]);
}

/** Nominal eye centres (the fit anchors, symmetric); the carved holes are uneven around them. */
const EYE_NOM = [3.55, 2.62];
/**
 * An angry slanted eye (the wearer's left, +x): a sharp inner point low by
 * the nose, the top edge rising outward like a frown, a blunt outer end, a
 * notch in the lower lid. Narrow: ~2 cm tall.
 */
const EYE_BASE = [[0, 0.3], [1.3, 1.0], [2.6, 1.75], [3.8, 2.3], [4.8, 2.5], [5.45, 2.05], [5.6, 1.35], [5.05, 0.7], [4.0, 0.38], [3.2, 0.72], [2.5, 0.3], [1.3, 0.02]];
/** The wearer's left eye a little larger and lower, the right one smaller, tilted more. */
const EYE_L = makePoly(ragged(place(EYE_BASE, 1.1, -3, [3.7, 2.2]), 11, 0.42, 0.15));
const EYE_R = makePoly(ragged(place(EYE_BASE, 0.94, 5, [-3.45, 2.78], true), 23, 0.42, 0.15));
/** Nose: a ragged, lopsided hole. */
const NOSE = makePoly(ragged([[-1.3, -1.95], [-0.45, -1.6], [0.25, -2.15], [1.2, -1.75], [0.6, -0.75], [0.25, 0.4], [-0.3, -0.45]], 31, 0.38, 0.12));

/** Mouth: between an upper and a sagging lower curve meeting in sharp upturned corners (a huge grin). */
const MU = (x) => -3.25 + 0.03 * x * x + 0.035 * x;
const ML = (x) => -8.0 + 0.105 * x * x + 0.02 * x - 0.35 * Math.exp(-((x - 0.8) ** 2) / 6);
function cornerX(sign) {
  let a = 0, b = 12 * sign;
  for (let i = 0; i < 60; i++) { const m = (a + b) / 2; if (ML(m) < MU(m)) a = m; else b = m; }
  return (a + b) / 2;
}
const XC = [cornerX(-1), cornerX(1)];
const MOUTH = (() => {
  const P = [];
  const n = 28;
  for (let i = 0; i <= n; i++) { const x = mix(XC[0], XC[1], i / n); P.push([x, MU(x)]); }
  P.push([XC[1] * 1.025, MU(XC[1]) + 0.3]); // corner overshoot
  for (let i = n; i >= 0; i--) { const x = mix(XC[0], XC[1], i / n); P.push([x, ML(x)]); }
  P.push([XC[0] * 1.025, MU(XC[0]) + 0.25]);
  return makePoly(ragged(P, 41, 0.5, 0.17));
})();
/** Upper teeth hanging from the lip: [centre x, half width, length, tip lean, snapped]. */
const TEETH_UP = [[-6.4, 0.5, 0.9, 0.1, 0], [-4.0, 0.7, 1.9, 0.25, 0], [-1.2, 0.65, 1.6, 0.1, 1], [1.35, 0.75, 2.3, -0.2, 0], [4.1, 0.7, 1.4, 0.35, 1], [6.6, 0.45, 0.8, -0.1, 0]];
/** Lower teeth rising from the sagging lip (they move with the jaw). */
const TEETH_LO = [[-5.3, 0.5, 1.1, 0.1, 0], [-2.6, 0.6, 1.6, -0.2, 0], [0.05, 0.5, 1.0, 0, 1], [2.75, 0.55, 1.8, 0.2, 0], [5.4, 0.55, 1.2, 0.25, 1]];
/** A tooth polygon: root inside the lip wall, crooked tip (pointed or snapped off). dir = -1 hangs down, +1 rises. */
function tooth([cx, hw, len, lean, snap], lip, dir, seed) {
  const root = -dir * 0.55;
  const tipY = lip(cx) + dir * len, tx = cx + lean;
  const tip = snap
    ? [[tx + 0.55 * hw, tipY - dir * 0.35], [tx + 0.15 * hw, tipY - dir * 0.05], [tx - 0.1 * hw, tipY - dir * 0.45], [tx - 0.6 * hw, tipY - dir * 0.15]]
    : [[tx + 0.15 * hw, tipY - dir * 0.4], [tx, tipY], [tx - 0.2 * hw, tipY - dir * 0.5]];
  return makePoly(ragged([[cx - hw, lip(cx - hw) + root], [cx + hw, lip(cx + hw) + root], ...tip], seed, 0.38, 0.07));
}
const TEETH = [...TEETH_UP.map((t, i) => tooth(t, MU, -1, 50 + i)), ...TEETH_LO.map((t, i) => tooth(t, ML, 1, 70 + i))];
function mouth2(x, y) {
  let d = poly2(x, y, MOUTH);
  if (d > 3) return d;
  for (const T of TEETH) d = Math.max(d, -poly2(x, y, T));
  return d;
}
/** 2-D distance to the face openings (negative inside a hole). */
const face2 = (x, y) => Math.min(poly2(x, y, EYE_L), poly2(x, y, EYE_R), poly2(x, y, NOSE), mouth2(x, y));
/** Bevel: the openings widen by ~BEVEL cm (unevenly) over the outer CHAMFER fraction of the wall. */
const BEVEL = 0.4, CHAMFER = 0.4;
/** The carving: the face outline pushed through the front wall only, the knife walls wandering, chamfered at the skin. */
function carve(x, y, z, o = outer(x, y, z)) {
  const back = C[2] + 1.5 - z;
  if (back > 3) return back; // far behind the face: a lower bound is enough
  const cx = x + 0.22 * (vnoise(x * 1.1 + 4, y * 1.1, z * 1.4) - 0.5), cy = y + 0.22 * (vnoise(x * 1.1, y * 1.1 + 9, z * 1.4) - 0.5);
  const s = clamp((o / WALL + CHAMFER) / CHAMFER, 0, 1);
  const bev = BEVEL * (0.45 + 1.1 * vnoise(x * 0.6 + 1, y * 0.6, 2.5));
  return Math.max(face2(cx, cy) - bev * s, back);
}
const CARVE_K = 0.12; // rounds the knife edges a little (and keeps them clean at the grid size)
/** Wall between the outer skin and the inner cavity, minus the carving. */
function shell(x, y, z) {
  const o = outer(x, y, z);
  return smax(Math.max(o, -(o + WALL)), -carve(x, y, z, o), CARVE_K);
}

// ---------------------------------------------------------------- jaw split
/** Hole intervals [lo, hi] of the mouth (with its teeth) on the vertical line at x. */
function mouthSpans(x) {
  const iv = [];
  let inside = false, a = 0;
  for (let y = -10.5; y <= 1; y += 0.02) {
    const h = mouth2(x, y) < 0;
    if (h && !inside) { a = y; inside = true; } else if (!h && inside) { iv.push([a, y]); inside = false; }
  }
  return iv;
}
/** The split line's height at x: mid-hole inside the mouth (between the upper and lower teeth), a ragged crack down the cheeks beyond the corners. */
const SPLIT_X0 = -16, SPLIT_DX = 0.05;
const SPLIT = (() => {
  const out = [];
  let multi = 0;
  for (let x = SPLIT_X0; x <= -SPLIT_X0 + 1e-9; x += SPLIT_DX) {
    const iv = mouthSpans(x);
    if (iv.length) {
      if (iv.length > 1) multi++;
      const [a, b] = iv.reduce((p, q) => (q[1] - q[0] > p[1] - p[0] ? q : p));
      out.push((a + b) / 2);
      continue;
    }
    const xc = x < 0 ? XC[0] : XC[1];
    const d = Math.max(Math.abs(x) - Math.abs(xc), 0);
    const jit = (1.1 * (vnoise(x * 1.3 + 30, 0.5, 0.5) - 0.5) + 0.5 * (vnoise(x * 3.7 + 9, 0.5, 0.5) - 0.5)) * clamp(d / 0.6, 0, 1);
    out.push(MU(xc) - 0.5 * d - 0.3 * d * d + jit);
  }
  if (multi) console.log(`jaw split: ${multi} columns with tooth slivers (split through the largest hole)`);
  return out;
})();
function splitY(x) {
  const f = clamp((x - SPLIT_X0) / SPLIT_DX, 0, SPLIT.length - 1.001);
  const i = Math.floor(f), t = f - i;
  return mix(SPLIT[i], SPLIT[i + 1], t);
}
/** Jaw plane behind the face (model z) and the hinge (x axis through it). */
const JAW_BACK = -2.2;
const HINGE = [0, -2.6, -5.4];
/** Jaw region (negative inside): below the split line, in front of JAW_BACK. */
const jawRegion = (x, y, z) => Math.max(y - splitY(x), JAW_BACK - z);
/** Each side of the split keeps a hairline gap of GAP cm (the crack). */
const GAP = 0.04;
const rigidShell = (x, y, z) => Math.max(shell(x, y, z), GAP - jawRegion(x, y, z));
const jawShell = (x, y, z) => Math.max(shell(x, y, z), jawRegion(x, y, z) + GAP);

// ---------------------------------------------------------------- stem
/** Stem centreline: up out of the top dimple, thick, twisting and bending over sideways to the wearer's left. [x, y, z, r]. */
const STEM = [
  [-0.6, 6.4, -3.9, 2.1], [-0.2, 8.3, -4.0, 1.8], [0.9, 9.9, -4.3, 1.5], [2.4, 11.0, -4.8, 1.3],
  [4.0, 11.5, -5.2, 1.12], [5.5, 11.4, -5.6, 0.98], [6.7, 10.8, -5.9, 0.88],
];
const STEM_LEN = [0];
for (let i = 1; i < STEM.length; i++) {
  const a = STEM[i - 1], b = STEM[i];
  STEM_LEN.push(STEM_LEN[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
}
const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** Split fibres splaying out of the broken end: [start, end, r0, r1]. */
const FIBRES = (() => {
  const E = STEM[STEM.length - 1], P = STEM[STEM.length - 2];
  const dir = norm([E[0] - P[0], E[1] - P[1], E[2] - P[2]]);
  const e1 = norm(cross(dir, [0, 0, 1])), e2 = cross(dir, e1);
  return Array.from({ length: 8 }, (_, i) => {
    const a = (i * 2 * Math.PI) / 8 + 0.4 + 0.5 * hash3(i, 3, 3);
    const off = [0, 1, 2].map((c) => Math.cos(a) * e1[c] + Math.sin(a) * e2[c]);
    const rr = 0.35 + 0.2 * hash3(i, 4, 4), len = 0.5 + 0.6 * hash3(i, 5, 5), spread = 0.12 + 0.25 * hash3(i, 6, 6);
    const start = [0, 1, 2].map((c) => E[c] - dir[c] * 0.6 + off[c] * rr * 0.9);
    const end = [0, 1, 2].map((c) => E[c] + dir[c] * len + off[c] * (rr + spread) - (c === 1 ? 0.35 * hash3(i, 7, 7) : 0));
    return [start, end, 0.3, 0.12 + 0.06 * hash3(i, 8, 8)];
  });
})();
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
  // flared, fibrous foot where it grows out of the flesh
  d = smin(d, roundCone(x, y, z, [-0.6, 7.0, -3.9], [-0.4, 8.5, -4.0], 2.8, 1.8), 0.7);
  // gnarled, twisted angular ridges around the local axis, deep dry cracks between
  const a = STEM[bi], b = STEM[bi + 1];
  let ax = b[0] - a[0], ay = b[1] - a[1], az = b[2] - a[2];
  const al = Math.hypot(ax, ay, az); ax /= al; ay /= al; az /= al;
  const ox = x - (a[0] + (b[0] - a[0]) * bt), oy = y - (a[1] + (b[1] - a[1]) * bt), oz = z - (a[2] + (b[2] - a[2]) * bt);
  let e1x = 0, e1y = az, e1z = -ay;
  const e1l = Math.hypot(e1y, e1z) || 1; e1y /= e1l; e1z /= e1l;
  const e2x = ay * e1z - az * e1y, e2y = az * e1x - ax * e1z, e2z = ax * e1y - ay * e1x;
  const ang = Math.atan2(ox * e2x + oy * e2y + oz * e2z, ox * e1x + oy * e1y + oz * e1z);
  const ridge = Math.abs(Math.cos(3.5 * ang + 0.8 * bs)); // 7 ridges, twisting hard along the stem
  const crack = Math.pow(1 - ridge, 6); // sharp dry cracks in the furrows
  d += 0.26 * (0.5 - ridge) + 0.22 * crack + 0.4 * (vnoise(x * 0.9, y * 0.9 + 11, z * 0.9) - 0.5) + 0.12 * (vnoise(x * 2.2, y * 2.2, z * 2.2 + 4) - 0.5);
  // a long split along the last third, on one side
  const tail = sstep(STEM_LEN[STEM_LEN.length - 1] - 4.5, STEM_LEN[STEM_LEN.length - 1] - 1.5, bs);
  const da = ((((ang - 1.1 + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
  d += tail * 0.45 * Math.exp(-((da / 0.22) ** 2));
  // the broken end splits into fibres
  for (const [s0, s1, r0, r1] of FIBRES) d = smin(d, roundCone(x, y, z, s0, s1, r0, r1) + 0.05 * (vnoise(x * 3, y * 3, z * 3) - 0.5), 0.15);
  return d;
}

const scene = (x, y, z) => Math.min(shell(x, y, z), stem(x, y, z));

// ---------------------------------------------------------------- stump
/**
 * The rotten stump under the pumpkin, in place of the wearer's neck: a thick
 * mass of dark, wet, stringy flesh and twisted vine fibres growing out of
 * the blossom end, flaring toward the collar. Its top is buried in the body
 * (culled); it runs well below the collar line (the shader clips it at the
 * shirt's neckline, src/passes/neckBase.ts, and hangs its lower part
 * upright from the neck pivot). Elliptical (wider than deep), centred under
 * the head's pivot.
 */
const STUMP = { top: [0, -6.5, -3.6], bottom: [0, -23.5, -3.0], r: [6.5, 9.6], flare: [-11.5, -19.5], depth: 0.84 };
function stump(x, y, z) {
  const [T, B] = [STUMP.top, STUMP.bottom];
  const t = clamp((T[1] - y) / (T[1] - B[1]), 0, 1);
  const cz = mix(T[2], B[2], t);
  // sagging flesh under the body, a slightly pinched waist, flaring like roots over the collar and the shoulder slopes
  const f = sstep(STUMP.flare[0], STUMP.flare[1], y);
  const r = STUMP.r[0] + 0.8 - 0.55 * sstep(-9.5, -12.5, y) + 1.9 * sstep(-12.5, -15.8, y) + (STUMP.r[1] - STUMP.r[0] - 2.15) * sstep(-15.8, -19.8, y);
  const pz = (z - cz) / mix(STUMP.depth, 0.72, f);
  // the fibres twist and wander (domain-warped angle)
  const ang = Math.atan2(x, pz) + 0.35 * Math.sin(0.23 * y + 0.6) + 0.5 * (vnoise(x * 0.3, y * 0.18, z * 0.3) - 0.5);
  const ridge = Math.abs(Math.sin(5.5 * ang + 0.2 * y));
  const cord = Math.pow(Math.max(Math.sin(3 * ang - 0.14 * y + 1.3), 0), 5) + 0.8 * Math.pow(Math.max(Math.sin(2 * ang + 0.19 * y + 4.1), 0), 8);
  // lumpy, uneven rotten flesh: broad bulges and smaller knots
  const lump = 1.1 * (vnoise(x * 0.2 + 3, y * 0.2, z * 0.2) - 0.5) + 0.5 * (vnoise(x * 0.5, y * 0.5 + 7, z * 0.5) - 0.5) + 0.2 * (vnoise(x * 1.4, y * 0.9, z * 1.4 + 2) - 0.5);
  const d = (hyp2(x, pz) - r) * 0.8 + 0.5 * (ridge - 0.6) - 0.85 * cord * (0.5 + 0.5 * f) + lump;
  return Math.max(d, B[1] - y, y - T[1]);
}

// ---------------------------------------------------------------- mesh
const t0 = Date.now();
/** Fine grid for the carved front (z > ZC) and the jaw, coarse for the rest; OVERLAP cm shared. */
const ZC = 0.4, OVERLAP = 0.6, H_FINE = 0.23, H_COARSE = 0.5, H_STEM = 0.19;
const BMIN = [-16.5, -13.8, -17.2], BMAX = [16.5, 11.5, 10.6];

/**
 * Drops the flat caps a clipping plane z = zp leaves on a mesh: triangles on
 * the plane, and the corner triangles joining the cap to the wall (near the
 * plane, facing along z; the real wall there faces sideways).
 */
function dropCaps(m, zp, h) {
  const P = m.pos;
  const keep = [];
  for (let t = 0; t < m.tris.length; t += 3) {
    const a = m.tris[t], b = m.tris[t + 1], c = m.tris[t + 2];
    const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
    const wx = P[c * 3] - P[a * 3], wy = P[c * 3 + 1] - P[a * 3 + 1], wz = P[c * 3 + 2] - P[a * 3 + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const nl = Math.hypot(nx, ny, nz);
    const near = [a, b, c].some((v) => Math.abs(P[v * 3 + 2] - zp) < 0.03) && [a, b, c].every((v) => Math.abs(P[v * 3 + 2] - zp) < 1.2 * h);
    if (near && nl > 1e-12 && Math.abs(nz) / nl > 0.6) continue;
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
const rawFine = dropCaps(surfaceNets((x, y, z) => Math.max(rigidShell(x, y, z), ZC - z), [BMIN[0], BMIN[1], ZC - 1], BMAX, H_FINE), ZC, H_FINE);
const rawCoarse = dropCaps(surfaceNets((x, y, z) => Math.max(rigidShell(x, y, z), z - (ZC + OVERLAP)), BMIN, [BMAX[0], BMAX[1], ZC + OVERLAP + 1], H_COARSE), ZC + OVERLAP, H_COARSE);
const rawShell = merge(rawFine, rawCoarse);
console.log('re-oriented', orient(rawShell, rigidShell), 'shell triangles', ((Date.now() - t0) / 1000).toFixed(1), 's');
const rawJaw = surfaceNets(jawShell, [BMIN[0], BMIN[1], JAW_BACK - 0.8], [BMAX[0], 1.2, BMAX[2]], H_FINE);
console.log('re-oriented', orient(rawJaw, jawShell), 'jaw triangles', ((Date.now() - t0) / 1000).toFixed(1), 's');
const rawStem = cullHidden(surfaceNets(stem, [-4.8, 3.0, -10.8], [11.6, 15.0, 0.4], H_STEM), outer); // also drops any of the foot inside the hollow
console.log('re-oriented', orient(rawStem, stem), 'stem triangles');
const H_STUMP = 0.45;
const rawStump = cullHidden(surfaceNets(stump, [-12.8, STUMP.bottom[1] - 0.8, -12.8], [12.8, STUMP.top[1] + 0.8, 6.8], H_STUMP), outer); // the top inside the body is dropped
console.log('re-oriented', orient(rawStump, stump), 'stump triangles');

/** Which surface of the wall a point lies on: 'shell' (outer skin), 'cut' (carving or jaw split) or 'inner'. */
function surfaceKind(x, y, z) {
  const o = outer(x, y, z);
  const dOut = Math.abs(o), dIn = Math.abs(o + WALL), dCut = Math.min(Math.abs(carve(x, y, z, o)), Math.abs(Math.abs(jawRegion(x, y, z)) - GAP));
  if (dOut <= dIn && dOut <= dCut) return 'shell';
  return dCut < dIn ? 'cut' : 'inner';
}

const allPos = [], allNor = [], allUv = [], allIdx = [], parts = [], stats = [];
let vbase = 0;
/** Appends the triangles of `m` (a subset given by `tris`) as one part with its own vertices; uvOf(x, y, z, nx, ny, nz) -> [u, v]. */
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
      allUv.push(...uvOf(x, y, z, nx, ny, nz, v));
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
/** Edge proximity reach on the outer skin around the openings, and along the crack, cm. */
const RIM = 2.2, RIM_CRACK = 1.0;
/**
 * Wall coordinate per vertex (by the vertex's own surface, so a triangle
 * straddling the knife edge blends instead of making a sawtooth): skin
 * 0..0.5 (0.5 * edge proximity), cut faces 0.5..1 (depth through the wall), inner wall 1.
 */
function wallOf(x, y, z) {
  const kind = surfaceKind(x, y, z);
  if (kind === 'inner') return 1;
  if (kind === 'cut') return 0.5 + 0.5 * clamp(-outer(x, y, z) / WALL, 0, 1);
  if (z < C[2] + 2) return 0;
  const hole = 1 - clamp((face2(x, y) - BEVEL) / RIM, 0, 1);
  const crack = z > JAW_BACK ? 1 - clamp(Math.abs(y - splitY(x)) / RIM_CRACK, 0, 1) : 0;
  return 0.5 * Math.max(hole, 0.8 * crack);
}
const wallUv = (x, y, z, nx, ny, nz) => [openness(scene, x, y, z, nx, ny, nz), wallOf(x, y, z)];
const srgb = (hex) => [0, 2, 4].map((i) => Math.round((parseInt(hex.slice(1 + i, 3 + i), 16) / 255) * 1000) / 1000);
addPart('shell', rawShell, shellTris, wallUv, srgb('#B5521A'));
addPart('interior', rawShell, innerTris, wallUv, srgb('#D9B061'));
addPart('jaw', rawJaw, rawJaw.tris, wallUv, srgb('#B5521A'));
addPart('stem', rawStem, rawStem.tris, (x, y, z, nx, ny, nz) => [openness(scene, x, y, z, nx, ny, nz), 0], srgb('#4A4030'));
console.log('wall parts done', ((Date.now() - t0) / 1000).toFixed(1), 's');

// ---------------------------------------------------------------- pulp
/** Outer skin depth at (x, y) (front surface, no carving). */
const skinZ = (x, y) => {
  const hit = march(outer, [x, y, 30], [0, 0, -1], 40);
  if (!hit) throw new Error(`no front surface at ${x}, ${y}`);
  return hit[2];
};
const innerF = (x, y, z) => -(outer(x, y, z) + WALL);
/** First y from y0 stepping by dy where the 2-D opening fn turns to wall. */
function holeEdge(fn, x, y0, dy) {
  let y = y0;
  for (let i = 0; i < 600 && fn(x, y) < 0; i++) y += dy;
  return y;
}
/** Tube along a polyline; radius(t), weight(t) per ring; closed tip when tipCap. */
function tube(pts, radius, weight, ao, tipCap, sides = 7) {
  const pos = [], nor = [], uv = [], tris = [];
  const n = pts.length;
  let e1 = null;
  for (let k = 0; k < n; k++) {
    const a = pts[Math.max(k - 1, 0)], b = pts[Math.min(k + 1, n - 1)];
    const T = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
    if (!e1) e1 = norm(cross(T, Math.abs(T[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
    else { const d = e1[0] * T[0] + e1[1] * T[1] + e1[2] * T[2]; e1 = norm([e1[0] - d * T[0], e1[1] - d * T[1], e1[2] - d * T[2]]); }
    const e2 = cross(T, e1);
    const t = k / (n - 1), r = radius(t);
    for (let j = 0; j < sides; j++) {
      const a2 = (j / sides) * 2 * Math.PI;
      const dn = [0, 1, 2].map((c) => Math.cos(a2) * e1[c] + Math.sin(a2) * e2[c]);
      pos.push(pts[k][0] + dn[0] * r, pts[k][1] + dn[1] * r, pts[k][2] + dn[2] * r);
      nor.push(...dn);
      uv.push(ao, weight(t));
    }
  }
  for (let k = 0; k < n - 1; k++)
    for (let j = 0; j < sides; j++) {
      const a = k * sides + j, b = k * sides + ((j + 1) % sides), c = (k + 1) * sides + ((j + 1) % sides), d = (k + 1) * sides + j;
      tris.push(a, b, c, a, c, d);
    }
  if (tipCap) {
    const P = pts[n - 1], Q = pts[n - 2];
    const T = norm([P[0] - Q[0], P[1] - Q[1], P[2] - Q[2]]);
    const tip = pos.length / 3;
    pos.push(P[0] + T[0] * radius(1), P[1] + T[1] * radius(1), P[2] + T[2] * radius(1));
    nor.push(...T);
    uv.push(ao, weight(1));
    for (let j = 0; j < sides; j++) tris.push((n - 1) * sides + j, (n - 1) * sides + ((j + 1) % sides), tip);
  }
  return { pos, nor, uv, tris };
}
/** Stringy radius along a strand: lumpy, thicker where it tears off the wall. */
const stringy = (r, seed, ends) => (t) => r * (0.7 + 0.6 * vnoise(t * 7 + seed, seed, 0.5)) * (1 + 0.9 * Math.exp(-((t / 0.1) ** 2)) + (ends ? 0.9 * Math.exp(-(((1 - t) / 0.1) ** 2)) : 0));
/** A sagging strand from A to B (weight 0 at A .. 1 at B when `jawed`). */
function span(A, B, sag, r, seed, jawed, ao) {
  const pts = [];
  for (let k = 0; k <= 18; k++) {
    const t = k / 18, b = 4 * t * (1 - t);
    pts.push([
      mix(A[0], B[0], t) + 0.14 * Math.sin(t * 7 + seed) * b,
      mix(A[1], B[1], t) - sag * b,
      mix(A[2], B[2], t) + 0.25 * Math.sin(t * 4 + seed * 2) * b,
    ]);
  }
  return tube(pts, stringy(r, seed, true), jawed ? (t) => t : () => 0, ao, false);
}
/** A strand dangling from A, `len` cm down, swaying (sx, sz) at its tip, tapering to a tip. */
function dangle(A, len, r, seed, sx, sz, ao, w = 0) {
  const pts = [];
  for (let k = 0; k <= 16; k++) {
    const t = k / 16;
    pts.push([A[0] + sx * t * t + 0.1 * Math.sin(t * 9 + seed) * t, A[1] - len * t, A[2] + sz * t * t]);
  }
  const base = stringy(r, seed, false);
  return { mesh: tube(pts, (t) => base(t) * (1 - 0.72 * t), () => w, ao, true), tip: pts[16] };
}
/** A pumpkin seed: a flat teardrop ellipsoid (half sizes 0.55 x 0.32 x 0.09 cm) along `long`, flat side facing `face`. */
function seed(P, long, face, w, ao) {
  const L = norm(long), N0 = norm(face);
  const d = N0[0] * L[0] + N0[1] * L[1] + N0[2] * L[2];
  const N = norm([N0[0] - d * L[0], N0[1] - d * L[1], N0[2] - d * L[2]]), B = cross(N, L);
  const A = [0.55, 0.32, 0.09];
  const pos = [], nor = [], uv = [], tris = [];
  const LAT = 7, LON = 10;
  for (let i = 0; i <= LAT; i++) {
    const th = (i / LAT) * Math.PI;
    for (let j = 0; j < LON; j++) {
      const ph = (j / LON) * 2 * Math.PI;
      const u = Math.cos(th), s = Math.sin(th);
      const taper = 1 - 0.3 * u; // narrower toward the +long end (teardrop)
      const lx = A[0] * u, ly = A[1] * s * Math.cos(ph) * taper, lz = A[2] * s * Math.sin(ph) * taper;
      const gx = u / A[0], gy = (s * Math.cos(ph)) / A[1], gz = (s * Math.sin(ph)) / A[2];
      const gl = Math.hypot(gx, gy, gz) || 1;
      for (let c = 0; c < 3; c++) {
        pos.push(P[c] + lx * L[c] + ly * B[c] + lz * N[c]);
        nor.push((gx * L[c] + gy * B[c] + gz * N[c]) / gl);
      }
      uv.push(ao, w);
    }
  }
  for (let i = 0; i < LAT; i++)
    for (let j = 0; j < LON; j++) {
      const a = i * LON + j, b = i * LON + ((j + 1) % LON), c = (i + 1) * LON + ((j + 1) % LON), e = (i + 1) * LON + j;
      tris.push(a, e, c, a, c, b);
    }
  return { pos, nor, uv, tris };
}

const strands = [], seeds = [];
const eyeFn = (E) => (x, y) => poly2(x, y, E);
// eyes: strands spanning the hole inside the wall, strands dangling behind it, a seed on the lower rim
for (const [E, sd, side] of [[EYE_L, 1, 1], [EYE_R, 2, -1]]) {
  const [cx, cy] = centroid(E.P);
  const fn = eyeFn(E);
  for (const [dx, dep, sag, r] of side > 0 ? [[-0.9, 1.5, 0.55, 0.075], [1.0, 2.0, 0.35, 0.06]] : [[0.6, 1.7, 0.45, 0.07]]) {
    const x = cx + dx * side, top = holeEdge(fn, x, cy, 0.02), bot = holeEdge(fn, x, cy, -0.02);
    const z = skinZ(x, cy) - dep;
    strands.push(span([x, top + 0.3, z], [x + 0.25 * side, bot - 0.3, z + 0.2], sag, r, sd * 10 + dx, false, 0.35));
  }
  for (const [dx, len, r, withSeed] of side > 0 ? [[0.3, 3.4, 0.1, 1], [2.0, 2.2, 0.07, 0]] : [[-0.4, 3.0, 0.09, 0], [1.4, 2.6, 0.08, 1]]) {
    const x = cx + dx * side, top = holeEdge(fn, x, cy, 0.02) + 0.45;
    const zi = march(innerF, [x, top, C[2]], [0, 0, 1], 20);
    if (!zi) throw new Error('no inner wall behind the eye');
    const dg = dangle([x, top, zi[2] - 0.15], len, r, sd * 20 + dx, 0.3 * side, -0.4, 0.2);
    strands.push(dg.mesh);
    if (withSeed) seeds.push(seed(dg.tip, [0.3 * side, -1, 0.2], [0, 0, 1], 0, 0.25));
  }
  const bx = cx + 0.4 * side, bot = holeEdge(fn, bx, cy, -0.02);
  seeds.push(seed([bx, bot + 0.05, skinZ(bx, cy) - 1.3], [1, 0.25 * side, 0], [0, 1, 0.3], 0, 0.4));
}
// mouth: strands spanning between the upper and lower lip (stretching with the jaw) and dangling from the upper teeth
const MOUTH_SPANS = [[-4.95, 1.4, 0.5, 0.08], [-2.75, 1.9, 0.7, 0.1], [-1.55, 1.2, 0.3, 0.06], [1.05, 1.6, 0.8, 0.09], [3.55, 1.3, 0.45, 0.075], [4.75, 2.1, 0.35, 0.06]];
const mouthDangles = [[-0.9, 1.6, 0.08], [2.2, 2.2, 0.09], [-3.6, 1.2, 0.07]];
for (const [x, dep, sag, r] of MOUTH_SPANS) {
  const iv = mouthSpans(x);
  if (!iv.length) throw new Error(`no mouth hole at x = ${x}`);
  const [lo, hi] = iv.reduce((p, q) => (q[1] - q[0] > p[1] - p[0] ? q : p));
  const z = skinZ(x, (lo + hi) / 2) - dep;
  strands.push(span([x, hi + 0.3, z], [x + 0.2, lo - 0.3, z + 0.15], sag, r, x * 3, true, 0.35));
}
for (const [x, len, r] of mouthDangles) {
  const iv = mouthSpans(x);
  const hi = iv.reduce((p, q) => (q[1] - q[0] > p[1] - p[0] ? q : p))[1];
  const dg = dangle([x, hi + 0.3, skinZ(x, hi) - 2.1], len, r, x * 5 + 3, 0.2, -0.3, 0.3);
  strands.push(dg.mesh);
}
for (const x of [-1.9, 2.5]) {
  const lo = mouthSpans(x).reduce((p, q) => (q[1] - q[0] > p[1] - p[0] ? q : p))[0];
  seeds.push(seed([x, lo + 0.06, skinZ(x, lo) - 1.1], [1, 0.15, 0.2], [0, 1, 0.2], 1, 0.4));
}
// long strands hanging from the ceiling inside (seen through the eyes, and the mouth when it gapes)
for (const [x, z, len, r] of [[-3.4, 1.8, 6.5, 0.12], [3.0, 1.2, 7.2, 0.13], [0.6, 0.0, 8.0, 0.11], [-1.2, -2.0, 7.5, 0.1]]) {
  const hit = march(innerF, [x, 0, z], [0, 1, 0], 20);
  if (!hit) throw new Error('no inner ceiling');
  const dg = dangle([x, hit[1] + 0.15, z], len, r, x * 7 + z, 0.6, 0.3, 0.12);
  strands.push(dg.mesh);
  seeds.push(seed(dg.tip, [0.2, -1, 0.1], [0, 0, 1], 0, 0.15));
}
/** Appends generated meshes as one part. */
function addGenerated(name, meshes, color) {
  const m = { pos: [], nor: [], uv: [], tris: [] };
  for (const g of meshes) {
    const base = m.pos.length / 3;
    m.pos.push(...g.pos); m.nor.push(...g.nor); m.uv.push(...g.uv);
    for (const t of g.tris) m.tris.push(t + base);
  }
  addPart(name, { pos: m.pos, nor: m.nor }, m.tris, (x, y, z, nx, ny, nz, v) => [m.uv[v * 2], m.uv[v * 2 + 1]], color);
}
addGenerated('pulp', strands, srgb('#D6913A'));
addGenerated('seeds', seeds, srgb('#E6D8B0'));
const headParts = parts.length;
const headVerts = vbase;
{
  const all = (x, y, z) => Math.min(scene(x, y, z), stump(x, y, z));
  const along = (y) => clamp((STUMP.top[1] - y) / (STUMP.top[1] - STUMP.bottom[1]), 0, 1);
  addPart('stump', rawStump, rawStump.tris, (x, y, z, nx, ny, nz) => [openness(all, x, y, z, nx, ny, nz), along(y)], srgb('#3A2414'));
}
if (vbase >= 65536) throw new Error(`too many vertices for uint16 indices: ${vbase}`);

// ---------------------------------------------------------------- drips
/** Wet streaks running down from the lower rims: [x, top y, length, half width] (model cm, front skin). */
const DRIPS = [];
{
  const addDrip = (fn, x, y0, len, w) => DRIPS.push(r3([x, holeEdge(fn, x, y0, -0.02) - 0.15, len, w]));
  const [lx, ly] = centroid(EYE_L.P), [rx, ry] = centroid(EYE_R.P);
  addDrip(eyeFn(EYE_L), lx + 0.7, ly, 3.4, 0.22);
  addDrip(eyeFn(EYE_L), lx - 1.1, ly, 1.9, 0.16);
  addDrip(eyeFn(EYE_R), rx - 0.3, ry, 2.7, 0.2);
  addDrip((x, y) => poly2(x, y, NOSE), 0.35, -1.0, 1.4, 0.15);
  for (const [x, len, w] of [[-4.3, 2.3, 0.2], [0.4, 1.3, 0.26], [2.9, 1.5, 0.17]]) {
    const lo = mouthSpans(x).reduce((p, q) => (q[1] - q[0] > p[1] - p[0] ? q : p))[0];
    DRIPS.push(r3([x, lo - 0.2, len, w]));
  }
}

// ---------------------------------------------------------------- anchors
const front = (x, y) => r3([x, y, skinZ(x, y)]);
/** The nominal eyes at the mean skin depth of the two (keeps the fit level). */
const eyeZ = (skinZ(EYE_NOM[0], EYE_NOM[1]) + skinZ(-EYE_NOM[0], EYE_NOM[1])) / 2;
const anchors = {
  eyeL: r3([EYE_NOM[0], EYE_NOM[1], eyeZ]),
  eyeR: r3([-EYE_NOM[0], EYE_NOM[1], eyeZ]),
  noseTip: front(...centroid(NOSE.P)),
  /** The middle of the grin. */
  mouth: front(0, (MU(0) + ML(0)) / 2),
  /** The front of the shell at the canonical chin height. */
  chin: front(0, -9.4),
  /** The jaw part rotates about the x axis through this point. */
  jawHinge: r3(HINGE),
};
const floor = march(innerF, [0.6, -3, -4.6], [0, -1, 0], 20);
if (!floor) throw new Error('no inner floor');
const candle = r3([0.6, floor[1] + 2.0, -4.6]);

// ---------------------------------------------------------------- write
const n = vbase, m = allIdx.length;
/** Bounds of the head (every part but the stump) and of the stump. */
const bmin = [Infinity, Infinity, Infinity], bmax = [-Infinity, -Infinity, -Infinity];
const smin3 = [Infinity, Infinity, Infinity], smax3 = [-Infinity, -Infinity, -Infinity];
for (let v = 0; v < n; v++) {
  const [lo, hi] = v < headVerts ? [bmin, bmax] : [smin3, smax3];
  for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], allPos[v * 3 + c]); hi[c] = Math.max(hi[c], allPos[v * 3 + c]); }
}
if (parts.length !== headParts + 1) throw new Error('the stump must be the last part');
const { bin, layout } = packMaskAsset(allPos, allNor, allUv, allIdx);
const header = {
  version: 2,
  units: 'cm',
  note: "Original procedural rotting jack-o'-lantern (SDF + surface nets, scripts/build-procedural-pumpkin.mjs) in canonical face space, +Y up, +Z front. No texture: uv.x = ambient openness 0..1; uv.y on shell / interior / jaw = wall coordinate: skin 0..0.5 (half the edge proximity, 0.5 at the edge of an opening or the jaw crack), cut faces 0.5..1 (outer skin .. inner wall), inner wall 1; stem 0; pulp / seeds = jaw weight 0..1. The jaw part (and the pulp by its weight) rotates about anchors.jawHinge (x axis). jaw.back: the split plane behind the face. drips: [x, top y, length, half width] wet streaks on the front skin. Anchors: the nominal eyes, nose, mouth and chin on the outer skin. stump (last part): the rotten stump under the body in place of the neck, uv.y = along it (0 top .. 1 bottom), clipped at the shirt's neckline by the shader; bounds cover the head only, stump.bounds the stump.",
  vertexCount: n,
  indexCount: m,
  indexType: 'uint16',
  uvType: 'unorm16',
  layout,
  parts,
  bounds: { min: r3(bmin), max: r3(bmax) },
  stump: { top: STUMP.top, bottom: STUMP.bottom, radius: STUMP.r, bounds: { min: r3(smin3), max: r3(smax3) } },
  wall: WALL,
  candle,
  jaw: { back: JAW_BACK },
  drips: DRIPS,
  anchors,
};
writeFileSync(join(OUT, 'pumpkin.bin'), bin);
writeFileSync(join(OUT, 'pumpkin.json'), JSON.stringify(header, null, 1) + '\n');
console.log(stats.join('\n'));
console.log(`total ${n} verts, ${m / 3} tris, bin ${(bin.length / 1024).toFixed(0)} KiB, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log('bounds', header.bounds, '\nanchors', anchors, '\ncandle', candle, '\nmouth corners', XC.map((x) => r3([x, MU(x)])), '\ndrips', DRIPS);
