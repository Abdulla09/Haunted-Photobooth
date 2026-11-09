import { FACE_FAR, FACE_FOVY_RAD, FACE_NEAR, mulMat4, perspectiveMat4, projectToPx } from './fedoraMesh.ts';
import { LENS_MIN_FORESHORTEN, yawFromMatrix } from './lensMath.ts';

/*
 * Spider-Noir mask hood: pure helpers for NoirFigurePass.
 *
 * All px values are GL output px (origin bottom-left, y up) of a w x h
 * output; landmarks are the app's mirrored ones (x mirrored, y down,
 * normalized, 3 floats each), the matrix the mirrored S * M * S face matrix
 * (see inference/poseMath).
 *
 * - Region: the MediaPipe face-oval loop as a polygon. The shader expands
 *   its SDF by HOOD.expand and unions it with a copy shifted up by HOOD.up
 *   (forehead / hair), both in face heights, feathered by HOOD.feather.
 * - Shading: an ellipsoid in canonical face space (HOOD_ELLIPSOID, cm),
 *   projected with the face matrix: centre px, px per cm, rotation.
 * - Web: a 2D face-local frame with the origin between the eyes (mean of
 *   landmarks 168 and 6), x along the eye line (screen-left -> screen-right
 *   eye centre), y up, unit = the eye-to-eye distance undone for yaw; x is
 *   then foreshortened by cos(yaw).
 */

/** MediaPipe FACE_OVAL loop (forehead top first, around the face). */
export const FACE_OVAL = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
  172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
] as const;
export const FACE_OVAL_COUNT = FACE_OVAL.length;

/** Hood region, in face heights (landmark 10 to 152). */
export const HOOD = {
  /** Outward expansion of the face oval (cheek height and above). */
  expand: 0.22,
  /** Expansion below the chin (the neck keeps the coat material). */
  expandChin: 0.03,
  /** Upward copy of the oval over the forehead / hair. */
  up: 0.35,
  /** Feather width into the coat. */
  feather: 0.04,
  /**
   * Black coat backfill around the hood (between the head and the collar
   * wings, under the brim): the hood shape grown by this much, unioned with
   * a copy of the expanded oval shifted down by fillDown. Only drawn where
   * the person mask leaves camera background.
   */
  fill: 0.08,
  fillDown: 0.3,
} as const;

/** Shading ellipsoid in canonical face space (cm; +Y up, +Z out of the face). */
export const HOOD_ELLIPSOID = { center: [0, -0.5, -3] as const, radii: [9.5, 13.5, 8.5] as const };

const FOREHEAD = 10;
const CHIN = 152;
const BRIDGE_A = 168;
const BRIDGE_B = 6;
/** Eye corners: screen-left eye 263 / 362, screen-right eye 33 / 133 (see lensMath). */
const EYE_L = [263, 362] as const;
const EYE_R = [33, 133] as const;

export interface HoodFrame {
  /** Face oval, GL px, FACE_OVAL_COUNT (x, y) pairs. */
  poly: Float32Array;
  /** Bounding box of the full hood and its backfill (expanded + upward / downward copies + fill + feather): min x, min y, max x, max y. */
  box: Float32Array;
  /** Face height (landmark 10 to 152), px. */
  faceH: number;
  /** Unit face "up" on screen (chin -> forehead top), px space. */
  up: Float32Array;
  /** Ellipsoid centre, GL px. */
  center: Float32Array;
  /** Ellipsoid radii, px (canonical radii * px per cm at the centre depth). */
  radii: Float32Array;
  /** Column-major 3x3 rotation, model -> view (x right, y up, z toward the viewer). */
  rot: Float32Array;
  /** Web frame: origin px, unit x axis (eye line), unit px, x foreshortening. */
  webOrigin: Float32Array;
  webAxis: Float32Array;
  webUnit: number;
  webXScale: number;
}

export function createHoodFrame(): HoodFrame {
  return {
    poly: new Float32Array(FACE_OVAL_COUNT * 2),
    box: new Float32Array(4),
    faceH: 0,
    up: new Float32Array([0, 1]),
    center: new Float32Array(2),
    radii: new Float32Array(3),
    rot: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]),
    webOrigin: new Float32Array(2),
    webAxis: new Float32Array([1, 0]),
    webUnit: 0,
    webXScale: 1,
  };
}

/** Landmark i in GL px. */
function lmPx(lm: ArrayLike<number>, i: number, w: number, h: number, out: number[]): void {
  out[0] = lm[i * 3] * w;
  out[1] = (1 - lm[i * 3 + 1]) * h;
}

/** Writes the face-oval polygon in GL px into `out` (2 * FACE_OVAL_COUNT). Returns false for non-finite input. */
export function faceOvalPx(lm: ArrayLike<number>, w: number, h: number, out: Float32Array): boolean {
  for (let k = 0; k < FACE_OVAL_COUNT; k++) {
    const i = FACE_OVAL[k];
    const x = lm[i * 3] * w;
    const y = (1 - lm[i * 3 + 1]) * h;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    out[k * 2] = x;
    out[k * 2 + 1] = y;
  }
  return true;
}

/** Signed distance (px, negative inside) from p to a closed polygon of n (x, y) pairs (either winding). */
export function polygonSdf(poly: ArrayLike<number>, n: number, px: number, py: number): number {
  let d2 = Infinity;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i, i++) {
    const xi = poly[i * 2], yi = poly[i * 2 + 1];
    const xj = poly[j * 2], yj = poly[j * 2 + 1];
    const ex = xj - xi, ey = yj - yi;
    const wx = px - xi, wy = py - yi;
    const l2 = ex * ex + ey * ey;
    const t = l2 > 1e-12 ? Math.min(1, Math.max(0, (wx * ex + wy * ey) / l2)) : 0;
    const bx = wx - ex * t, by = wy - ey * t;
    d2 = Math.min(d2, bx * bx + by * by);
    if ((yi > py) !== (yj > py) && px < xi + ((py - yi) * ex) / ey) inside = !inside;
  }
  return (inside ? -1 : 1) * Math.sqrt(d2);
}

const sp = [0, 0];
const sq = [0, 0];
const proj = new Float32Array(16);
const mvp = new Float32Array(16);

/**
 * Fills `out` for a w x h output. Returns false (out may be partly written)
 * for degenerate or non-finite input; the caller then skips the hood.
 */
export function hoodFrameFromFace(lm: ArrayLike<number>, matrix: ArrayLike<number>, w: number, h: number, out: HoodFrame): boolean {
  if (!(w > 0) || !(h > 0) || lm.length < 478 * 3 || matrix.length < 16) return false;
  if (!faceOvalPx(lm, w, h, out.poly)) return false;

  // Face height and up axis (chin -> forehead top).
  lmPx(lm, FOREHEAD, w, h, sp);
  lmPx(lm, CHIN, w, h, sq);
  const ux = sp[0] - sq[0], uy = sp[1] - sq[1];
  const faceH = Math.hypot(ux, uy);
  if (!(faceH > 1)) return false;
  out.faceH = faceH;
  out.up[0] = ux / faceH;
  out.up[1] = uy / faceH;

  // Box: oval bounds, its upward copy, plus expansion and feather.
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const ox = out.up[0] * HOOD.up * faceH, oy = out.up[1] * HOOD.up * faceH;
  const dx = -out.up[0] * HOOD.fillDown * faceH, dy = -out.up[1] * HOOD.fillDown * faceH;
  for (let k = 0; k < FACE_OVAL_COUNT; k++) {
    const x = out.poly[k * 2], y = out.poly[k * 2 + 1];
    x0 = Math.min(x0, x, x + ox, x + dx);
    x1 = Math.max(x1, x, x + ox, x + dx);
    y0 = Math.min(y0, y, y + oy, y + dy);
    y1 = Math.max(y1, y, y + oy, y + dy);
  }
  const m = (HOOD.expand + HOOD.fill + HOOD.feather) * faceH + 2;
  out.box[0] = x0 - m;
  out.box[1] = y0 - m;
  out.box[2] = x1 + m;
  out.box[3] = y1 + m;

  // Rotation: normalized upper 3x3 columns of the face matrix; mean column scale.
  let scale = 0;
  for (let c = 0; c < 3; c++) {
    const a = matrix[c * 4], b = matrix[c * 4 + 1], d = matrix[c * 4 + 2];
    const len = Math.hypot(a, b, d);
    if (!(len > 1e-9)) return false;
    out.rot[c * 3] = a / len;
    out.rot[c * 3 + 1] = b / len;
    out.rot[c * 3 + 2] = d / len;
    scale += len / 3;
  }

  // Ellipsoid centre (projected) and px per cm at its depth.
  perspectiveMat4(FACE_FOVY_RAD, w / h, FACE_NEAR, FACE_FAR, proj);
  mulMat4(proj, matrix, mvp);
  const c = HOOD_ELLIPSOID.center;
  if (!projectToPx(mvp, c, w, h, sp)) return false;
  const depth = -(matrix[2] * c[0] + matrix[6] * c[1] + matrix[10] * c[2] + matrix[14]);
  if (!(depth > 1e-3)) return false;
  const pxPerCm = (h / 2 / (Math.tan(FACE_FOVY_RAD / 2) * depth)) * scale;
  out.center[0] = sp[0];
  out.center[1] = sp[1];
  for (let i = 0; i < 3; i++) out.radii[i] = HOOD_ELLIPSOID.radii[i] * pxPerCm;

  // Web frame.
  lmPx(lm, BRIDGE_A, w, h, sp);
  lmPx(lm, BRIDGE_B, w, h, sq);
  out.webOrigin[0] = (sp[0] + sq[0]) / 2;
  out.webOrigin[1] = (sp[1] + sq[1]) / 2;
  const eye = (pair: readonly [number, number], o: number[]): void => {
    lmPx(lm, pair[0], w, h, sp);
    lmPx(lm, pair[1], w, h, sq);
    o[0] = (sp[0] + sq[0]) / 2;
    o[1] = (sp[1] + sq[1]) / 2;
  };
  const el = [0, 0], er = [0, 0];
  eye(EYE_L, el);
  eye(EYE_R, er);
  const ex = er[0] - el[0], ey = er[1] - el[1];
  const eyeDist = Math.hypot(ex, ey);
  if (!(eyeDist > 1e-3)) return false;
  out.webAxis[0] = ex / eyeDist;
  out.webAxis[1] = ey / eyeDist;
  const yaw = yawFromMatrix(matrix);
  const fs = Number.isFinite(yaw) ? Math.max(LENS_MIN_FORESHORTEN, Math.cos(yaw)) : 1;
  out.webXScale = fs;
  out.webUnit = eyeDist / fs;

  const all = [out.webOrigin[0], out.webOrigin[1], out.center[0], out.center[1], out.radii[0], out.webUnit];
  return all.every(Number.isFinite);
}

/**
 * Web-local coordinates (unit = webUnit, y up, x foreshortened) of GL px
 * (px, py). Mirrors the shader's mapping.
 */
export function webLocal(f: HoodFrame, px: number, py: number): [number, number] {
  const dx = px - f.webOrigin[0], dy = py - f.webOrigin[1];
  const ax = f.webAxis[0], ay = f.webAxis[1];
  const x = (dx * ax + dy * ay) / f.webUnit / f.webXScale;
  const y = (-dx * ay + dy * ax) / f.webUnit;
  return [x, y];
}
