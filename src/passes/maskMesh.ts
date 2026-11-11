import { FACE_OVAL } from './hoodMath.ts';

/*
 * Spider-Noir fabric mask: MediaPipe's canonical face mesh driven by the
 * tracked landmarks (pure helpers for NoirMaskPass).
 *
 * - parseFaceObj: the canonical_face_model.obj (src/assets, Apache-2.0)
 *   into 468 positions (cm; x toward the subject's left, y up, z out of
 *   the face), per-vertex UVs (from the OBJ's "f v/vt" pairs; each vertex
 *   has exactly one UV) and triangles.
 * - MaskGeometry.update: the first 468 mirrored landmarks (x mirrored, y
 *   down, normalized; z as given by MediaPipe) become px positions
 *   (x * w, y * h, z * w). Human features are smoothed away (inner lips
 *   snapped together, Laplacian relaxation of the lips / mouth corners and
 *   the nose wings), the face-oval rim is pushed outward, and smooth
 *   per-vertex normals are computed in view space (x right, y up, z toward
 *   the viewer), then neighbour-averaged to remove landmark bumps. No
 *   allocation per update.
 *
 * Winding: the canonical model is counter-clockwise seen from the front
 * (its x right, y up, z out of the face). The raw camera landmarks keep
 * that orientation in view space (x, -y, -z); mirroring x reverses it, so
 * the GL index order (MaskGeometry.indices) swaps the last two indices of
 * every triangle: front faces are CCW in GL (default gl.frontFace(CCW)).
 */

export const MASK_VERTEX_COUNT = 468;
/** Nose bridge between the eyes: the web centre. */
export const MASK_WEB_CENTER = 168;

/** Inner-lip pairs (upper, lower), snapped to their midpoint to close the mouth. */
export const INNER_LIP_PAIRS: readonly (readonly [number, number])[] = [
  [191, 95], [80, 88], [81, 178], [82, 87], [13, 14], [312, 317], [311, 402], [310, 318], [415, 324],
];

/** Lips, mouth corners and the skin right around them (relaxed toward their neighbours). */
export const MOUTH_REGION: readonly number[] = [
  // outer lip contour
  61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 185, 40, 39, 37, 0, 267, 269, 270, 409,
  // inner lip contour
  78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 191, 80, 81, 82, 13, 312, 311, 310, 415,
  // lip body rings
  62, 76, 77, 96, 89, 179, 86, 15, 316, 403, 319, 325, 307, 306, 292, 183, 42, 41, 38, 12, 268, 271, 272, 407,
  184, 74, 73, 72, 11, 302, 303, 304, 408, 90, 180, 85, 16, 315, 404, 320,
  // just outside the lips (mouth corners, philtrum, under the lower lip)
  57, 287, 43, 106, 182, 83, 18, 313, 406, 335, 273, 186, 92, 165, 167, 164, 393, 391, 322, 410,
];

/** Nostrils and nose wings (relaxed toward their neighbours). */
export const NOSE_WING_REGION: readonly number[] = [
  64, 98, 97, 2, 326, 327, 294, 48, 278, 219, 439, 235, 455, 240, 460, 75, 305, 60, 290, 20, 250, 99, 328, 79,
  309, 166, 392, 59, 289, 218, 438, 237, 457, 44, 274, 241, 461, 242, 462, 141, 370, 94, 125, 354,
];

/** Laplacian relaxation: iterations and step (0..1 toward the neighbour mean). */
export const MASK_SMOOTH_ITERATIONS = 6;
export const MASK_SMOOTH_LAMBDA = 0.7;
/** Face-oval rim pushed outward by this fraction of the face width (landmarks 234 to 454). */
export const MASK_RIM_EXPAND = 0.06;
/** Neighbour-averaging rounds on the vertex normals (removes landmark bumps). */
export const MASK_NORMAL_SMOOTHING = 3;

/** Canonical face width (landmarks 234 to 454), cm: scale of the web coordinates. */
export const MASK_FACE_WIDTH_CM = 15.32;

const FACE_SIDE_A = 234;
const FACE_SIDE_B = 454;
const FOREHEAD = 10;
const CHIN = 152;

export interface FaceModel {
  /** 468 * 3 canonical positions, cm (+x toward the subject's left, +y up, +z out of the face). */
  positions: Float32Array;
  /** 468 * 2 texture coordinates (u right, v up). */
  uvs: Float32Array;
  /** Triangles, 3 vertex indices each, as in the OBJ (CCW seen from the front of the model). */
  triangles: Uint16Array;
}

/** Parses the canonical face model OBJ ("v", "vt", "f v/vt v/vt v/vt"). Throws on malformed input. */
export function parseFaceObj(text: string): FaceModel {
  const pos: number[] = [];
  const tex: number[] = [];
  const tris: number[] = [];
  const uvOf = new Int32Array(MASK_VERTEX_COUNT).fill(-1);
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const p = line.split(/\s+/);
    if (p[0] === 'v') pos.push(+p[1], +p[2], +p[3]);
    else if (p[0] === 'vt') tex.push(+p[1], +p[2]);
    else if (p[0] === 'f') {
      if (p.length !== 4) throw new Error('face obj: only triangles are supported');
      for (let k = 1; k < 4; k++) {
        const [vs, ts] = p[k].split('/');
        const v = +vs - 1;
        const t = +ts - 1;
        if (!(v >= 0 && v < MASK_VERTEX_COUNT) || !Number.isInteger(v)) throw new Error(`face obj: bad vertex index ${vs}`);
        if (uvOf[v] >= 0 && uvOf[v] !== t) throw new Error(`face obj: vertex ${v} has two UVs`);
        uvOf[v] = t;
        tris.push(v);
      }
    }
  }
  if (pos.length !== MASK_VERTEX_COUNT * 3) throw new Error(`face obj: expected ${MASK_VERTEX_COUNT} vertices, got ${pos.length / 3}`);
  const uvs = new Float32Array(MASK_VERTEX_COUNT * 2);
  for (let v = 0; v < MASK_VERTEX_COUNT; v++) {
    const t = uvOf[v];
    if (t < 0 || t * 2 + 1 >= tex.length) throw new Error(`face obj: vertex ${v} has no UV`);
    uvs[v * 2] = tex[t * 2];
    uvs[v * 2 + 1] = tex[t * 2 + 1];
  }
  if (!pos.every(Number.isFinite) || !uvs.every(Number.isFinite)) throw new Error('face obj: non-finite values');
  return { positions: new Float32Array(pos), uvs, triangles: new Uint16Array(tris) };
}

/** Triangle order for mirrored landmarks: the last two indices of every triangle swapped. */
export function mirroredIndices(triangles: Uint16Array): Uint16Array {
  const out = new Uint16Array(triangles.length);
  for (let i = 0; i < triangles.length; i += 3) {
    out[i] = triangles[i];
    out[i + 1] = triangles[i + 2];
    out[i + 2] = triangles[i + 1];
  }
  return out;
}

/** Vertex adjacency (CSR) from the triangle edges. */
export function buildAdjacency(triangles: Uint16Array, n: number): { start: Uint32Array; list: Uint16Array } {
  const sets: Set<number>[] = Array.from({ length: n }, () => new Set<number>());
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i], b = triangles[i + 1], c = triangles[i + 2];
    sets[a].add(b).add(c);
    sets[b].add(a).add(c);
    sets[c].add(a).add(b);
  }
  const start = new Uint32Array(n + 1);
  for (let v = 0; v < n; v++) start[v + 1] = start[v] + sets[v].size;
  const list = new Uint16Array(start[n]);
  for (let v = 0; v < n; v++) list.set([...sets[v]].sort((x, y) => x - y), start[v]);
  return { start, list };
}

/**
 * Per-frame mask geometry. positions: 468 * 3 output px (x right, y DOWN,
 * z = landmark z * w, smaller = closer). normals: 468 * 3 unit view-space
 * normals (x right, y up, z toward the viewer).
 */
export class MaskGeometry {
  readonly uvs: Float32Array;
  /** GL triangle order for the mirrored landmarks (front faces CCW). */
  readonly indices: Uint16Array;
  readonly positions = new Float32Array(MASK_VERTEX_COUNT * 3);
  readonly normals = new Float32Array(MASK_VERTEX_COUNT * 3);
  /**
   * 468 * 3 face-local web coordinates, cm: origin at the nose bridge
   * (MASK_WEB_CENTER), x toward screen-right (234), y up (chin 152 ->
   * forehead 10, orthogonalized), z toward the viewer; scaled so the
   * 234-454 distance is MASK_FACE_WIDTH_CM. A rigid (+ uniform scale)
   * function of the final positions, so it interpolates over the real
   * surface without the distortion of the canonical UV unwrap.
   */
  readonly webCoords = new Float32Array(MASK_VERTEX_COUNT * 3);
  private readonly frame = new Float64Array(10);
  private readonly adj: { start: Uint32Array; list: Uint16Array };
  private readonly smooth: Uint16Array;
  private readonly scratch: Float32Array;
  private readonly rim = Uint16Array.from(FACE_OVAL);
  private readonly normalScratch = new Float32Array(MASK_VERTEX_COUNT * 3);

  constructor(model: FaceModel) {
    this.uvs = model.uvs;
    this.indices = mirroredIndices(model.triangles);
    this.adj = buildAdjacency(model.triangles, MASK_VERTEX_COUNT);
    this.smooth = Uint16Array.from(new Set([...MOUTH_REGION, ...NOSE_WING_REGION]));
    this.scratch = new Float32Array(this.smooth.length * 3);
  }

  /** Fills positions and normals for a w x h output. Returns false for missing / non-finite input. */
  update(lm: ArrayLike<number>, w: number, h: number): boolean {
    if (!(w > 0) || !(h > 0) || lm.length < MASK_VERTEX_COUNT * 3) return false;
    const P = this.positions;
    for (let v = 0; v < MASK_VERTEX_COUNT; v++) {
      const x = lm[v * 3] * w, y = lm[v * 3 + 1] * h, z = lm[v * 3 + 2] * w;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return false;
      P[v * 3] = x;
      P[v * 3 + 1] = y;
      P[v * 3 + 2] = z;
    }
    this.closeMouth();
    this.relax();
    this.closeMouth(); // relaxation moves the two lips separately: snap again
    if (!this.webFrame()) return false;
    this.expandRim();
    computeNormals(P, this.indices, this.normals);
    this.smoothNormals();
    this.applyWebFrame();
    return true;
  }

  /** Face-local frame (view space: x, -y, -z of px) from the unexpanded rim and the chin / forehead. */
  private webFrame(): boolean {
    const P = this.positions;
    const F = this.frame;
    const v = (a: number, b: number, k: number): number => (P[a * 3 + k] - P[b * 3 + k]) * (k === 0 ? 1 : -1);
    let xx = v(FACE_SIDE_A, FACE_SIDE_B, 0), xy = v(FACE_SIDE_A, FACE_SIDE_B, 1), xz = v(FACE_SIDE_A, FACE_SIDE_B, 2);
    const fw = Math.hypot(xx, xy, xz);
    if (!(fw > 1e-6)) return false;
    xx /= fw; xy /= fw; xz /= fw;
    let yx = v(FOREHEAD, CHIN, 0), yy = v(FOREHEAD, CHIN, 1), yz = v(FOREHEAD, CHIN, 2);
    const d = yx * xx + yy * xy + yz * xz;
    yx -= d * xx; yy -= d * xy; yz -= d * xz;
    const yl = Math.hypot(yx, yy, yz);
    if (!(yl > 1e-6)) return false;
    yx /= yl; yy /= yl; yz /= yl;
    F[0] = xx; F[1] = xy; F[2] = xz;
    F[3] = yx; F[4] = yy; F[5] = yz;
    // z = x cross y (toward the viewer).
    F[6] = xy * yz - xz * yy;
    F[7] = xz * yx - xx * yz;
    F[8] = xx * yy - xy * yx;
    F[9] = MASK_FACE_WIDTH_CM / fw;
    return true;
  }

  private applyWebFrame(): void {
    const P = this.positions;
    const F = this.frame;
    const W = this.webCoords;
    const c = MASK_WEB_CENTER * 3;
    const s = F[9];
    for (let i = 0; i < MASK_VERTEX_COUNT; i++) {
      const dx = P[i * 3] - P[c], dy = -(P[i * 3 + 1] - P[c + 1]), dz = -(P[i * 3 + 2] - P[c + 2]);
      W[i * 3] = (dx * F[0] + dy * F[1] + dz * F[2]) * s;
      W[i * 3 + 1] = (dx * F[3] + dy * F[4] + dz * F[5]) * s;
      W[i * 3 + 2] = (dx * F[6] + dy * F[7] + dz * F[8]) * s;
    }
  }

  /**
   * Tracked landmarks are slightly bumpy, which breaks a hard toon step into
   * blotches: average each normal with its neighbours (all vertices,
   * MASK_NORMAL_SMOOTHING Jacobi rounds) and renormalize.
   */
  private smoothNormals(): void {
    const N = this.normals;
    const T = this.normalScratch;
    const { start, list } = this.adj;
    for (let it = 0; it < MASK_NORMAL_SMOOTHING; it++) {
      for (let v = 0; v < MASK_VERTEX_COUNT; v++) {
        let x = N[v * 3], y = N[v * 3 + 1], z = N[v * 3 + 2];
        for (let j = start[v]; j < start[v + 1]; j++) {
          const u = list[j];
          x += N[u * 3];
          y += N[u * 3 + 1];
          z += N[u * 3 + 2];
        }
        const l = Math.hypot(x, y, z);
        const k = l > 1e-12 ? 1 / l : 0;
        T[v * 3] = l > 1e-12 ? x * k : 0;
        T[v * 3 + 1] = l > 1e-12 ? y * k : 0;
        T[v * 3 + 2] = l > 1e-12 ? z * k : 1;
      }
      N.set(T);
    }
  }

  private closeMouth(): void {
    const P = this.positions;
    for (const [a, b] of INNER_LIP_PAIRS) {
      for (let k = 0; k < 3; k++) {
        const m = (P[a * 3 + k] + P[b * 3 + k]) / 2;
        P[a * 3 + k] = m;
        P[b * 3 + k] = m;
      }
    }
  }

  /** Jacobi Laplacian iterations on the feature regions; all other vertices stay fixed. */
  private relax(): void {
    const P = this.positions;
    const S = this.smooth;
    const tmp = this.scratch;
    const { start, list } = this.adj;
    for (let it = 0; it < MASK_SMOOTH_ITERATIONS; it++) {
      for (let s = 0; s < S.length; s++) {
        const v = S[s];
        let x = 0, y = 0, z = 0;
        const a = start[v], b = start[v + 1];
        for (let j = a; j < b; j++) {
          const u = list[j];
          x += P[u * 3];
          y += P[u * 3 + 1];
          z += P[u * 3 + 2];
        }
        const n = b - a;
        const l = n > 0 ? MASK_SMOOTH_LAMBDA : 0;
        const k = n > 0 ? 1 / n : 0;
        tmp[s * 3] = P[v * 3] + l * (x * k - P[v * 3]);
        tmp[s * 3 + 1] = P[v * 3 + 1] + l * (y * k - P[v * 3 + 1]);
        tmp[s * 3 + 2] = P[v * 3 + 2] + l * (z * k - P[v * 3 + 2]);
      }
      for (let s = 0; s < S.length; s++) {
        const v = S[s];
        P[v * 3] = tmp[s * 3];
        P[v * 3 + 1] = tmp[s * 3 + 1];
        P[v * 3 + 2] = tmp[s * 3 + 2];
      }
    }
  }

  /** Pushes the face-oval vertices away from the oval centroid by MASK_RIM_EXPAND face widths (screen xy). */
  private expandRim(): void {
    const P = this.positions;
    const R = this.rim;
    let cx = 0, cy = 0;
    for (let i = 0; i < R.length; i++) {
      cx += P[R[i] * 3];
      cy += P[R[i] * 3 + 1];
    }
    cx /= R.length;
    cy /= R.length;
    const fw = Math.hypot(P[FACE_SIDE_A * 3] - P[FACE_SIDE_B * 3], P[FACE_SIDE_A * 3 + 1] - P[FACE_SIDE_B * 3 + 1]);
    const push = MASK_RIM_EXPAND * fw;
    for (let i = 0; i < R.length; i++) {
      const v = R[i];
      const dx = P[v * 3] - cx, dy = P[v * 3 + 1] - cy;
      const l = Math.hypot(dx, dy);
      if (l < 1e-6) continue;
      P[v * 3] += (dx / l) * push;
      P[v * 3 + 1] += (dy / l) * push;
    }
  }
}

/**
 * Area-weighted smooth vertex normals in view space (x, -y, -z) from px
 * positions (y down, z away from the viewer) and CCW-front GL indices.
 * Writes unit normals (0, 0, 1 for unused / degenerate vertices) into `out`.
 */
export function computeNormals(P: Float32Array, indices: Uint16Array, out: Float32Array): void {
  out.fill(0);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    // View space: (x, -y, -z).
    const e1x = P[b] - P[a], e1y = -(P[b + 1] - P[a + 1]), e1z = -(P[b + 2] - P[a + 2]);
    const e2x = P[c] - P[a], e2y = -(P[c + 1] - P[a + 1]), e2z = -(P[c + 2] - P[a + 2]);
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    out[a] += nx; out[a + 1] += ny; out[a + 2] += nz;
    out[b] += nx; out[b + 1] += ny; out[b + 2] += nz;
    out[c] += nx; out[c + 1] += ny; out[c + 2] += nz;
  }
  for (let v = 0; v < out.length; v += 3) {
    const l = Math.hypot(out[v], out[v + 1], out[v + 2]);
    if (l > 1e-12) {
      out[v] /= l;
      out[v + 1] /= l;
      out[v + 2] /= l;
    } else {
      out[v] = 0;
      out[v + 1] = 0;
      out[v + 2] = 1;
    }
  }
}
