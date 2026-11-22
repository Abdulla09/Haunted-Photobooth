import type { GlContext } from '../gl/GlContext.ts';
import { ensureTarget, separableBlur9 } from '../gl/blur.ts';
import { withIncludes } from '../gl/glslInclude.ts';
import { GlState } from '../gl/GlState.ts';
import { Program } from '../gl/Program.ts';
import { Quad } from '../gl/Quad.ts';
import { createTarget, disposeTarget, type Target } from '../gl/Targets.ts';
import { PALETTE_VEC3 } from '../app/palette.ts';
import vert from '../shaders/fullscreen.vert.glsl?raw';
import blurFrag from '../shaders/blur9.frag.glsl?raw';
import halftoneSrc from '../shaders/halftone.glsl?raw';
import lumStatsFrag from '../shaders/lumstats.frag.glsl?raw';
import figureFrag from '../shaders/comic_figure.frag.glsl?raw';
import skinClothSrc from '../shaders/skin_cloth.glsl?raw';
import neckBaseSrc from '../shaders/neck_base.glsl?raw';
import { blur9Sigma, halftoneCellPx } from './comicMath.ts';
import { clothSamplePoints, NO_CLOTH_POINTS } from './clothTone.ts';
import { headZone } from './headZone.ts';
import { DEFAULT_LUM_RANGE, lumRangeFromSamples, smoothRange, type LumRange } from './lumStats.ts';
import { neckStyleFor } from './neckBase.ts';
import type { FrameState, RenderPass } from './Pass.ts';
import { LIGHT_DIR } from './SkullPass.ts';
import { figureStyleFor } from './stalkerMath.ts';

/** Mask blur for the pseudo-normal: two blur9 rounds at 1/4 res, outermost tap per round. */
const MASK_BLUR_RADIUS = 0.035;
const MASK_BLUR_ROUNDS = 2;
/**
 * Silhouette mask: one blur9 round at 1/4 res (outermost tap, frame-height
 * units), thresholded at 0.5 in the shader: specks and fringes narrower than
 * ~the blur radius vanish and the outline is smooth.
 */
const EDGE_BLUR_RADIUS = 0.016;
/** |n.xy| reached at the silhouette (gradient of a blurred step peaks at 1 / (sigma * sqrt(2 pi))). */
const NORMAL_EDGE = 0.95;
/** Luminance statistics grid (one point sample per texel). */
const STATS_SIZE = 32;
/** Minimum interval between luminance readbacks (~5 Hz). */
const STATS_INTERVAL_MS = 200;
/** Per-readback smoothing factor toward the newest range. */
const STATS_SMOOTHING = 0.35;

/**
 * Comic-styled person (comic_figure.frag.glsl), premultiplied over the room
 * inside the person mask (full frame without a segmenter). The head itself
 * is covered by the selected mask pass. Under the stalker mask the body is a
 * flat black silhouette with a thin dark-red rim instead (stalkerMath.ts
 * figureStyleFor; with a segmenter only).
 *
 * The person luminance range comes from a 32x32 luminance+mask target read
 * back asynchronously (pixel-pack buffer + fence, at most ~5 Hz), so the
 * render loop never stalls on it.
 */
export class ComicFigurePass implements RenderPass {
  readonly name = 'comic-figure';
  private ctx!: GlContext;
  private blur!: Program;
  private figure!: Program;
  private lumStats!: Program;
  private quad!: Quad;
  private mA: Target | null = null;
  private mB: Target | null = null;
  private mE: Target | null = null;
  private stats: Target | null = null;
  private pbo: WebGLBuffer | null = null;
  private fence: WebGLSync | null = null;
  private lastStatsMs = -Infinity;
  private readonly statsPixels = new Uint8Array(STATS_SIZE * STATS_SIZE * 4);
  private readonly statsScratch = new Float32Array(STATS_SIZE * STATS_SIZE);
  private range: LumRange = { ...DEFAULT_LUM_RANGE };
  private hasRange = false;
  private readonly pickTarget: (frame: FrameState) => Target | null;

  constructor(pickTarget: (frame: FrameState) => Target | null = () => null) {
    this.pickTarget = pickTarget;
  }

  init(ctx: GlContext): void {
    this.ctx = ctx;
    const gl = ctx.gl;
    this.blur = new Program(gl, vert, blurFrag, 'blur9');
    this.figure = new Program(gl, vert, withIncludes(figureFrag, halftoneSrc, skinClothSrc, neckBaseSrc), 'comic_figure');
    this.lumStats = new Program(gl, vert, lumStatsFrag, 'lumstats');
    this.quad = new Quad(gl);
    this.stats = createTarget(gl, STATS_SIZE, STATS_SIZE);
    this.pbo = gl.createBuffer();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, this.statsPixels.byteLength, gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  }

  enabled(_frame: FrameState): boolean {
    return true;
  }

  /** Collects a finished readback (non-blocking) and issues a new one at most every STATS_INTERVAL_MS. */
  private updateLumRange(frame: FrameState): void {
    const gl = this.ctx.gl;
    if (this.fence && gl.getSyncParameter(this.fence, gl.SYNC_STATUS) === gl.SIGNALED) {
      gl.deleteSync(this.fence);
      this.fence = null;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.statsPixels);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      // Readback may finish after the segmenter dropped out; ignore it then.
      const next = frame.hasSegmenter ? lumRangeFromSamples(this.statsPixels, this.statsScratch) : null;
      this.applyRange(next ?? DEFAULT_LUM_RANGE, next !== null);
    }

    if (!frame.hasSegmenter) {
      this.applyRange(DEFAULT_LUM_RANGE, false);
      return;
    }
    if (this.fence || !this.stats || !this.pbo) return;
    if (frame.nowMs - this.lastStatsMs < STATS_INTERVAL_MS) return;
    this.lastStatsMs = frame.nowMs;

    GlState.begin(gl, this.stats, 'off');
    this.lumStats.use();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, frame.textures.video);
    this.lumStats.setInt('uVideo', 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, frame.textures.mask);
    this.lumStats.setInt('uMask', 1);
    this.quad.draw();
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);

    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
    gl.readPixels(0, 0, STATS_SIZE, STATS_SIZE, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  }

  private applyRange(target: LumRange, measured: boolean): void {
    // The very first measurement snaps; everything after is smoothed to avoid flicker.
    this.range = measured && !this.hasRange ? { ...target } : smoothRange(this.range, target, STATS_SMOOTHING);
    if (measured) this.hasRange = true;
  }

  render(frame: FrameState): void {
    const gl = this.ctx.gl;
    this.updateLumRange(frame);
    const { w, h } = frame.size;

    // 1. Blurred masks: a light one for the clean silhouette, a wide one for the pseudo-normal.
    let maskBlur: WebGLTexture = frame.textures.mask;
    let maskEdge: WebGLTexture = frame.textures.mask;
    let qTexel: [number, number] = [4 / w, 4 / h];
    if (frame.hasSegmenter) {
      this.mA = ensureTarget(gl, this.mA, w / 4, h / 4);
      this.mB = ensureTarget(gl, this.mB, w / 4, h / 4);
      this.mE = ensureTarget(gl, this.mE, w / 4, h / 4);
      separableBlur9(gl, this.blur, this.quad, frame.textures.mask, this.mA, this.mE, EDGE_BLUR_RADIUS);
      maskEdge = this.mE.tex;
      separableBlur9(gl, this.blur, this.quad, frame.textures.mask, this.mA, this.mB, MASK_BLUR_RADIUS);
      for (let i = 1; i < MASK_BLUR_ROUNDS; i++) {
        separableBlur9(gl, this.blur, this.quad, this.mB.tex, this.mA, this.mB, MASK_BLUR_RADIUS);
      }
      maskBlur = this.mB.tex;
      qTexel = [1 / this.mB.w, 1 / this.mB.h];
    }

    // 2. Shade into the destination, premultiplied.
    const target = this.pickTarget(frame);
    const ow = target ? target.w : w;
    const oh = target ? target.h : h;
    const normalScale = NORMAL_EDGE * blur9Sigma(MASK_BLUR_RADIUS, MASK_BLUR_ROUNDS) * Math.sqrt(2 * Math.PI);

    GlState.begin(gl, target, 'premultiplied', frame.size);
    const p = this.figure;
    p.use();
    const bind = (unit: number, tex: WebGLTexture, name: string): void => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      p.setInt(name, unit);
    };
    bind(0, frame.textures.video, 'uVideo');
    bind(1, maskEdge, 'uMask');
    bind(2, maskBlur, 'uMaskBlur');
    p.setFloat('uResolution', [ow, oh]);
    p.setFloat('uTexel', [1 / ow, 1 / oh]);
    p.setFloat('uQTexel', qTexel);
    p.setFloat('uLumRange', [this.range.lo, this.range.hi]);
    p.setFloat('uNormalScale', normalScale);
    p.setFloat('uLightDir', LIGHT_DIR);
    p.setFloat('uCell', halftoneCellPx(oh));
    p.setInt('uHasSegmenter', frame.hasSegmenter ? 1 : 0);
    p.setFloat('uInk', PALETTE_VEC3.ink);
    p.setFloat('uNavy', PALETTE_VEC3.navy);
    p.setFloat('uPaper', PALETTE_VEC3.paper);
    // Body style for the mask (the stalker's flat black silhouette, the comic body otherwise).
    const style = figureStyleFor(frame.mask);
    p.setInt('uSilhouette', style.silhouette);
    p.setFloat('uSilFill', style.fill);
    p.setFloat('uSilRim', style.rim);
    // Head zone (hair, ears, back of the head, neck) -> background; the skull covers the head.
    const zone = frame.face.valid && frame.hasSegmenter ? headZone(frame.face.matrix) : null;
    const head = zone?.head ?? null, neck = zone?.neck ?? null;
    p.setInt('uHeadOn', head ? 1 : 0);
    if (head) {
      p.setFloat('uHeadCenter', head.center);
      p.setFloat('uHeadE', head.e);
      p.setFloat('uChinA', head.chinA);
      p.setFloat('uChinB', head.chinB);
    }
    p.setInt('uNeckOn', neck ? 1 : 0);
    const neckStyle = neckStyleFor(frame.mask);
    p.setInt('uNeckHard', neckStyle.hard);
    p.setFloat('uBaseShadow', neckStyle.shadow);
    if (neck) {
      p.setFloat('uNeckA', neck.a);
      p.setFloat('uNeckB', neck.b);
      p.setFloat('uNeckR', [neck.ra, neck.rb]);
      p.setFloat('uNeckFeather', neck.feather);
      p.setFloat('uNeckCm', neck.cm);
    }
    // Clothing references below the neck (none without a neck: everything under the chin then counts as not-clothing).
    const clothPts = neck ? clothSamplePoints(neck, ow / oh) : NO_CLOTH_POINTS;
    const lCloth = p.loc('uClothPt[0]');
    if (lCloth) gl.uniform2fv(lCloth, clothPts);
    this.quad.draw();
    for (let unit = 2; unit >= 0; unit--) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    gl.disable(gl.BLEND);
  }

  resize(_w: number, _h: number): void {}

  dispose(): void {
    if (!this.ctx) return;
    const gl = this.ctx.gl;
    for (const t of [this.mA, this.mB, this.mE, this.stats]) if (t) disposeTarget(gl, t);
    this.mA = this.mB = this.mE = this.stats = null;
    if (this.fence) gl.deleteSync(this.fence);
    this.fence = null;
    if (this.pbo) gl.deleteBuffer(this.pbo);
    this.pbo = null;
    this.blur.dispose();
    this.figure.dispose();
    this.lumStats.dispose();
    this.quad.dispose();
  }
}
