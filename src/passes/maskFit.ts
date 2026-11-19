/*
 * Procedural skull (public/models/skull.*) -> MediaPipe canonical face space
 * (cm; +x toward the subject's left, +y up, +z out of the face).
 *
 * The skull's anchors (orbit centres at the rim plane, the lower end of the
 * nasal bones, the bite line, the menton) are bone points; the canonical face
 * model's landmarks are on the skin. Each bone anchor is therefore mapped
 * onto a target in canonical space: the matching skin landmark moved back
 * (and for the nose up) by a typical soft-tissue offset, so the skull sits
 * the way a real skull sits under the face: orbits over the eyes, the nasal
 * aperture over the nose, the bite near the mouth line, the jaw at the chin.
 * The weighted least-squares similarity (Horn's quaternion method: uniform
 * scale, proper rotation, translation) is then inflated about a point inside
 * the head so the skull covers the real head, and nudged by a small offset.
 */

export type V3 = readonly [number, number, number];

/** Canonical face model landmarks (src: MediaPipe canonical_face_model.obj, cm). */
export const CANONICAL_ANCHORS = {
  /** Subject's left eye: midpoint of 263 / 362. */
  eyeL: [3.1511455, 2.624618, 3.465663] as V3,
  /** Subject's right eye: midpoint of 33 / 133. */
  eyeR: [-3.1511455, 2.624618, 3.465663] as V3,
  noseTip: [0, -1.126865, 7.475604] as V3,
  /** Mouth line: between the lips (approximate midpoint of 13 / 14). */
  mouth: [0, -4.45, 5.75] as V3,
  chin: [0, -9.403378, 4.264492] as V3,
};

/** Skull anchors (asset header, model cm). jawHinge: the mandible's rotation axis is x through it. */
export interface SkullAnchors {
  eyeL: V3;
  eyeR: V3;
  /** Lower end of the nasal bones (top of the nasal aperture). */
  noseTip: V3;
  /** Bite line at the incisors. */
  mouth: V3;
  /** Menton. */
  chin: V3;
  jawHinge: V3;
}

export type FitKey = 'eyeL' | 'eyeR' | 'noseTip' | 'mouth' | 'chin';
const KEYS: readonly FitKey[] = ['eyeL', 'eyeR', 'noseTip', 'mouth', 'chin'];

/** Tunables of the fit. */
export const MASK_FIT = {
  /** Least-squares weights: the orbits over the eyes matter most; the nose target is the least certain. */
  weights: { eyeL: 2, eyeR: 2, noseTip: 0.5, mouth: 1, chin: 1 } as Record<FitKey, number>,
  /**
   * Bone target minus skin landmark, canonical cm. The orbit centres sit at
   * the eye corners' depth; the end of the nasal bones ~2 cm above and ~2.8 cm
   * behind the flesh nose tip; the incisors ~1.2 cm behind the lips; the
   * menton ~1 cm above and behind the skin chin (the inflation moves it back
   * down onto the chin).
   */
  softTissue: {
    eyeL: [0, 0, 0] as V3,
    eyeR: [0, 0, 0] as V3,
    noseTip: [0, 2.05, -2.8] as V3,
    mouth: [0, 0.3, -1.25] as V3,
    chin: [0, 1.3, -0.5] as V3,
  } as Record<FitKey, V3>,
  /** Uniform growth about inflateCenter so the skull covers the real head (forehead, crown, back of the head, temples). */
  inflate: 0.18,
  /** Horizontal scale about the face's centre line (canonical x), applied last; 1 = none. Pulls the inflated orbits back over the eyes. */
  xScale: 0.93,
  /** Inflation centre, canonical cm (inside the head, at eye height so the orbits stay on the eyes; behind them so the vault grows up and back). */
  inflateCenter: [0, 2.2, -3.5] as V3,
  /** Final nudge in canonical space, cm. */
  offset: [0, 0, 0] as V3,
  /** Mandible rotation about the hinge axis at jawOpen = 1, radians (opening: chin down and back). */
  jawMaxRad: (22 * Math.PI) / 180,
  /** jawOpen at or below this stays closed (MediaPipe reports ~0.02-0.1 for a closed mouth). */
  jawDeadzone: 0.08,
  /** jawOpen at or above this is fully open. */
  jawFull: 0.85,
};

/** Where a skull anchor should land in canonical space (before inflation). */
export function fitTarget(key: FitKey, fit = MASK_FIT): [number, number, number] {
  const p = CANONICAL_ANCHORS[key], d = fit.softTissue[key];
  return [p[0] + d[0], p[1] + d[1], p[2] + d[2]];
}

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

/** The anchor fit (no inflation): model cm -> canonical face cm. */
export function fitMaskAnchors(anchors: SkullAnchors, fit = MASK_FIT): Similarity {
  return fitSimilarity(
    KEYS.map((k) => anchors[k]),
    KEYS.map((k) => fitTarget(k, fit)),
    KEYS.map((k) => fit.weights[k]),
  );
}

/** The full model -> canonical matrix (column-major 4x4): fit, inflation about the head centre, offset, x scale. */
export function maskFitMatrix(anchors: SkullAnchors, fit = MASK_FIT, out: Float32Array = new Float32Array(16)): Float32Array {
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

/** Mandible angle for a jawOpen score: 0 up to the deadzone, linear to jawMaxRad at jawFull, capped there; non-finite = closed. */
export function jawAngle(jawOpen: number, fit = MASK_FIT): number {
  if (!Number.isFinite(jawOpen)) return 0;
  const k = (jawOpen - fit.jawDeadzone) / (fit.jawFull - fit.jawDeadzone);
  return Math.min(Math.max(k, 0), 1) * fit.jawMaxRad;
}

/**
 * Rotates a model point about the x axis through `hinge` by `angle` (the
 * vertex shader's jaw formula): y' = y cos - z sin, z' = y sin + z cos
 * relative to the hinge; positive opens (chin down and back).
 */
export function rotateJaw(p: V3, hinge: V3, angle: number): [number, number, number] {
  const c = Math.cos(angle), s = Math.sin(angle);
  const y = p[1] - hinge[1], z = p[2] - hinge[2];
  return [p[0], hinge[1] + y * c - z * s, hinge[2] + y * s + z * c];
}
