/*
 * Spider-Man mask model (public/models/spider_mask.*) -> MediaPipe canonical
 * face space (cm; +x toward the subject's left, +y up, +z out of the face).
 *
 * The asset header carries four anchors on the model (the lens centroids,
 * the nose tip, the chin). They are mapped
 * onto the canonical face model's eye centres (midpoints of 33/133 and
 * 263/362), nose tip (1) and chin (152) by a weighted least-squares
 * similarity (Horn's quaternion method: uniform scale, proper rotation,
 * translation). The result is then inflated about the head centre so the
 * mask sits just outside the real face, nudged by a small offset and
 * squeezed horizontally so the model's lenses sit over the user's eyes.
 */

export type V3 = readonly [number, number, number];

/** Canonical face model landmarks (src: MediaPipe canonical_face_model.obj, cm). */
export const CANONICAL_ANCHORS = {
  /** Subject's left eye: midpoint of 263 / 362. */
  eyeL: [3.1511455, 2.624618, 3.465663] as V3,
  /** Subject's right eye: midpoint of 33 / 133. */
  eyeR: [-3.1511455, 2.624618, 3.465663] as V3,
  noseTip: [0, -1.126865, 7.475604] as V3,
  chin: [0, -9.403378, 4.264492] as V3,
};

export interface MaskAnchors {
  eyeL: V3;
  eyeR: V3;
  noseTip: V3;
  chin: V3;
}

/** Tunables of the fit. */
export const MASK_FIT = {
  /**
   * Least-squares weights. The lens centroids sit wider apart than human
   * eyes; weighting them more would only shrink the head, so the eyes weigh
   * the same as the nose / chin and xScale lines the lenses up.
   */
  weights: { eyeL: 1, eyeR: 1, noseTip: 1, chin: 1 },
  /** Uniform growth about INFLATE_CENTER so the fabric covers the real head (hair, ears). */
  inflate: 0.15,
  /** Horizontal squeeze about the face's centre line (canonical x), applied last; 1 = none. */
  xScale: 1,
  /**
   * The model's lens centroids sit wider apart than human eyes, more so on
   * the inflated head. The whole mask (head, glass and frames alike, so the
   * lenses stay in their sockets) is squeezed toward the centre line on its
   * front so the lens centroids land at this |x| (canonical cm; the eyes are
   * at 3.15, the lenses are ~4 cm wide after the squeeze) ...
   */
  lensEyeX: 3.7,
  /**
   * ... with a squeeze that ramps in (smoothstep) over this canonical z range:
   * none behind z0 (the sides and back keep the head's width), full in front
   * of z1 (the lens glass sits at z ~2.7..7.2).
   */
  warpZ: [0.5, 3.5] as readonly [number, number],
  /** Inflation centre, canonical cm (inside the head, the hat's head proxy centre). */
  inflateCenter: [0, 1, -6.5] as V3,
  /** Final nudge in canonical space, cm. */
  offset: [0, 0, 0] as V3,
};

export interface Similarity {
  scale: number;
  /** Row-major 3x3 rotation. */
  rot: number[];
  t: [number, number, number];
}

/** Eigenvector of the largest eigenvalue of a symmetric 4x4 (cyclic Jacobi). */
function largestEigenvector4(A: number[][]): number[] {
  const a = A.map((r) => r.slice());
  const V: number[][] = [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) off += a[p][q] * a[p][q];
    if (off < 1e-24) break;
    for (let p = 0; p < 4; p++) {
      for (let q = p + 1; q < 4; q++) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < 4; k++) {
          const akp = a[k][p], akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < 4; k++) {
          const apk = a[p][k], aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < 4; k++) {
          const vkp = V[k][p], vkq = V[k][q];
          V[k][p] = c * vkp - s * vkq;
          V[k][q] = s * vkp + c * vkq;
        }
      }
    }
  }
  let best = 0;
  for (let i = 1; i < 4; i++) if (a[i][i] > a[best][best]) best = i;
  return [V[0][best], V[1][best], V[2][best], V[3][best]];
}

/**
 * Weighted least-squares similarity dst ~ scale * R * src + t (Horn 1987).
 * Needs at least 3 non-collinear points with positive weights.
 */
export function fitSimilarity(src: readonly V3[], dst: readonly V3[], weights: readonly number[]): Similarity {
  const n = src.length;
  if (n < 3 || dst.length !== n || weights.length !== n) throw new Error('fitSimilarity: need >= 3 matched points');
  let W = 0;
  const cs = [0, 0, 0], cd = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const w = weights[i];
    if (!(w > 0)) throw new Error('fitSimilarity: weights must be positive');
    W += w;
    for (let k = 0; k < 3; k++) { cs[k] += w * src[i][k]; cd[k] += w * dst[i][k]; }
  }
  for (let k = 0; k < 3; k++) { cs[k] /= W; cd[k] /= W; }
  // S[a][b] = sum w (src_a)(dst_b), centred.
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  let ss = 0;
  for (let i = 0; i < n; i++) {
    const w = weights[i];
    const a = [src[i][0] - cs[0], src[i][1] - cs[1], src[i][2] - cs[2]];
    const b = [dst[i][0] - cd[0], dst[i][1] - cd[1], dst[i][2] - cd[2]];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) S[r][c] += w * a[r] * b[c];
    ss += w * (a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
  }
  if (!(ss > 1e-12)) throw new Error('fitSimilarity: degenerate source points');
  const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = S;
  const N = [
    [xx + yy + zz, yz - zy, zx - xz, xy - yx],
    [yz - zy, xx - yy - zz, xy + yx, zx + xz],
    [zx - xz, xy + yx, -xx + yy - zz, yz + zy],
    [xy - yx, zx + xz, yz + zy, -xx - yy + zz],
  ];
  const [q0, qx, qy, qz] = largestEigenvector4(N);
  const ql = Math.hypot(q0, qx, qy, qz);
  const w0 = q0 / ql, x = qx / ql, y = qy / ql, z = qz / ql;
  const rot = [
    1 - 2 * (y * y + z * z), 2 * (x * y - w0 * z), 2 * (x * z + w0 * y),
    2 * (x * y + w0 * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w0 * x),
    2 * (x * z - w0 * y), 2 * (y * z + w0 * x), 1 - 2 * (x * x + y * y),
  ];
  // scale = sum w (dst . R src) / sum w |src|^2 (centred).
  let num = 0;
  for (let i = 0; i < n; i++) {
    const a = [src[i][0] - cs[0], src[i][1] - cs[1], src[i][2] - cs[2]];
    const b = [dst[i][0] - cd[0], dst[i][1] - cd[1], dst[i][2] - cd[2]];
    for (let r = 0; r < 3; r++) num += weights[i] * b[r] * (rot[r * 3] * a[0] + rot[r * 3 + 1] * a[1] + rot[r * 3 + 2] * a[2]);
  }
  const scale = num / ss;
  const t: [number, number, number] = [0, 0, 0];
  for (let r = 0; r < 3; r++) t[r] = cd[r] - scale * (rot[r * 3] * cs[0] + rot[r * 3 + 1] * cs[1] + rot[r * 3 + 2] * cs[2]);
  return { scale, rot, t };
}

/** Applies a similarity to a point. */
export function applySimilarity(f: Similarity, p: V3): [number, number, number] {
  const o: [number, number, number] = [0, 0, 0];
  for (let r = 0; r < 3; r++) o[r] = f.scale * (f.rot[r * 3] * p[0] + f.rot[r * 3 + 1] * p[1] + f.rot[r * 3 + 2] * p[2]) + f.t[r];
  return o;
}

const KEYS = ['eyeL', 'eyeR', 'noseTip', 'chin'] as const;

/** The anchor fit (no inflation): model cm -> canonical face cm. */
export function fitMaskAnchors(anchors: MaskAnchors, fit = MASK_FIT): Similarity {
  return fitSimilarity(
    KEYS.map((k) => anchors[k]),
    KEYS.map((k) => CANONICAL_ANCHORS[k]),
    KEYS.map((k) => fit.weights[k]),
  );
}

/** The full model -> canonical matrix (column-major 4x4): fit, inflation about the head centre, offset, x squeeze. */
export function maskFitMatrix(anchors: MaskAnchors, fit = MASK_FIT, out: Float32Array = new Float32Array(16)): Float32Array {
  const f = fitMaskAnchors(anchors, fit);
  const g = 1 + fit.inflate;
  const c = fit.inflateCenter;
  const s = f.scale * g;
  out.fill(0);
  for (let r = 0; r < 3; r++) {
    for (let k = 0; k < 3; k++) out[k * 4 + r] = s * f.rot[r * 3 + k];
    // p' = c + g (f(p) - c) + offset
    out[12 + r] = c[r] + g * (f.t[r] - c[r]) + fit.offset[r];
  }
  for (const k of [0, 4, 8, 12]) out[k] *= fit.xScale;
  out[15] = 1;
  return out;
}

/** Model point -> canonical cm through a column-major fit matrix. */
export function fitPoint(m: ArrayLike<number>, p: V3): [number, number, number] {
  return [0, 1, 2].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]) as [number, number, number];
}

/**
 * Front squeeze for the vertex shader (canonical cm): [k, z0, z1, 0]. Every
 * mask vertex (all parts) gets x *= s(z), s = mix(1, k, smoothstep(z0, z1, z)),
 * with k chosen so the fitted lens centroid lands at |x| = lensEyeX (never
 * widens: k <= 1). Applied to the whole mesh, the lenses keep their sockets.
 */
export function eyeWarp(anchors: MaskAnchors, fitMatrix: ArrayLike<number>, fit = MASK_FIT): [number, number, number, number] {
  const c = fitPoint(fitMatrix, anchors.eyeL);
  const [z0, z1] = fit.warpZ;
  const t = smoothstep(z0, z1, c[2]);
  const ax = Math.abs(c[0]);
  const target = Math.min(ax, fit.lensEyeX);
  // Solve mix(1, k, t) * ax = target for k (t = 1 for the real asset).
  const k = t > 1e-6 ? 1 - (1 - target / ax) / t : 1;
  return [Math.max(k, 0.05), z0, z1, 0];
}

function smoothstep(a: number, b: number, x: number): number {
  const u = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return u * u * (3 - 2 * u);
}

/** The squeeze factor s(z) of eyeWarp at canonical z (the shader's formula). */
export function warpScale(z: number, w: readonly [number, number, number, number]): number {
  return 1 + (w[0] - 1) * smoothstep(w[1], w[2], z);
}

/** A canonical point after the eyeWarp squeeze. */
export function warpPoint(p: V3, w: readonly [number, number, number, number]): [number, number, number] {
  return [p[0] * warpScale(p[2], w), p[1], p[2]];
}