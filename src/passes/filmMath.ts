import { mulberry32 } from '../app/rng.ts';
import type { MaskId } from '../app/sceneOptions.ts';

/** Print misregistration: base plate offset in px (red plate one way, cyan the other). */
export const PRINT_OFFSET_PX = 1.2;
/** Per-twos-frame jitter added to the plate offset, px. */
export const PRINT_JITTER_PX = 0.4;

export interface FilmFrame {
  /** Non-negative 31-bit grain seed. */
  seed: number;
  /** Red-plate offset in px (the cyan plate gets the negative); |offset| <= PRINT_OFFSET_PX + PRINT_JITTER_PX. */
  offset: [number, number];
}

/** Deterministic per-twos-frame grade parameters (grain seed, print misregistration). */
export function filmFrame(twos: number): FilmFrame {
  const rng = mulberry32(Math.imul(twos | 0, 0x9e3779b1) ^ 0x5bd1e995);
  const seed = Math.floor(rng() * 0x7fffffff);
  const angle = rng() * Math.PI * 2;
  const radius = PRINT_JITTER_PX * rng();
  const base = PRINT_OFFSET_PX * Math.SQRT1_2; // toward the lower right
  return { seed, offset: [base + Math.cos(angle) * radius, -base + Math.sin(angle) * radius] };
}

/** Share of navy mixed into pure black by the shared grade (comic_grade.frag.glsl uShadowNavy). */
export const SHADOW_NAVY = 0.3;
/** Reduced lift for the Stalker mask, so its silhouette reads truly black. */
export const SHADOW_NAVY_STALKER = 0.06;

/** Navy shadow lift of the shared grade for a head mask: the stalker keeps its blacks. */
export function shadowNavyFor(mask: MaskId): number {
  return mask === 'stalker' ? SHADOW_NAVY_STALKER : SHADOW_NAVY;
}
