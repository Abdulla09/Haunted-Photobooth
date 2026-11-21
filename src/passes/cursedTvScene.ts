/**
 * Pure timing helpers of the Analog horror background (bg_cursedtv.frag.glsl,
 * id 'cursedTv'): when a faint ghost image shows through the static and how
 * the picture jitters vertically. No GL imports, so everything here runs in
 * Vitest. All functions take the 12 fps twos frame index and are
 * deterministic; non-finite input counts as frame 0.
 */
import { mulberry32 } from '../app/rng.ts';

/** One ghost image per period (twos frames): every 5 s at 12 fps. */
export const GHOST_PERIOD = 60;
/** A ghost image lasts this many twos frames (flickering inside). */
export const GHOST_FRAMES = 5;
/** Ghost kinds: 0 none, 1 a dark blurry face, 2 a standing figure, 3 an empty hallway. */
export const GHOST_KINDS = 4;

const frameOf = (twos: number): number => (Number.isFinite(twos) ? Math.floor(twos) : 0);

/**
 * Ghost uniform for twos frame `twos`: [kind, strength, x01, seed]. Once per
 * GHOST_PERIOD, for GHOST_FRAMES contiguous frames at a seeded offset, one
 * seeded kind (1..3) shows at a seeded strength; the first frame always
 * shows, later ones may drop out (strength 0) so it flickers. x01 is where a
 * face / figure stands across the box (beside the person: [0.12, 0.3] or
 * [0.7, 0.88]); seed varies the shape. Outside the window: [0, 0, x01, seed].
 */
export function ghostUniform(twos: number): [number, number, number, number] {
  const t = frameOf(twos);
  const k = Math.floor(t / GHOST_PERIOD);
  const rnd = mulberry32((Math.imul(k, 0x45d9f3b) ^ 0x1b873593) >>> 0);
  const start = Math.floor(rnd() * (GHOST_PERIOD - GHOST_FRAMES + 1));
  const kind = 1 + Math.floor(rnd() * (GHOST_KINDS - 1));
  const x01 = rnd() < 0.5 ? 0.12 + 0.18 * rnd() : 0.7 + 0.18 * rnd();
  const seed = Math.floor(rnd() * 1000);
  const strength = 0.45 + 0.55 * rnd();
  const local = t - k * GHOST_PERIOD - start;
  if (local < 0 || local >= GHOST_FRAMES) return [0, 0, x01, seed];
  const drop = local > 0 && mulberry32((t * 2654435761) >>> 0)() < 0.35;
  if (drop) return [0, 0, x01, seed];
  return [kind, strength * (local === 0 ? 0.7 : 1), x01, seed];
}

/** Vertical hold: small jitter every frame, max offset (box heights). */
export const HOLD_JITTER = 0.004;
/** Every HOLD_SLIP_PERIOD frames the picture slips for one frame by up to HOLD_SLIP. */
export const HOLD_SLIP_PERIOD = 36;
export const HOLD_SLIP = 0.06;

/**
 * Vertical hold offset (box heights, + = picture up) for twos frame `twos`:
 * a jitter in [-HOLD_JITTER, HOLD_JITTER] each frame plus, on one seeded
 * frame per HOLD_SLIP_PERIOD, a slip of [0.02, HOLD_SLIP].
 */
export function holdOffset(twos: number): number {
  const t = frameOf(twos);
  const jitter = (mulberry32((t * 0x9e3779b1) >>> 0)() * 2 - 1) * HOLD_JITTER;
  const k = Math.floor(t / HOLD_SLIP_PERIOD);
  const r = mulberry32((k * 7919 + 101) >>> 0);
  const slipAt = Math.floor(r() * HOLD_SLIP_PERIOD);
  const slip = t - k * HOLD_SLIP_PERIOD === slipAt ? 0.02 + (HOLD_SLIP - 0.02) * r() : 0;
  return jitter + slip;
}
