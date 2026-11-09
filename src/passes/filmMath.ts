import { mulberry32 } from '../app/rng.ts';

/** Scratches per twos frame: P(0) = 0.4, P(1) = 0.3, P(2) = 0.2, P(3) = 0.1. */
export const MAX_SCRATCHES = 3;
const SCRATCH_CDF = [0.4, 0.7, 0.9] as const;
export const SCRATCH_ALPHA: readonly [number, number] = [0.08, 0.18];
/** Scratch length as a fraction of the frame height. */
const SCRATCH_LENGTH: readonly [number, number] = [0.65, 1.0];
/** Sideways wobble along the scratch, px. */
const SCRATCH_JITTER_PX: readonly [number, number] = [0.3, 1.2];
/** Gate weave: maximum whole-image shift per twos frame, px. */
export const WEAVE_MAX_PX = 0.6;

export interface Scratch {
  /** Center x in output px (GL convention, left = 0). */
  x: number;
  alpha: number;
  /** Vertical extent in uv (0 = bottom). */
  y0: number;
  y1: number;
  /** Wobble amplitude (px) and phase (rad). */
  jitter: number;
  phase: number;
}

export interface FilmFrame {
  /** Non-negative 31-bit grain / dust seed. */
  seed: number;
  /** Whole-image shift in px. */
  weave: [number, number];
  scratches: Scratch[];
}

function lerp(r: readonly [number, number], t: number): number {
  return r[0] + (r[1] - r[0]) * t;
}

/** Deterministic per-twos-frame film parameters (grain seed, gate weave, scratches). */
export function filmFrame(twos: number, width: number): FilmFrame {
  const rng = mulberry32(Math.imul(twos | 0, 0x9e3779b1) ^ 0x5bd1e995);
  const seed = Math.floor(rng() * 0x7fffffff);

  const angle = rng() * Math.PI * 2;
  const radius = WEAVE_MAX_PX * rng();
  const weave: [number, number] = [Math.cos(angle) * radius, Math.sin(angle) * radius];

  const c = rng();
  let count = MAX_SCRATCHES;
  for (let i = 0; i < SCRATCH_CDF.length; i++) {
    if (c < SCRATCH_CDF[i]) {
      count = i;
      break;
    }
  }
  const scratches: Scratch[] = [];
  for (let i = 0; i < count; i++) {
    const len = lerp(SCRATCH_LENGTH, rng());
    const y0 = (1 - len) * rng();
    scratches.push({
      x: Math.floor(rng() * Math.max(1, width)) + 0.5,
      alpha: lerp(SCRATCH_ALPHA, rng()),
      y0,
      y1: y0 + len,
      jitter: lerp(SCRATCH_JITTER_PX, rng()),
      phase: rng() * Math.PI * 2,
    });
  }
  return { seed, weave, scratches };
}
