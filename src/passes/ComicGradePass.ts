import type { GlContext } from '../gl/GlContext.ts';
import { GlState } from '../gl/GlState.ts';
import { Program } from '../gl/Program.ts';
import { Quad } from '../gl/Quad.ts';
import { PALETTE_VEC3 } from '../app/palette.ts';
import vert from '../shaders/fullscreen.vert.glsl?raw';
import gradeFrag from '../shaders/comic_grade.frag.glsl?raw';
import { filmFrame, shadowNavyFor, type FilmFrame } from './filmMath.ts';
import type { FrameState, RenderPass } from './Pass.ts';

/**
 * Comic print grade: targets.monster -> targets.grade (never the same
 * texture), one full-res pass (comic_grade.frag.glsl). Seed and plate offset
 * come from filmFrame(frame.twos), so they change once per twos frame.
 */
export class ComicGradePass implements RenderPass {
  readonly name = 'comic-grade';
  private ctx!: GlContext;
  private grade!: Program;
  private quad!: Quad;
  private film: FilmFrame | null = null;
  private filmTwos = NaN;

  init(ctx: GlContext): void {
    this.ctx = ctx;
    this.grade = new Program(ctx.gl, vert, gradeFrag, 'comic_grade');
    this.quad = new Quad(ctx.gl);
  }

  enabled(_frame: FrameState): boolean {
    return true;
  }

  render(frame: FrameState): void {
    const gl = this.ctx.gl;
    const src = frame.targets.monster;
    const dst = frame.targets.grade;
    if (!this.film || frame.twos !== this.filmTwos) {
      this.film = filmFrame(frame.twos);
      this.filmTwos = frame.twos;
    }
    GlState.begin(gl, dst, 'off');
    const p = this.grade;
    p.use();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    p.setInt('uSrc', 0);
    p.setFloat('uTexel', [1 / dst.w, 1 / dst.h]);
    p.setFloat('uOffset', this.film.offset);
    p.setInt('uSeed', this.film.seed);
    p.setFloat('uNavy', PALETTE_VEC3.navy);
    p.setFloat('uPaper', PALETTE_VEC3.paper);
    p.setFloat('uShadowNavy', shadowNavyFor(frame.mask));
    this.quad.draw();
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  resize(_w: number, _h: number): void {}

  dispose(): void {
    if (!this.ctx) return;
    this.grade.dispose();
    this.quad.dispose();
  }
}
