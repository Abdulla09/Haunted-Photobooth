/**
 * Pure layout / timing helpers of the Dead forest background
 * (bg_moonlit.frag.glsl, id 'moonlit'). No GL imports, so everything here
 * runs in Vitest.
 *
 * Positions are across the portal box (x01 0..1 left to right, y01 0..1 bottom
 * to top), sizes in box heights, like the shader.
 */
import { mulberry32 } from '../app/rng.ts';

/** Depth layers, far to near. */
export const TREE_LAYERS = 3;
/** Trees per layer, far to near (uniform vec4 uTrees[MAX_TREES]). */
export const TREES_PER_LAYER: readonly number[] = [7, 5, 4];
export const MAX_TREES = 16;
/** Base height (y01) of each layer: far trees stand on the distant ground. */
export const LAYER_BASE: readonly number[] = [0.3, 0.16, -0.06];
/** Height range (box heights) of each layer; near trunks run out of the top. */
export const LAYER_HEIGHT: readonly (readonly [number, number])[] = [
  [0.3, 0.46],
  [0.58, 0.8],
  [1.15, 1.35],
];
/** Near trees stay at the sides, framing the person: x01 outside this band. */
export const NEAR_FREE: readonly [number, number] = [0.24, 0.76];

/**
 * Tree layout, deterministic for a seed: MAX_TREES x (x01, layer, height, lean),
 * far layer first (the shader draws in order, nearer trees on top). x01 is the
 * trunk base across the box (slightly beyond it at the edges), layer 0 = far,
 * height in box heights, lean in [-1, 1] (trunk top offset sign / amount).
 * Trees of one layer are spread over evenly spaced slots with jitter, so they
 * never bunch up; near trees avoid the NEAR_FREE centre band.
 */
export function treeLayout(seed = 11, out = new Float32Array(MAX_TREES * 4)): Float32Array {
  const rnd = mulberry32(seed);
  let i = 0;
  for (let layer = 0; layer < TREE_LAYERS; layer++) {
    const n = TREES_PER_LAYER[layer];
    const [h0, h1] = LAYER_HEIGHT[layer];
    for (let j = 0; j < n; j++) {
      let x01: number;
      if (layer === TREE_LAYERS - 1) {
        // Two per side: one near the box edge, one a little inside.
        const side = j % 2;
        const k = Math.floor(j / 2);
        const inner = (k + 0.2 + 0.6 * rnd()) / Math.ceil(n / 2); // (0, 1)
        const d = -0.04 + (NEAR_FREE[0] + 0.04 - 0.02) * inner; // [-0.04, NEAR_FREE[0] - 0.02)
        x01 = side === 0 ? d : 1 - d;
      } else {
        x01 = -0.04 + (1.08 * (j + 0.15 + 0.7 * rnd())) / n;
      }
      const height = h0 + (h1 - h0) * rnd();
      const lean = (rnd() * 2 - 1) * (layer === TREE_LAYERS - 1 ? 0.6 : 1);
      out.set([x01, layer, height, lean], i * 4);
      i++;
    }
  }
  return out;
}

/** The watcher (a tall thin figure between the far trees): one appearance per period. */
export const WATCHER_PERIOD = 96; // twos frames, 8 s at 12 fps
/** Twos frames per appearance (it flickers in and out inside them). */
export const WATCHER_FRAMES = 10;

/**
 * Watcher uniform for twos frame `twos`: [x01, alpha]. Once per
 * WATCHER_PERIOD, for WATCHER_FRAMES contiguous frames at a seeded offset,
 * it stands at a seeded x01 in one of the gaps beside the person
 * ([0.08, 0.3] or [0.7, 0.92]), alpha in (0, 1]; some frames inside an
 * appearance drop out (alpha 0) so it seems to flicker. Otherwise alpha = 0.
 * Deterministic; non-finite input counts as frame 0.
 */
export function watcherUniform(twos: number): [number, number] {
  const t = Number.isFinite(twos) ? Math.floor(twos) : 0;
  const k = Math.floor(t / WATCHER_PERIOD);
  const rnd = mulberry32((Math.imul(k, 0x2c1b3c6d) ^ 0x51ed27) >>> 0);
  const start = Math.floor(rnd() * (WATCHER_PERIOD - WATCHER_FRAMES + 1));
  const side = rnd() < 0.5;
  const x01 = side ? 0.08 + 0.22 * rnd() : 0.7 + 0.22 * rnd();
  const local = t - k * WATCHER_PERIOD - start;
  if (local < 0 || local >= WATCHER_FRAMES) return [x01, 0];
  // First and last frames always show; the middle ones drop out at random.
  const keep = local === 0 || local === WATCHER_FRAMES - 1 || mulberry32((t * 977 + 3) >>> 0)() > 0.3;
  if (!keep) return [x01, 0];
  // Fades in and out over the appearance.
  const u = (local + 0.5) / WATCHER_FRAMES;
  return [x01, 0.55 + 0.45 * Math.sin(Math.PI * u)];
}
