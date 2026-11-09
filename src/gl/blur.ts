import { GlState } from './GlState.ts';
import type { Program } from './Program.ts';
import type { Quad } from './Quad.ts';
import { createTarget, disposeTarget, type Target } from './Targets.ts';

/** Taps per side in blur9.frag.glsl. */
export const BLUR9_TAPS_PER_SIDE = 4;

/**
 * One separable blur9 round on the R channel: src -> tmp (horizontal) ->
 * dst (vertical). `radius` is the outermost tap in frame-height units;
 * src may be any texture covering the same frame (UVs are shared).
 */
export function separableBlur9(
  gl: WebGL2RenderingContext,
  blur: Program,
  quad: Quad,
  src: WebGLTexture,
  tmp: Target,
  dst: Target,
  radius: number,
): void {
  const stepV = radius / BLUR9_TAPS_PER_SIDE;
  const stepH = stepV * (dst.h / dst.w);
  blur.use();
  blur.setInt('uSrc', 0);
  GlState.begin(gl, tmp, 'off');
  gl.bindTexture(gl.TEXTURE_2D, src);
  blur.setFloat('uStep', [stepH, 0]);
  quad.draw();
  GlState.begin(gl, dst, 'off');
  gl.bindTexture(gl.TEXTURE_2D, tmp.tex);
  blur.setFloat('uStep', [0, stepV]);
  quad.draw();
  gl.bindTexture(gl.TEXTURE_2D, null);
}

/** Returns `t` if it already is w x h, otherwise a fresh target (disposing the old one). */
export function ensureTarget(gl: WebGL2RenderingContext, t: Target | null, w: number, h: number): Target {
  const tw = Math.max(1, Math.round(w));
  const th = Math.max(1, Math.round(h));
  if (t && t.w === tw && t.h === th) return t;
  if (t) disposeTarget(gl, t);
  return createTarget(gl, tw, th);
}
