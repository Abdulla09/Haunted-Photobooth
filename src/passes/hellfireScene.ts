/**
 * Pure animation helpers of the Hellfire background (bg_hellfire.frag.glsl).
 * No GL imports, so everything here runs in Vitest.
 */
import { mulberry32 } from '../app/rng.ts';

/** Ember count of bg_hellfire.frag.glsl (uniform vec4 uEmbers[MAX_EMBERS]). */
export const MAX_EMBERS = 10;
/** Lowest / highest y01 of an ember across the portal box (it wraps from top to bottom). */
export const EMBER_Y_MIN = 0.04;
export const EMBER_Y_MAX = 0.98;
/** Fixed seed of the ember set. */
const EMBER_SEED = 11;

interface Ember {
  x: number;
  /** Horizontal sway amplitude (box widths) and angular speed (radians per twos frame). */
  sway: number;
  swayW: number;
  /** Rise speed, box heights per twos frame. */
  speed: number;
  phase: number;
  /** Half size, box heights. */
  size: number;
}

const EMBERS: readonly Ember[] = (() => {
  const rnd = mulberry32(EMBER_SEED);
  return Array.from({ length: MAX_EMBERS }, (_, i) => ({
    // Alternate sides so sparks rise all across the panel, more toward the flames at the edges.
    x: i % 2 === 0 ? 0.05 + 0.4 * rnd() : 0.55 + 0.4 * rnd(),
    sway: 0.01 + 0.025 * rnd(),
    swayW: 0.15 + 0.2 * rnd(),
    speed: 0.006 + 0.008 * rnd(),
    phase: rnd(),
    size: 0.011 + 0.008 * rnd(),
  }));
})();

const fract = (v: number) => v - Math.floor(v);

/**
 * Ember uniforms for twos frame `twos`: MAX_EMBERS x (x01, y01, size, glow)
 * with (x01, y01) across the portal box (0..1, y up), size the half size in
 * box heights (shrinking as the spark rises) and glow in {0.7, 1}, toggling
 * each twos frame (flicker). Each spark drifts upward with a slight sway and
 * wraps back to the bottom, so the loop runs forever on twos.
 */
export function emberUniforms(twos: number, out = new Float32Array(MAX_EMBERS * 4)): Float32Array {
  const t = Number.isFinite(twos) ? twos : 0;
  for (let i = 0; i < MAX_EMBERS; i++) {
    const e = EMBERS[i];
    const life = fract(e.phase + e.speed * t);
    out[i * 4] = e.x + e.sway * Math.sin(e.swayW * t + e.phase * 2 * Math.PI);
    out[i * 4 + 1] = EMBER_Y_MIN + (EMBER_Y_MAX - EMBER_Y_MIN) * life;
    out[i * 4 + 2] = e.size * (1 - 0.5 * life);
    out[i * 4 + 3] = (Math.floor(t) + i) % 2 === 0 ? 1 : 0.7;
  }
  return out;
}
