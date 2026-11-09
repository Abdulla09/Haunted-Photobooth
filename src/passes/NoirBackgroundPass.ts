import type { GlContext } from '../gl/GlContext.ts';
import { ensureTarget, separableBlur9 } from '../gl/blur.ts';
import { withIncludes } from '../gl/glslInclude.ts';
import { GlState } from '../gl/GlState.ts';
import { Program } from '../gl/Program.ts';
import { Quad } from '../gl/Quad.ts';
import { disposeTarget, type Target } from '../gl/Targets.ts';
import { NOIR_VEC3 } from '../app/palette.ts';
import vert from '../shaders/fullscreen.vert.glsl?raw';
import lumFrag from '../shaders/bglum.frag.glsl?raw';
import blurFrag from '../shaders/blur9.frag.glsl?raw';
import halftoneSrc from '../shaders/halftone.glsl?raw';
import bgFrag from '../shaders/noir_bg.frag.glsl?raw';
import feedFrag from '../shaders/feed.frag.glsl?raw';
import { halftoneCellPx } from './noirMath.ts';
import type { FrameState, RenderPass } from './Pass.ts';

/** Defocus blur: 1/4 res, outermost tap as a fraction of frame height. */
const BLUR_RADIUS = 0.014;
/** Bokeh / bloom blur: 1/8 res, outermost tap as a fraction of frame height. */
const WIDE_RADIUS = 0.03;

/**
 * Spider-Noir room: mirrored luminance at 1/4 res + separable blur9, a second
 * wider blur at 1/8 res, then noir_bg.frag.glsl crushes it to near black with
 * soft light-source bloom, thin haze and a light halftone. Opaque output.
 * With frame.backgroundEffect off it only copies the mirrored camera image.
 */
export class NoirBackgroundPass implements RenderPass {
  readonly name = 'noir-background';
  private ctx!: GlContext;
  private lum!: Program;
  private blur!: Program;
  private bg!: Program;
  private feed!: Program;
  private quad!: Quad;
  private qA: Target | null = null;
  private qB: Target | null = null;
  private eA: Target | null = null;
  private eB: Target | null = null;
  private readonly pickTarget: (frame: FrameState) => Target | null;

  constructor(pickTarget: (frame: FrameState) => Target | null = () => null) {
    this.pickTarget = pickTarget;
  }

  init(ctx: GlContext): void {
    this.ctx = ctx;
    const gl = ctx.gl;
    this.lum = new Program(gl, vert, lumFrag, 'bglum');
    this.blur = new Program(gl, vert, blurFrag, 'blur9');
    this.bg = new Program(gl, vert, withIncludes(bgFrag, halftoneSrc), 'noir_bg');
    this.feed = new Program(gl, vert, feedFrag, 'feed');
    this.quad = new Quad(gl);
  }

  enabled(frame: FrameState): boolean {
    return frame.mode !== 'normal';
  }

  render(frame: FrameState): void {
    if (!frame.backgroundEffect) {
      this.renderPlainRoom(frame);
      return;
    }
    const gl = this.ctx.gl;
    const { w, h } = frame.size;
    this.qA = ensureTarget(gl, this.qA, w / 4, h / 4);
    this.qB = ensureTarget(gl, this.qB, w / 4, h / 4);
    this.eA = ensureTarget(gl, this.eA, w / 8, h / 8);
    this.eB = ensureTarget(gl, this.eB, w / 8, h / 8);
    const qA = this.qA;

    // 1. Mirrored luminance -> qA (1/4 res).
    GlState.begin(gl, qA, 'off');
    this.lum.use();
    gl.bindTexture(gl.TEXTURE_2D, frame.textures.video);
    this.lum.setInt('uVideo', 0);
    this.lum.setFloat('uTexel', [1 / qA.w, 1 / qA.h]);
    this.quad.draw();

    // 2. Wide blur from the sharp 1/4-res luminance -> eA (1/8 res), then the
    //    1/4-res defocus blur in place (qA -> qB -> qA).
    separableBlur9(gl, this.blur, this.quad, qA.tex, this.eB, this.eA, WIDE_RADIUS);
    separableBlur9(gl, this.blur, this.quad, qA.tex, this.qB, qA, BLUR_RADIUS);

    // 3. Composite into the destination.
    const target = this.pickTarget(frame);
    const res: [number, number] = target ? [target.w, target.h] : [w, h];
    GlState.begin(gl, target, 'off', frame.size);
    const p = this.bg;
    p.use();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, qA.tex);
    p.setInt('uLum', 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.eA.tex);
    p.setInt('uWide', 1);
    p.setFloat('uResolution', res);
    p.setFloat('uStepTime', frame.stepTimeSec);
    p.setFloat('uCell', halftoneCellPx(res[1]));
    p.setFloat('uBlack', NOIR_VEC3.black);
    p.setFloat('uCoal', NOIR_VEC3.coal);
    p.setFloat('uGraphite', NOIR_VEC3.graphite);
    p.setFloat('uSteel', NOIR_VEC3.steel);
    p.setFloat('uSilver', NOIR_VEC3.silver);
    this.quad.draw();
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  /** Effect off: the sharp mirrored camera image, no blur work. */
  private renderPlainRoom(frame: FrameState): void {
    const gl = this.ctx.gl;
    GlState.begin(gl, this.pickTarget(frame), 'off', frame.size);
    this.feed.use();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, frame.textures.video);
    this.feed.setInt('uVideo', 0);
    this.quad.draw();
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  resize(_w: number, _h: number): void {}

  dispose(): void {
    if (!this.ctx) return;
    const gl = this.ctx.gl;
    for (const t of [this.qA, this.qB, this.eA, this.eB]) if (t) disposeTarget(gl, t);
    this.qA = this.qB = this.eA = this.eB = null;
    this.lum.dispose();
    this.blur.dispose();
    this.bg.dispose();
    this.feed.dispose();
    this.quad.dispose();
  }
}
