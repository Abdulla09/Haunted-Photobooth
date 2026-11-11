import type { GlContext } from '../gl/GlContext.ts';
import { ensureTarget } from '../gl/blur.ts';
import { withIncludes } from '../gl/glslInclude.ts';
import { GlState } from '../gl/GlState.ts';
import { Program } from '../gl/Program.ts';
import { Quad } from '../gl/Quad.ts';
import { disposeTarget, type Target } from '../gl/Targets.ts';
import { SPIDER_VEC3 } from '../app/palette.ts';
import vert from '../shaders/fullscreen.vert.glsl?raw';
import halftoneSrc from '../shaders/halftone.glsl?raw';
import bgFrag from '../shaders/comic_bg.frag.glsl?raw';
import feedFrag from '../shaders/feed.frag.glsl?raw';
import { halftoneCellPx } from './comicMath.ts';
import type { FrameState, RenderPass } from './Pass.ts';

/**
 * Comic room: the mirrored camera colour at 1/4 res, then comic_bg.frag.glsl
 * (light defocus, navy / blue / paper posterize, halftone, soft ink). Opaque
 * output. With frame.backgroundEffect off it only copies the mirrored camera
 * image (the shared colour grade still runs over it).
 */
export class ComicBackgroundPass implements RenderPass {
  readonly name = 'comic-background';
  private ctx!: GlContext;
  private bg!: Program;
  private feed!: Program;
  private quad!: Quad;
  private q: Target | null = null;
  private readonly pickTarget: (frame: FrameState) => Target | null;

  constructor(pickTarget: (frame: FrameState) => Target | null = () => null) {
    this.pickTarget = pickTarget;
  }

  init(ctx: GlContext): void {
    this.ctx = ctx;
    const gl = ctx.gl;
    this.bg = new Program(gl, vert, withIncludes(bgFrag, halftoneSrc), 'comic_bg');
    this.feed = new Program(gl, vert, feedFrag, 'feed');
    this.quad = new Quad(gl);
  }

  enabled(frame: FrameState): boolean {
    return frame.mode !== 'normal';
  }

  private drawFeed(frame: FrameState, target: Target | null): void {
    const gl = this.ctx.gl;
    GlState.begin(gl, target, 'off', frame.size);
    this.feed.use();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, frame.textures.video);
    this.feed.setInt('uVideo', 0);
    this.quad.draw();
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  render(frame: FrameState): void {
    const target = this.pickTarget(frame);
    if (!frame.backgroundEffect) {
      this.drawFeed(frame, target);
      return;
    }
    const gl = this.ctx.gl;
    const { w, h } = frame.size;
    this.q = ensureTarget(gl, this.q, w / 4, h / 4);
    // 1. Mirrored colour -> 1/4 res.
    this.drawFeed(frame, this.q);

    // 2. Comic room into the destination.
    const res: [number, number] = target ? [target.w, target.h] : [w, h];
    GlState.begin(gl, target, 'off', frame.size);
    const p = this.bg;
    p.use();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.q.tex);
    p.setInt('uColor', 0);
    p.setFloat('uQTexel', [1 / this.q.w, 1 / this.q.h]);
    p.setFloat('uCell', halftoneCellPx(res[1]));
    p.setFloat('uInk', SPIDER_VEC3.ink);
    p.setFloat('uNavy', SPIDER_VEC3.navy);
    p.setFloat('uBlue', SPIDER_VEC3.blue);
    p.setFloat('uPaper', SPIDER_VEC3.paper);
    this.quad.draw();
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  resize(_w: number, _h: number): void {}

  dispose(): void {
    if (!this.ctx) return;
    const gl = this.ctx.gl;
    if (this.q) disposeTarget(gl, this.q);
    this.q = null;
    this.bg.dispose();
    this.feed.dispose();
    this.quad.dispose();
  }
}
