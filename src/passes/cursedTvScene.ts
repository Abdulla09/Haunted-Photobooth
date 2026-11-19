/**
 * Pure animation helpers of the Cursed TV background (bg_cursedtv.frag.glsl).
 * No GL imports, so everything here runs in Vitest.
 */
import { mulberry32 } from '../app/rng.ts';

/** Stripe count of bg_cursedtv.frag.glsl (uniform vec4 uGlitch[MAX_GLITCH_STRIPES]). */
export const MAX_GLITCH_STRIPES = 3;
/** One glitch per period (twos frames, 12 fps): every ~3.3 s, at a seeded offset inside it. */
export const GLITCH_PERIOD = 40;
/** A glitch lasts this many twos frames. */
export const GLITCH_FRAMES = 3;

/**
 * Glitch stripe uniforms for twos frame `twos`: MAX_GLITCH_STRIPES x
 * (y01, halfH, offset, 0), y01 the stripe centre across the portal box
 * (y up), halfH its half height in box heights and offset the horizontal
 * tear in box heights. Inactive stripes have halfH = 0. Exactly one glitch
 * of GLITCH_FRAMES frames per GLITCH_PERIOD, its start and its stripes
 * derived from the period / frame index, so the schedule is deterministic.
 */
export function glitchStripes(twos: number, out = new Float32Array(MAX_GLITCH_STRIPES * 4)): Float32Array {
  out.fill(0);
  const t = Number.isFinite(twos) ? Math.floor(twos) : 0;
  const k = Math.floor(t / GLITCH_PERIOD);
  const start = Math.floor(mulberry32((k * 7919 + 13) >>> 0)() * (GLITCH_PERIOD - GLITCH_FRAMES + 1));
  const local = t - k * GLITCH_PERIOD - start;
  if (local < 0 || local >= GLITCH_FRAMES) return out;
  const rnd = mulberry32((k * 31 + local * 7 + 5) >>> 0);
  const n = 1 + Math.floor(rnd() * MAX_GLITCH_STRIPES);
  for (let i = 0; i < n; i++) {
    const y01 = 0.1 + 0.8 * rnd();
    const halfH = 0.012 + 0.03 * rnd();
    const offset = (rnd() < 0.5 ? -1 : 1) * (0.02 + 0.06 * rnd());
    out.set([y01, halfH, offset, 0], i * 4);
  }
  return out;
}

/** Screen_Space point (x right, y down, 0..1). */
interface Pt { readonly x: number; readonly y: number }

/**
 * The TV set's frame from the (unscaled) portal quad TL, TR, BR, BL: a
 * rotated rectangle [cx, cy, halfW, halfH, cos, sin] in fh (x right, y up,
 * frame height = 1), centred on the quad, sides the averaged quad edges, so
 * the bezel follows a tilted portal instead of its bounding box. The whole
 * frame without a (valid) quad.
 */
export function tvFrameFh(view: { quad: readonly Pt[] | null }, aspect: number): [number, number, number, number, number, number] {
  const full: [number, number, number, number, number, number] = [aspect / 2, 0.5, aspect / 2, 0.5, 1, 0];
  const q = view.quad;
  if (!q || q.length !== 4 || !(aspect > 0)) return full;
  const p = q.map((v) => [v.x * aspect, 1 - v.y]);
  if (!p.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))) return full;
  const [tl, tr, br, bl] = p;
  const ux = (tr[0] - tl[0] + br[0] - bl[0]) / 2, uy = (tr[1] - tl[1] + br[1] - bl[1]) / 2;
  const vx = (tl[0] - bl[0] + tr[0] - br[0]) / 2, vy = (tl[1] - bl[1] + tr[1] - br[1]) / 2;
  const w = Math.hypot(ux, uy), h = Math.hypot(vx, vy);
  if (w < 1e-3 || h < 1e-3) return full;
  const cx = (tl[0] + tr[0] + br[0] + bl[0]) / 4, cy = (tl[1] + tr[1] + br[1] + bl[1]) / 4;
  return [cx, cy, w / 2, h / 2, ux / w, uy / w];
}

/** Whether a glitch shows on twos frame `twos`. */
export function glitchActive(twos: number): boolean {
  return glitchStripes(twos)[1] > 0;
}
