/**
 * Pure layout / animation helpers of the night backgrounds (bg_moonlit.frag.glsl,
 * bg_graveyard.frag.glsl). No GL imports, so everything here runs in Vitest.
 *
 * Units: "frame heights" (fh), the output height = 1, y up, like the shaders.
 */
import { mulberry32 } from '../app/rng.ts';
import type { PortalView } from '../portal/PortalController.ts';

/** Bat count of bg_moonlit.frag.glsl (uniform vec4 uBats[MAX_BATS]). */
export const MAX_BATS = 6;
/** Tombstone count of bg_graveyard.frag.glsl (uniform vec4 uStones[MAX_STONES]). */
export const MAX_STONES = 9;
/** Stones in the back row (drawn first, smaller, hazier); the rest are the front row. */
export const BACK_STONES = 4;
/** Tombstone shapes: rounded top, cross, shouldered slab. */
export const STONE_KINDS = 3;

/** One bat's flight loop inside the portal box (x01 / y01 across the box, sizes in box heights). */
interface BatPath {
  cx: number; cy: number; rx: number; ry: number;
  /** Loop speed, radians per twos frame (sign = direction). */
  w: number; phase: number; size: number;
  /** Flap period in twos frames. */
  flap: number;
}

/** Hand-placed loops in the upper part of the box, both sides, some crossing the moon. */
const BAT_PATHS: readonly BatPath[] = [
  { cx: 0.17, cy: 0.80, rx: 0.07, ry: 0.04, w: 0.035, phase: 0.0, size: 0.050, flap: 4 },
  { cx: 0.82, cy: 0.72, rx: 0.08, ry: 0.05, w: -0.03, phase: 1.7, size: 0.060, flap: 5 },
  { cx: 0.30, cy: 0.92, rx: 0.08, ry: 0.03, w: 0.045, phase: 3.1, size: 0.036, flap: 3 },
  { cx: 0.70, cy: 0.90, rx: 0.07, ry: 0.03, w: -0.04, phase: 4.4, size: 0.032, flap: 3 },
  { cx: 0.88, cy: 0.52, rx: 0.05, ry: 0.04, w: 0.028, phase: 2.2, size: 0.042, flap: 4 },
  { cx: 0.12, cy: 0.58, rx: 0.05, ry: 0.04, w: -0.033, phase: 5.3, size: 0.038, flap: 4 },
];

/**
 * Bat uniforms for twos frame `twos`: MAX_BATS x (x01, y01, size, flap) with
 * (x01, y01) the body position across the portal box (0..1, y up), size the
 * half wingspan (box heights) and flap in [-1, 1] (1 = wings up). Each bat
 * flies a figure-eight loop and flaps every `flap` twos frames, so it moves
 * on twos and loops forever.
 */
export function batUniforms(twos: number, out = new Float32Array(MAX_BATS * 4)): Float32Array {
  const t = Number.isFinite(twos) ? twos : 0;
  for (let i = 0; i < MAX_BATS; i++) {
    const b = BAT_PATHS[i];
    const a = b.w * t + b.phase;
    out[i * 4] = b.cx + b.rx * Math.cos(a);
    out[i * 4 + 1] = b.cy + b.ry * Math.sin(2 * a);
    out[i * 4 + 2] = b.size;
    out[i * 4 + 3] = Math.cos((2 * Math.PI * (t + i)) / b.flap);
  }
  return out;
}

/**
 * Tombstone layout, deterministic for a seed. Two arrays of MAX_STONES vec4s,
 * back row first (the shader draws in order, later stones on top):
 *   a: (x01, halfW, h, tilt) with x01 the base position across the portal box
 *      [0, 1], halfW / h in box heights, tilt in radians;
 *   b: (kind, lift, shade, 0) with kind an integer in [0, STONE_KINDS), lift
 *      the base above the ground line (box heights) and shade 1 front / < 1 back.
 * The centre third (where the body stands) is left free.
 */
export function tombstoneLayout(seed = 7): { a: Float32Array; b: Float32Array } {
  const rnd = mulberry32(seed);
  const a = new Float32Array(MAX_STONES * 4);
  const b = new Float32Array(MAX_STONES * 4);
  const kindShift = Math.floor(rnd() * STONE_KINDS);
  for (let i = 0; i < MAX_STONES; i++) {
    const back = i < BACK_STONES;
    const n = back ? BACK_STONES : MAX_STONES - BACK_STONES;
    const j = back ? i : i - BACK_STONES;
    // Slots alternate left / right of the free centre: left [0.02, 0.34], right [0.66, 0.98].
    const perSide = Math.ceil(n / 2);
    const side = j % 2;
    const k = Math.floor(j / 2);
    const slot = (k + 0.5 + (rnd() - 0.5) * 0.5) / perSide; // (0, 1)
    const inner = back ? slot : 1 - slot; // back row nearer the centre
    const x01 = side === 0 ? 0.02 + 0.32 * inner : 0.98 - 0.32 * inner;
    const scale = back ? 0.62 : 1;
    const halfW = (0.05 + 0.025 * rnd()) * scale;
    const h = (0.15 + 0.09 * rnd()) * scale;
    const tilt = (rnd() - 0.5) * (rnd() < 0.5 ? 0.36 : 0.1);
    // Kinds cycle (from a seeded start), so every row mixes all shapes.
    const kind = (i + kindShift) % STONE_KINDS;
    a.set([x01, halfW, h, tilt], i * 4);
    b.set([kind, back ? 0.05 : 0, back ? 0.7 : 1, 0], i * 4);
  }
  return { a, b };
}

/**
 * Bounding box of the (unscaled) portal quad in uv (x right, y up):
 * [x0, y0, x1, y1], clamped to [0, 1]; the whole frame without a quad. The
 * night scenery (trees, ground, stones) is framed by it so it stays inside
 * the portal wherever the user holds it.
 */
export function portalBoxUv(view: Pick<PortalView, 'quad'>): [number, number, number, number] {
  const q = view.quad;
  if (!q) return [0, 0, 1, 1];
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
  for (const p of q) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return [0, 0, 1, 1];
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, 1 - p.y); y1 = Math.max(y1, 1 - p.y);
  }
  const c = (v: number) => Math.min(1, Math.max(0, v));
  x0 = c(x0); x1 = c(x1); y0 = c(y0); y1 = c(y1);
  if (x1 - x0 < 1e-3 || y1 - y0 < 1e-3) return [0, 0, 1, 1];
  return [x0, y0, x1, y1];
}

/** Moon (Moonlit night) / glow core (Graveyard fog) radius per head size (forehead-to-chin). */
export const MOON_PER_HEAD = 0.95;
/** Moon radius without a tracked face, and the clamp range, fh. */
export const MOON_FALLBACK_FH = 0.25;
export const MOON_MIN_FH = 0.15;
export const MOON_MAX_FH = 0.45;

/**
 * Moon radius in fh: a little wider than the skull's cranium, so its ink rim
 * and halo frame the head at any distance from the camera.
 */
export function moonRadiusFh(head: { valid: boolean; size: number }): number {
  if (!head.valid || !Number.isFinite(head.size) || head.size <= 0) return MOON_FALLBACK_FH;
  return Math.min(MOON_MAX_FH, Math.max(MOON_MIN_FH, head.size * MOON_PER_HEAD));
}
