/*
 * Glove regions from hand landmarks (pure, no GL).
 *
 * Each tracked hand becomes a soft region in output pixels made of capsules
 * along the finger bones (thicker for the thumb), the palm polygon (wrist,
 * thumb base and the four knuckles) expanded outward, and a short cuff
 * capsule from the wrist toward the forearm. All sizes are fractions of the
 * hand size, so the region scales with the hand. gloveSdf mirrors the
 * shader's distance (noir_figure.frag.glsl) and is used by the tests.
 *
 * Inputs follow the app convention: normalized, x mirrored (1 - x), y down.
 * Outputs are GL pixels (origin bottom-left, y up).
 */

export const HAND_POINTS = 21;
export const MAX_HANDS = 2;

/** Region sizes as fractions of the hand size (see handSizePx). Tune here. */
export const GLOVE = {
  fingerRadius: 0.06,
  thumbRadius: 0.07,
  /** Outward expansion of the palm polygon (~6% of the hand size). */
  palmExpand: 0.06,
  /** Cuff: capsule from the wrist away from the middle knuckle. */
  cuffLength: 0.25,
  cuffRadius: 0.13,
  /** Box margin around the region (feather and antialiasing headroom), px. */
  boxMarginPx: 4,
} as const;

/** Bone segments [from, to]; the first four are the thumb. */
export const GLOVE_BONES: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [5, 6], [6, 7], [7, 8],
  [9, 10], [10, 11], [11, 12],
  [13, 14], [14, 15], [15, 16],
  [17, 18], [18, 19], [19, 20],
];
export const THUMB_BONES = 4;
/** Palm outline: wrist, thumb base, index / middle / ring / pinky knuckles. */
export const PALM_LOOP: readonly number[] = [0, 1, 5, 9, 13, 17];
/** Knuckles (MCP and PIP joints) that get the highlight boost. */
export const KNUCKLES: readonly number[] = [5, 9, 13, 17, 6, 10, 14, 18];

export interface HandsState {
  /** Number of tracked hands in `points` (0..MAX_HANDS). */
  count: number;
  /** MAX_HANDS * 21 * (x, y): normalized, mirrored (1 - x), y down. */
  points: Float32Array;
}

export function createHandsState(): HandsState {
  return { count: 0, points: new Float32Array(MAX_HANDS * HAND_POINTS * 2) };
}

/**
 * Writes one hand's unmirrored landmarks, mirrored, into slot `hand` of
 * `out.points`. Returns false (slot untouched) for missing or non-finite input.
 */
export function mirrorHandPoints(lm: ArrayLike<{ x: number; y: number }> | null | undefined, out: HandsState, hand: number): boolean {
  if (!lm || lm.length < HAND_POINTS || hand < 0 || hand >= MAX_HANDS) return false;
  for (let i = 0; i < HAND_POINTS; i++) if (!Number.isFinite(lm[i].x) || !Number.isFinite(lm[i].y)) return false;
  const base = hand * HAND_POINTS * 2;
  for (let i = 0; i < HAND_POINTS; i++) {
    out.points[base + i * 2] = 1 - lm[i].x;
    out.points[base + i * 2 + 1] = lm[i].y;
  }
  return true;
}

/** Shader uniforms for up to MAX_HANDS glove regions (GL px). */
export interface GloveUniforms {
  count: number;
  /** MAX_HANDS * 21 * (x, y). */
  pts: Float32Array;
  /** Per hand: cuff end (x, y). */
  cuff: Float32Array;
  /** Per hand: finger radius, thumb radius, palm expansion, cuff radius (px). */
  params: Float32Array;
  /** Per hand: min x, min y, max x, max y (px). */
  box: Float32Array;
  /** Per hand: hand size (px). */
  size: Float32Array;
}

export function createGloveUniforms(): GloveUniforms {
  return {
    count: 0,
    pts: new Float32Array(MAX_HANDS * HAND_POINTS * 2),
    cuff: new Float32Array(MAX_HANDS * 2),
    params: new Float32Array(MAX_HANDS * 4),
    box: new Float32Array(MAX_HANDS * 4),
    size: new Float32Array(MAX_HANDS),
  };
}

/**
 * Hand size in px: about the wrist-to-middle-fingertip length, estimated
 * from the palm (robust to curled fingers): max(2 x wrist-to-middle-knuckle,
 * 2.4 x index-to-pinky knuckle width).
 */
export function handSizePx(pts: ArrayLike<number>, base: number): number {
  const d = (i: number, j: number): number =>
    Math.hypot(pts[base + i * 2] - pts[base + j * 2], pts[base + i * 2 + 1] - pts[base + j * 2 + 1]);
  return Math.max(2 * d(0, 9), 2.4 * d(5, 17));
}

/**
 * Fills `out` from mirrored normalized hands for a w x h output. Hands
 * with a degenerate size (< 2 px) are skipped. Returns out.count.
 */
export function gloveUniforms(hands: HandsState, w: number, h: number, out: GloveUniforms): number {
  const G = GLOVE;
  let n = 0;
  const count = Math.max(0, Math.min(MAX_HANDS, hands.count | 0));
  for (let k = 0; k < count; k++) {
    const src = k * HAND_POINTS * 2;
    const dst = n * HAND_POINTS * 2;
    for (let i = 0; i < HAND_POINTS; i++) {
      out.pts[dst + i * 2] = hands.points[src + i * 2] * w;
      out.pts[dst + i * 2 + 1] = (1 - hands.points[src + i * 2 + 1]) * h;
    }
    const size = handSizePx(out.pts, dst);
    if (!(size >= 2) || !Number.isFinite(size)) continue;
    const fr = G.fingerRadius * size, tr = G.thumbRadius * size, pe = G.palmExpand * size, cr = G.cuffRadius * size;
    // Cuff end: from the wrist away from the middle knuckle.
    const wx = out.pts[dst], wy = out.pts[dst + 1];
    let dx = wx - out.pts[dst + 18], dy = wy - out.pts[dst + 19];
    const dl = Math.hypot(dx, dy) || 1;
    dx /= dl;
    dy /= dl;
    const ex = wx + dx * G.cuffLength * size, ey = wy + dy * G.cuffLength * size;
    out.cuff[n * 2] = ex;
    out.cuff[n * 2 + 1] = ey;
    out.params.set([fr, tr, pe, cr], n * 4);
    out.size[n] = size;
    // Box: landmarks grown by the largest radius, plus the cuff capsule.
    const grow = Math.max(fr, tr, pe) + G.boxMarginPx;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < HAND_POINTS; i++) {
      const x = out.pts[dst + i * 2], y = out.pts[dst + i * 2 + 1];
      x0 = Math.min(x0, x - grow);
      y0 = Math.min(y0, y - grow);
      x1 = Math.max(x1, x + grow);
      y1 = Math.max(y1, y + grow);
    }
    const cg = cr + G.boxMarginPx;
    x0 = Math.min(x0, ex - cg, wx - cg);
    y0 = Math.min(y0, ey - cg, wy - cg);
    x1 = Math.max(x1, ex + cg, wx + cg);
    y1 = Math.max(y1, ey + cg, wy + cg);
    out.box.set([x0, y0, x1, y1], n * 4);
    n++;
  }
  out.count = n;
  return n;
}

function sdSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const pax = px - ax, pay = py - ay, bax = bx - ax, bay = by - ay;
  const l2 = bax * bax + bay * bay;
  const t = l2 > 1e-12 ? Math.max(0, Math.min(1, (pax * bax + pay * bay) / l2)) : 0;
  return Math.hypot(pax - bax * t, pay - bay * t);
}

/** Signed distance to a closed polygon (negative inside, either winding). */
function sdPolygon(px: number, py: number, pts: ArrayLike<number>, base: number, loop: readonly number[]): number {
  let d = Infinity;
  let s = 1;
  const n = loop.length;
  for (let i = 0, j = n - 1; i < n; j = i, i++) {
    const vix = pts[base + loop[i] * 2], viy = pts[base + loop[i] * 2 + 1];
    const vjx = pts[base + loop[j] * 2], vjy = pts[base + loop[j] * 2 + 1];
    d = Math.min(d, sdSegment(px, py, vix, viy, vjx, vjy));
    const ex = vjx - vix, ey = vjy - viy, wx = px - vix, wy = py - viy;
    const c1 = py >= viy, c2 = py < vjy, c3 = ex * wy > ey * wx;
    if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s = -s;
  }
  return s * d;
}

/** Signed distance (px, negative inside) to glove region `hand` at GL pixel (x, y). Mirrors the shader. */
export function gloveSdf(u: GloveUniforms, hand: number, x: number, y: number): number {
  const base = hand * HAND_POINTS * 2;
  const P = u.pts;
  const [fr, tr, pe, cr] = [u.params[hand * 4], u.params[hand * 4 + 1], u.params[hand * 4 + 2], u.params[hand * 4 + 3]];
  let d = Infinity;
  GLOVE_BONES.forEach(([a, b], i) => {
    const r = i < THUMB_BONES ? tr : fr;
    d = Math.min(d, sdSegment(x, y, P[base + a * 2], P[base + a * 2 + 1], P[base + b * 2], P[base + b * 2 + 1]) - r);
  });
  d = Math.min(d, sdPolygon(x, y, P, base, PALM_LOOP) - pe);
  d = Math.min(d, sdSegment(x, y, P[base], P[base + 1], u.cuff[hand * 2], u.cuff[hand * 2 + 1]) - cr);
  return d;
}
