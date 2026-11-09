import type { GlContext } from '../gl/GlContext.ts';
import { ensureTarget, separableBlur9 } from '../gl/blur.ts';
import { GlState } from '../gl/GlState.ts';
import { Program } from '../gl/Program.ts';
import { Quad } from '../gl/Quad.ts';
import { disposeTarget, type Target } from '../gl/Targets.ts';
import { NOIR_VEC3 } from '../app/palette.ts';
import vert from '../shaders/fullscreen.vert.glsl?raw';
import blurFrag from '../shaders/blur9.frag.glsl?raw';
import thresholdFrag from '../shaders/halation_threshold.frag.glsl?raw';
import gradeFrag from '../shaders/noir_grade.frag.glsl?raw';
import { filmFrame, MAX_SCRATCHES, type FilmFrame } from './filmMath.ts';
import type { FrameState, RenderPass } from './Pass.ts';

/** Halation: luminance above this glows (above the goggle glass, #C4C4C4..#E6E6E6, so the lenses never glow). */
const HALATION_THRESHOLD = 0.92;
/** Halation blur (1/4 res, one blur9 round), outermost tap in frame-height units. */
const HALATION_RADIUS = 0.012;

/**
 * Film grade: targets.monster -> targets.grade (never the same texture).
 * One 1/4-res threshold + blur9 round for the halation, then one full-res
 * pass (noir_grade.frag.glsl). Seed, weave and scratches come from
 * filmFrame(frame.twos), so they change once per twos frame.
 */
export class NoirGradePass implements RenderPass {
  readonly name = 'noir-grade';
  private ctx!: GlContext;
  private threshold!: Program;
  private blur!: Program;
  private grade!: Program;
  private quad!: Quad;
  private qA: Target | null = null;
  private qB: Target | null = null;
  private qTmp: Target | null = null;
  private film: FilmFrame | null = null;
  private filmTwos = NaN;
  private filmWidth = 0;
  private readonly scratch = new Float32Array(MAX_SCRATCHES * 4);
  private readonly scratchJit = new Float32Array(MAX_SCRATCHES * 2);

  init(ctx: GlContext): void {
    this.ctx = ctx;
    const gl = ctx.gl;
    this.threshold = new Program(gl, vert, thresholdFrag, 'halation_threshold');
    this.blur = new Program(gl, vert, blurFrag, 'blur9');
    this.grade = new Program(gl, vert, gradeFrag, 'noir_grade');
    this.quad = new Quad(gl);
  }

  enabled(frame: FrameState): boolean {
    return frame.mode !== 'normal';
  }

  private filmFor(twos: number, width: number): FilmFrame {
    if (!this.film || twos !== this.filmTwos || width !== this.filmWidth) {
      this.film = filmFrame(twos, width);
      this.filmTwos = twos;
      this.filmWidth = width;
    }
    return this.film;
  }

  render(frame: FrameState): void {
    const gl = this.ctx.gl;
    const src = frame.targets.monster;
    const dst = frame.targets.grade;
    this.qA = ensureTarget(gl, this.qA, src.w / 4, src.h / 4);
    this.qB = ensureTarget(gl, this.qB, src.w / 4, src.h / 4);
    this.qTmp = ensureTarget(gl, this.qTmp, src.w / 4, src.h / 4);

    // 1. Halation source: 4x4 box down to 1/4 res + soft threshold, then one blur9 round.
    GlState.begin(gl, this.qA, 'off');
    this.threshold.use();
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    this.threshold.setInt('uSrc', 0);
    this.threshold.setFloat('uSrcTexel', [1 / src.w, 1 / src.h]);
    this.threshold.setFloat('uThreshold', HALATION_THRESHOLD);
    this.quad.draw();
    separableBlur9(gl, this.blur, this.quad, this.qA.tex, this.qTmp, this.qB, HALATION_RADIUS);

    // 2. Full-res grade into the grade target.
    const film = this.filmFor(frame.twos, dst.w);
    this.scratch.fill(0);
    this.scratchJit.fill(0);
    film.scratches.forEach((s, i) => {
      this.scratch.set([s.x, s.alpha, s.y0, s.y1], i * 4);
      this.scratchJit.set([s.jitter, s.phase], i * 2);
    });

    GlState.begin(gl, dst, 'off');
    const p = this.grade;
    p.use();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    p.setInt('uSrc', 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.qB.tex);
    p.setInt('uHalo', 1);
    p.setFloat('uTexel', [1 / dst.w, 1 / dst.h]);
    p.setFloat('uWeave', film.weave);
    p.setInt('uSeed', film.seed);
    p.setInt('uScratchCount', film.scratches.length);
    const ls = p.loc('uScratch');
    if (ls) gl.uniform4fv(ls, this.scratch);
    const lj = p.loc('uScratchJit');
    if (lj) gl.uniform2fv(lj, this.scratchJit);
    p.setFloat('uBlack', NOIR_VEC3.black);
    p.setFloat('uWhite', NOIR_VEC3.white);
    p.setFloat('uPaper', NOIR_VEC3.paper);
    this.quad.draw();
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  resize(_w: number, _h: number): void {}

  dispose(): void {
    if (!this.ctx) return;
    const gl = this.ctx.gl;
    for (const t of [this.qA, this.qB, this.qTmp]) if (t) disposeTarget(gl, t);
    this.qA = this.qB = this.qTmp = null;
    this.threshold.dispose();
    this.blur.dispose();
    this.grade.dispose();
    this.quad.dispose();
  }
}
