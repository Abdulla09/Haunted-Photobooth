import type { GlContext } from '../gl/GlContext.ts';
import { ensureTarget, separableBlur9 } from '../gl/blur.ts';
import { withIncludes } from '../gl/glslInclude.ts';
import { GlState } from '../gl/GlState.ts';
import { Program } from '../gl/Program.ts';
import { Quad } from '../gl/Quad.ts';
import { createTarget, disposeTarget, type Target } from '../gl/Targets.ts';
import { NOIR_VEC3 } from '../app/palette.ts';
import vert from '../shaders/fullscreen.vert.glsl?raw';
import lumFrag from '../shaders/bglum.frag.glsl?raw';
import blurFrag from '../shaders/blur9.frag.glsl?raw';
import halftoneSrc from '../shaders/halftone.glsl?raw';
import lumStatsFrag from '../shaders/lumstats.frag.glsl?raw';
import figureFrag from '../shaders/noir_figure.frag.glsl?raw';
import { DEFAULT_LUM_RANGE, lumRangeFromSamples, smoothRange, type LumRange } from './lumStats.ts';
import { createGloveUniforms, gloveUniforms } from './gloveMath.ts';
import { createHoodFrame, HOOD, hoodFrameFromFace } from './hoodMath.ts';
import { blur9Sigma, halftoneCellPx, headSphere } from './noirMath.ts';
import type { FrameState, RenderPass } from './Pass.ts';

/** Key light from the upper left, toward the viewer (x right, y up, z out of the screen). */
const LIGHT_DIR = normalize3([-0.55, 0.65, 0.5]);
/**
 * t = LIGHT_GAIN * dot(n, L) + detail + LIGHT_BIAS; t below TERMINATOR is solid black.
 *
 * |(-0.55, 0.65, 0.5)| = sqrt(0.975) = 0.9874, so L.z = 0.5064.
 * Flat camera-facing surface, n = (0, 0, 1), no detail:
 *   t = 0.62 * 0.5064 - 0.075 = 0.3140 - 0.075 = 0.239  (< 0.28: black)
 * Crossing the terminator needs dot(n, L) > (0.28 + 0.075) / 0.62 = 0.573
 * (angle to L below 55.0 deg vs 59.6 deg when flat: about 5 deg of tilt toward
 * the light), or detail > +0.041.
 * Normal pointing straight at the light: t = 0.62 - 0.075 = 0.545.
 */
const LIGHT_GAIN = 0.62;
const LIGHT_BIAS = -0.075;
/** Cel step: t below this is solid black. */
const TERMINATOR = 0.28;
/** High-pass gain on the brightness-normalized luminance. */
const DETAIL_GAIN = 1.5;
/** High-pass base blur (1/4 res), outermost tap in frame-height units. */
const DETAIL_BLUR_RADIUS = 0.02;
/** Mask blur for the pseudo-normal: two blur9 rounds at 1/4 res, outermost tap per round. */
const MASK_BLUR_RADIUS = 0.035;
const MASK_BLUR_ROUNDS = 2;
/**
 * Silhouette mask: one blur9 round at 1/4 res (outermost tap, frame-height
 * units), thresholded at 0.5 in the shader. Acts like a median filter: specks
 * and fringes narrower than ~the blur radius vanish and the outline is smooth.
 */
const EDGE_BLUR_RADIUS = 0.016;
/** |n.xy| reached at the silhouette (gradient of a blurred step peaks at 1 / (sigma * sqrt(2 pi))). */
const NORMAL_EDGE = 0.95;
/** Rim line width in output px: sides, top edges. */
const RIM_WIDTH_PX: readonly [number, number] = [1.5, 2.5];
/** Luminance statistics grid (one point sample per texel). */
const STATS_SIZE = 32;
/** Minimum interval between luminance readbacks (~5 Hz). */
const STATS_INTERVAL_MS = 200;
/** Per-readback smoothing factor toward the newest range. */
const STATS_SMOOTHING = 0.35;

function normalize3(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
}

/**
 * Spider-Noir figure in coat material, premultiplied over the background
 * inside the person mask (full frame without a segmenter, no rim). With a
 * tracked face, the head becomes the black fabric mask hood (hoodMath: face
 * oval polygon, projected shading ellipsoid, web frame): no camera detail
 * there, so no facial features show through.
 *
 * Quarter-res prep: mirrored luminance (sharp + blurred, for the detail
 * high-pass) and the person mask blurred twice (pseudo-normal). The person
 * luminance range comes from a 32x32 luminance+mask target read back
 * asynchronously (pixel-pack buffer + fence, at most ~5 Hz), so the render
 * loop never stalls on it.
 */
export class NoirFigurePass implements RenderPass {
  readonly name = 'noir-figure';
  private ctx!: GlContext;
  private lum!: Program;
  private blur!: Program;
  private figure!: Program;
  private lumStats!: Program;
  private quad!: Quad;
  private qLum: Target | null = null;
  private qBlur: Target | null = null;
  private qTmp: Target | null = null;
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
  private readonly glove = createGloveUniforms();
  private readonly hood = createHoodFrame();
  private readonly pickTarget: (frame: FrameState) => Target | null;

  constructor(pickTarget: (frame: FrameState) => Target | null = () => null) {
    this.pickTarget = pickTarget;
  }

  init(ctx: GlContext): void {
    this.ctx = ctx;
    const gl = ctx.gl;
    this.lum = new Program(gl, vert, lumFrag, 'bglum');
    this.blur = new Program(gl, vert, blurFrag, 'blur9');
    this.figure = new Program(gl, vert, withIncludes(figureFrag, halftoneSrc), 'noir_figure');
    this.lumStats = new Program(gl, vert, lumStatsFrag, 'lumstats');
    this.quad = new Quad(gl);
    this.stats = createTarget(gl, STATS_SIZE, STATS_SIZE);
    this.pbo = gl.createBuffer();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, this.statsPixels.byteLength, gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  }

  enabled(frame: FrameState): boolean {
    return frame.mode !== 'normal';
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
    this.qLum = ensureTarget(gl, this.qLum, w / 4, h / 4);
    this.qBlur = ensureTarget(gl, this.qBlur, w / 4, h / 4);
    this.qTmp = ensureTarget(gl, this.qTmp, w / 4, h / 4);
    const qLum = this.qLum;

    // 1. Mirrored luminance (1/4 res) and its blur for the detail high-pass.
    GlState.begin(gl, qLum, 'off');
    this.lum.use();
    gl.bindTexture(gl.TEXTURE_2D, frame.textures.video);
    this.lum.setInt('uVideo', 0);
    this.lum.setFloat('uTexel', [1 / qLum.w, 1 / qLum.h]);
    this.quad.draw();
    separableBlur9(gl, this.blur, this.quad, qLum.tex, this.qTmp, this.qBlur, DETAIL_BLUR_RADIUS);

    // 2. Blurred mask for the pseudo-normal (kept in the mask's own orientation).
    let maskBlur: WebGLTexture = frame.textures.mask;
    let maskEdge: WebGLTexture = frame.textures.mask;
    if (frame.hasSegmenter) {
      this.mA = ensureTarget(gl, this.mA, w / 4, h / 4);
      this.mB = ensureTarget(gl, this.mB, w / 4, h / 4);
      this.mE = ensureTarget(gl, this.mE, w / 4, h / 4);
      // Lightly blurred mask for the clean silhouette (mA is scratch here).
      separableBlur9(gl, this.blur, this.quad, frame.textures.mask, this.mA, this.mE, EDGE_BLUR_RADIUS);
      maskEdge = this.mE.tex;
      separableBlur9(gl, this.blur, this.quad, frame.textures.mask, this.mA, this.mB, MASK_BLUR_RADIUS);
      for (let i = 1; i < MASK_BLUR_ROUNDS; i++) {
        separableBlur9(gl, this.blur, this.quad, this.mB.tex, this.mA, this.mB, MASK_BLUR_RADIUS);
      }
      maskBlur = this.mB.tex;
    }

    // 3. Shade into the destination, premultiplied.
    const target = this.pickTarget(frame);
    const ow = target ? target.w : w;
    const oh = target ? target.h : h;
    const sphere = headSphere(frame.head, ow, oh);
    const normalScale = NORMAL_EDGE * blur9Sigma(MASK_BLUR_RADIUS, MASK_BLUR_ROUNDS) * Math.sqrt(2 * Math.PI);

    GlState.begin(gl, target, 'premultiplied', frame.size);
    const p = this.figure;
    p.use();
    const bind = (unit: number, tex: WebGLTexture, name: string): void => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      p.setInt(name, unit);
    };
    bind(0, qLum.tex, 'uQLum');
    bind(1, this.qBlur.tex, 'uQBlur');
    bind(2, maskEdge, 'uMask');
    bind(3, maskBlur, 'uMaskBlur');
    p.setFloat('uResolution', [ow, oh]);
    p.setFloat('uTexel', [1 / ow, 1 / oh]);
    p.setFloat('uQTexel', [1 / qLum.w, 1 / qLum.h]);
    p.setFloat('uLumRange', [this.range.lo, this.range.hi]);
    p.setFloat('uNormalScale', normalScale);
    p.setFloat('uDetailGain', DETAIL_GAIN);
    p.setFloat('uLightDir', LIGHT_DIR);
    p.setFloat('uLightGain', LIGHT_GAIN);
    p.setFloat('uLightBias', LIGHT_BIAS);
    p.setFloat('uTerminator', TERMINATOR);
    p.setFloat('uCell', halftoneCellPx(oh));
    p.setInt('uHasSegmenter', frame.hasSegmenter ? 1 : 0);
    p.setInt('uHeadValid', sphere ? 1 : 0);
    if (sphere) {
      p.setFloat('uHeadCenter', sphere.centerPx);
      p.setFloat('uHeadRadius', sphere.radiusPx);
      p.setFloat('uHeadRot', [sphere.cos, sphere.sin]);
      p.setFloat('uHeadYaw', sphere.yawRad);
    }
    p.setFloat('uRimWidth', RIM_WIDTH_PX);
    p.setFloat('uBlack', NOIR_VEC3.black);
    p.setFloat('uInk', NOIR_VEC3.ink);
    p.setFloat('uCoal', NOIR_VEC3.coal);
    p.setFloat('uGraphite', NOIR_VEC3.graphite);
    p.setFloat('uSilver', NOIR_VEC3.silver);
    p.setFloat('uPaper', NOIR_VEC3.paper);
    p.setFloat('uWhite', NOIR_VEC3.white);
    p.setFloat('uSteel', NOIR_VEC3.steel);
    // Mask hood from the tracked face (none = coat on the head too).
    const hf = this.hood;
    const hood = frame.face.valid && hoodFrameFromFace(frame.face.landmarks, frame.face.matrix, ow, oh, hf);
    p.setInt('uHoodValid', hood ? 1 : 0);
    if (hood) {
      gl.uniform2fv(p.loc('uHoodPoly'), hf.poly);
      p.setFloat('uHoodBox', [hf.box[0], hf.box[1], hf.box[2], hf.box[3]]);
      p.setFloat('uHoodShape', [hf.faceH, hf.up[0], hf.up[1]]);
      p.setFloat('uHoodParams', [HOOD.expand, HOOD.expandChin, HOOD.up, HOOD.feather]);
      p.setFloat('uHoodFill', [HOOD.fill, HOOD.fillDown]);
      // The black backfill only suits the crushed noir room; over the plain room it reads as a blob.
      p.setFloat('uBackfill', frame.backgroundEffect ? 1 : 0);
      p.setFloat('uHoodCenter', [hf.center[0], hf.center[1]]);
      p.setFloat('uHoodRadii', [hf.radii[0], hf.radii[1], hf.radii[2]]);
      gl.uniformMatrix3fv(p.loc('uHoodRot'), false, hf.rot);
      p.setFloat('uWeb', [hf.webOrigin[0], hf.webOrigin[1], hf.webAxis[0], hf.webAxis[1]]);
      p.setFloat('uWebScale', [hf.webUnit, hf.webXScale]);
    }
    // Glove regions from the fresh hand landmarks (none = coat everywhere).
    const g = this.glove;
    const hands = gloveUniforms(frame.hands, ow, oh, g);
    p.setInt('uHandCount', hands);
    if (hands > 0) {
      gl.uniform2fv(p.loc('uHandPts'), g.pts);
      gl.uniform2fv(p.loc('uHandCuff'), g.cuff);
      gl.uniform4fv(p.loc('uHandParams'), g.params);
      gl.uniform4fv(p.loc('uHandBox'), g.box);
      gl.uniform1fv(p.loc('uHandSize'), g.size);
    }
    this.quad.draw();
    for (let unit = 3; unit >= 0; unit--) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    gl.disable(gl.BLEND);
  }

  resize(_w: number, _h: number): void {}

  dispose(): void {
    if (!this.ctx) return;
    const gl = this.ctx.gl;
    for (const t of [this.qLum, this.qBlur, this.qTmp, this.mA, this.mB, this.mE, this.stats]) if (t) disposeTarget(gl, t);
    this.qLum = this.qBlur = this.qTmp = this.mA = this.mB = this.mE = this.stats = null;
    if (this.fence) gl.deleteSync(this.fence);
    this.fence = null;
    if (this.pbo) gl.deleteBuffer(this.pbo);
    this.pbo = null;
    this.lum.dispose();
    this.blur.dispose();
    this.figure.dispose();
    this.lumStats.dispose();
    this.quad.dispose();
  }
}
