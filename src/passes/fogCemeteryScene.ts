/**
 * Pure layout helpers of the Fog cemetery background (bg_graveyard.frag.glsl,
 * id 'graveyard'). No GL imports, so everything here runs in Vitest.
 *
 * Positions are across the portal box (x01 0..1 left to right, y01 0..1 bottom
 * to top), sizes in box heights, like the shader.
 */
import { mulberry32 } from '../app/rng.ts';

/** Gravestone count of bg_graveyard.frag.glsl (uniform vec4 uStonesA / uStonesB[MAX_GRAVES]). */
export const MAX_GRAVES = 16;
/** Rows, far to near, and stones per row (the shader draws in order). */
export const GRAVE_ROWS = 3;
export const GRAVES_PER_ROW: readonly number[] = [7, 5, 4];
/** Base height (y01) of each row: farther rows stand higher, toward the horizon. */
export const ROW_BASE: readonly number[] = [0.4, 0.28, 0.08];
/** Size scale of each row (perspective). */
export const ROW_SCALE: readonly number[] = [0.55, 0.85, 1.5];
/** Shapes: 0 arched headstone, 1 cross, 2 obelisk, 3 shouldered slab. */
export const GRAVE_KINDS = 4;
/** Near stones stay beside the person: x01 outside this band. */
export const NEAR_GRAVE_FREE: readonly [number, number] = [0.3, 0.7];

/**
 * Gravestone layout, deterministic for a seed. Two arrays of MAX_GRAVES vec4s,
 * far row first:
 *   a: (x01, halfW, h, tilt), x01 the base centre across the box, halfW / h in
 *      box heights (row-scaled), tilt in radians (some lean hard);
 *   b: (kind, row, broken, sink): kind an integer in [0, GRAVE_KINDS), row 0 =
 *      far, broken in [0, 1) the remaining height fraction of a broken stone
 *      (0 = intact), sink the base sunk into the ground (box heights).
 * Crosses and obelisks are taller and narrower than slabs; near stones avoid
 * NEAR_GRAVE_FREE.
 */
export function gravestoneLayout(seed = 5): { a: Float32Array; b: Float32Array } {
  const rnd = mulberry32(seed);
  const a = new Float32Array(MAX_GRAVES * 4);
  const b = new Float32Array(MAX_GRAVES * 4);
  const kindShift = Math.floor(rnd() * GRAVE_KINDS);
  let i = 0;
  for (let row = 0; row < GRAVE_ROWS; row++) {
    const n = GRAVES_PER_ROW[row];
    const s = ROW_SCALE[row];
    for (let j = 0; j < n; j++) {
      let x01: number;
      if (row === GRAVE_ROWS - 1) {
        const side = j % 2;
        const k = Math.floor(j / 2);
        const d = 0.03 + (NEAR_GRAVE_FREE[0] - 0.1) * ((k + 0.2 + 0.6 * rnd()) / Math.ceil(n / 2));
        x01 = side === 0 ? d : 1 - d;
      } else {
        x01 = 0.02 + (0.96 * (j + 0.2 + 0.6 * rnd())) / n;
      }
      const kind = (i * 3 + kindShift + row) % GRAVE_KINDS;
      const tall = kind === 1 || kind === 2;
      const halfW = (tall ? 0.035 + 0.015 * rnd() : 0.05 + 0.025 * rnd()) * s;
      const h = (tall ? 0.22 + 0.08 * rnd() : 0.13 + 0.07 * rnd()) * s;
      const hard = rnd() < 0.3;
      const tilt = (rnd() * 2 - 1) * (hard ? 0.22 : 0.06);
      const broken = kind !== 2 && rnd() < 0.22 ? 0.45 + 0.35 * rnd() : 0;
      const sink = 0.01 * s * rnd();
      a.set([x01, halfW, h, tilt], i * 4);
      b.set([kind, row, broken, sink], i * 4);
      i++;
    }
  }
  return { a, b };
}

/** The leafless tree: base x01 and height (box heights), at the mid row. */
export const CEMETERY_TREE: readonly [number, number] = [0.9, 1.0];
