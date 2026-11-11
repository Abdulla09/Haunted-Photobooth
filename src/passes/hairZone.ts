/*
 * Head zone: the region around the tracked face where person pixels are
 * treated as background by ComicFigurePass (hair, ears and the neck beside
 * the jaw are not covered by the Spider-Man mask; SpiderMaskPass draws the
 * mask on top of the hole).
 *
 * Coordinates: mirrored landmark space (x right, y down, normalized) with x
 * scaled by the frame aspect so the shape is round on screen. The face frame
 * comes from landmarks 10 (top of the forehead), 152 (chin), 234 / 454
 * (cheek edges): mid = midpoint of 10 / 152, up = 152 -> 10, faceH = |10 - 152|,
 * faceW = |234 - 454|; the frame rotates with head roll.
 *
 * The zone is an ellipse in that frame, centred above the face centre and
 * cut off by a line through the chin (perpendicular to up), so the neck,
 * shoulders and body below the chin keep their person pixels.
 */
export const HAIR_ZONE = {
  /** Half-width, in face widths (total width 2 * halfW * faceW). */
  halfW: 0.9,
  /** Half-height, in face heights. */
  halfH: 1.0,
  /** Ellipse centre above the face centre, in face heights. */
  lift: 0.3,
  /** Bottom cut above the chin, in face heights (0 = through the chin). */
  cutAboveChin: 0,
} as const;

export const LM_FOREHEAD = 10;
export const LM_CHIN = 152;
export const LM_CHEEK_R = 234;
export const LM_CHEEK_L = 454;

export interface HairZone {
  /** Ellipse centre (aspect-scaled x, y down). */
  center: [number, number];
  /** Rows of the world -> zone-local map: q = (dot(d, u), dot(d, v)), d = p - center; |q| < 1 inside the ellipse. */
  u: [number, number];
  v: [number, number];
  /** Inside also requires q.y > cut (the chin line). */
  cut: number;
}

/** The zone from 478 mirrored landmarks; null when the face frame is degenerate. */
export function hairZone(lm: ArrayLike<number>, aspect: number, cfg = HAIR_ZONE): HairZone | null {
  const at = (i: number): [number, number] => [lm[i * 3] * aspect, lm[i * 3 + 1]];
  const top = at(LM_FOREHEAD), chin = at(LM_CHIN), cr = at(LM_CHEEK_R), cl = at(LM_CHEEK_L);
  let ux = top[0] - chin[0], uy = top[1] - chin[1];
  const faceH = Math.hypot(ux, uy);
  const faceW = Math.hypot(cl[0] - cr[0], cl[1] - cr[1]);
  if (!(faceH > 1e-4) || !(faceW > 1e-4)) return null;
  ux /= faceH;
  uy /= faceH; // up (toward the forehead)
  // Right axis: up rotated by -90 degrees on screen (y down): (x, y) -> (-y, x).
  const rx = -uy, ry = ux;
  const mid: [number, number] = [(top[0] + chin[0]) / 2, (top[1] + chin[1]) / 2];
  const a = cfg.halfW * faceW, b = cfg.halfH * faceH;
  const lift = cfg.lift * faceH;
  const center: [number, number] = [mid[0] + ux * lift, mid[1] + uy * lift];
  // Chin sits faceH / 2 + lift below the centre along up.
  const cut = (-(faceH / 2 + lift) + cfg.cutAboveChin * faceH) / b;
  return { center, u: [rx / a, ry / a], v: [ux / b, uy / b], cut };
}

/** True when the aspect-scaled point (x * aspect, y) is inside the zone (the shader's test, hard edge). */
export function inHairZone(z: HairZone, x: number, y: number): boolean {
  const dx = x - z.center[0], dy = y - z.center[1];
  const qx = dx * z.u[0] + dy * z.u[1];
  const qy = dx * z.v[0] + dy * z.v[1];
  return qx * qx + qy * qy < 1 && qy > z.cut;
}
