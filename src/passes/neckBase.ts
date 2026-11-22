import type { MaskId } from '../app/sceneOptions.ts';
import { neckLineDistance, smoothstep, transformPoint, type NeckCapsule, type Vec3 } from './headZone.ts';

/*
 * Neck bases: masks whose neck grows into the body (the pumpkin's rotten
 * stump, the mummy's flared, bandaged base). TS mirror of neck_base.glsl
 * (keep in sync) plus the per-mask figure settings.
 *
 * For these masks ComicFigurePass hides the whole neck region above the
 * crew-neck line whatever its colour (a dim, shadowed neck fails the skin
 * and clothing tests), so the line is the one boundary both passes agree on:
 * the figure keeps the shirt below it, the mask base is drawn down to
 * overlapCm below it (over the collar, never leaving a gap) and the figure
 * gets a soft contact shadow on the shirt just below that edge. Beyond the
 * neck's sides the line slopes down over the shoulders (shoulder), so a
 * flared base can cover the slopes between the neck and the shoulders.
 *
 * The base hangs from the neck pivot (HEAD_ZONE.neckTop): its vertices blend
 * from rigid with the head (top) to hanging straight down without the head's
 * rotation (bottom, hangPoint), as the head zone's neck capsule does, so it
 * stays upright on the shoulders under a turned or tilted head.
 */
export const NECK_BASE = {
  /** The mask base reaches this far below the neckline (over the collar), cm. */
  overlapCm: 0.8,
  /** Neckline slope beyond the neck's sides, axis fractions per bottom radius. */
  shoulder: 0.32,
  /** Contact shadow on the shirt: reach below the base edge, cm. */
  shadowCm: 2.6,
  /** Contact shadow lateral extent, bottom radii: full to [0], gone at [1]. */
  shadowWidth: [0.95, 1.3] as const,
};

export interface NeckStyle {
  /** 1: the figure hides the whole neck region above the neckline (a mask base replaces it); 0: skin-aware. */
  hard: 0 | 1;
  /** Contact shadow strength on the shirt below the base (0 = none). */
  shadow: number;
}

const SOFT: NeckStyle = { hard: 0, shadow: 0 };
const BASE: NeckStyle = { hard: 1, shadow: 0.5 };

/** The figure's neck handling for a mask: a hard neck with a contact shadow under the pumpkin and the mummy. */
export function neckStyleFor(mask: MaskId): NeckStyle {
  return mask === 'pumpkin' || mask === 'mummy' ? BASE : SOFT;
}

/** Signed distance (zone units, + above) to the base's bottom edge: the neckline (with the shoulder slope) moved down by overlapCm. */
export function baseEdgeDistance(n: NeckCapsule, x: number, y: number): number {
  return neckLineDistance(n, x, y, undefined, NECK_BASE.shoulder) + NECK_BASE.overlapCm * n.cm;
}

/** True where the mask base is drawn (above its bottom edge). */
export function baseCovers(n: NeckCapsule, x: number, y: number): boolean {
  return baseEdgeDistance(n, x, y) > 0;
}

/** Lateral offset of a zone point from the neck axis, in bottom radii. */
export function neckLateral(n: NeckCapsule, x: number, y: number): number {
  const abx = n.b[0] - n.a[0], aby = n.b[1] - n.a[1];
  const len = Math.hypot(abx, aby);
  if (!(len > 0)) return Infinity;
  return Math.abs((x - n.a[0]) * aby - (y - n.a[1]) * abx) / len / n.rb;
}

/** Contact shadow (0..1, before the strength) on the shirt at a zone point: below the base edge only, fading down and sideways. */
export function collarShadow(n: NeckCapsule, x: number, y: number): number {
  const d = -baseEdgeDistance(n, x, y);
  if (!(d > 0)) return 0;
  const fall = 1 - smoothstep(0, NECK_BASE.shadowCm * n.cm, d);
  return fall * fall * (1 - smoothstep(NECK_BASE.shadowWidth[0], NECK_BASE.shadowWidth[1], neckLateral(n, x, y)));
}

/** Hang weight of a canonical y: 0 at or above range[0] (rigid with the head), 1 at or below range[1]. */
export function hangWeight(y: number, range: readonly [number, number]): number {
  return smoothstep(range[0], range[1], y);
}

/**
 * Camera-space position of canonical point p (cm) hanging from the pivot top
 * (neck_base.glsl neckHang): w = 0 rigid with the head (face matrix m), w = 1
 * hanging from the pivot without the head's rotation, linear in between.
 */
export function hangPoint(m: ArrayLike<number>, p: Vec3, top: Vec3, w: number): [number, number, number] {
  const rigid = transformPoint(m, p);
  const s = Math.hypot(m[0], m[1], m[2]);
  const t = transformPoint(m, top);
  return [0, 1, 2].map((i) => rigid[i] + (t[i] + s * (p[i] - top[i]) - rigid[i]) * w) as [number, number, number];
}
