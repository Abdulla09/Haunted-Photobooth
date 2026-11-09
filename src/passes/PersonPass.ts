import type { GlContext } from '../gl/GlContext.ts';
import { GlState } from '../gl/GlState.ts';
import { Program } from '../gl/Program.ts';
import { Quad } from '../gl/Quad.ts';
import { createTarget, disposeTarget, resizeTarget } from '../gl/Targets.ts';
import type { Target } from '../gl/Targets.ts';
import vert from '../shaders/fullscreen.vert.glsl?raw';
import kuwaharaFrag from '../shaders/kuwahara_gradient.frag.glsl?raw';
import lumStatsFrag from '../shaders/lumstats.frag.glsl?raw';
import personFrag from '../shaders/person.frag.glsl?raw';
import { PALETTE_VEC3 } from '../app/palette.ts';
import { DEFAULT_LUM_RANGE, lumRangeFromSamples, smoothRange, type LumRange } from './lumStats.ts';
import type { FrameState, RenderPass } from './Pass.ts';

const KUWAHARA_RADIUS = 1;
/** Gamma applied to the stretched luminance (< 1 lifts shadows). */
const LUM_GAMMA = 0.75;
/** Normalized luminance is remapped into [TONE_FLOOR, 1] before banding. */
const TONE_FLOOR = 0.12;
/** Sobel magnitude (normalized luminance, output-px offsets): ink starts / is full. */
const INK_EDGE: readonly [number, number] = [0.4, 0.55];
/** Tone thresholds (on the floored tone) for ink | charcoal | charcoal-slate | slate. */
const CLOAK_BANDS: readonly [number, number, number] = [0.34, 0.62, 0.9];
/** Backlit rim line width in output px. */
const RIM_WIDTH_PX = 1.5;
/** Peak alpha of the soft outer halo. */
const HALO_ALPHA = 0.4;
/** Halo colour: halfway between mist and white. */
const HALO_COLOR: readonly [number, number, number] = [
  (PALETTE_VEC3.mist[0] + PALETTE_VEC3.light[0]) / 2,
  (PALETTE_VEC3.mist[1] + PALETTE_VEC3.light[1]) / 2,
  (PALETTE_VEC3.mist[2] + PALETTE_VEC3.light[2]) / 2,
];
/** Luminance statistics grid (one point sample per texel). */
const STATS_SIZE = 32;
/** Minimum interval between luminance readbacks (~5 Hz). */
const STATS_INTERVAL_MS = 200;
/** Per-readback smoothing factor toward the newest range. */
const STATS_SMOOTHING = 0.35;

/**
 * Dark cloak body: Kuwahara + brightness-normalized 4-band ink/charcoal/slate
 * map at half resolution, then masked with thin Sobel ink lines, a thin
 * backlit white rim (strongest on top) and a soft mist halo, premultiplied
 * over the target. Without a segmenter it draws the full-frame cloak tones
 * with ink lines and no rim.
 *
 * The person's luminance range comes from a 32x32 point-sampled
 * luminance+mask target read back asynchronously (pixel-pack buffer + fence,
 * at most ~5 Hz, 4 KB per read), so the render loop never stalls on it.
 */
export class PersonPass implements RenderPass {
  readonly name = 'person';
  private ctx!: GlContext;
  private kuwahara!: Program;
  private person!: Program;
  private lumStats!: Program;
  private quad!: Quad;
  private half: Target | null = null;
  private stats: Target | null = null;
  private pbo: WebGLBuffer | null = null;
  private linearSampler: WebGLSampler | null = null;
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
    this.kuwahara = new Program(gl, vert, kuwaharaFrag, 'kuwahara_gradient');
    this.person = new Program(gl, vert, personFrag, 'person');
    this.lumStats = new Program(gl, vert, lumStatsFrag, 'lumstats');
    this.quad = new Quad(gl);
    this.stats = createTarget(gl, STATS_SIZE, STATS_SIZE);
    this.pbo = gl.createBuffer();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, this.statsPixels.byteLength, gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.linearSampler = gl.createSampler();
    if (this.linearSampler) {
      gl.samplerParameteri(this.linearSampler, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.samplerParameteri(this.linearSampler, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.samplerParameteri(this.linearSampler, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.samplerParameteri(this.linearSampler, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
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
      // No mask: ease back to the defaults, no readback.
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

    const hw = Math.max(1, Math.floor(frame.size.w / 2));
    const hh = Math.max(1, Math.floor(frame.size.h / 2));
    if (!this.half) this.half = createTarget(gl, hw, hh);
    else if (this.half.w !== hw || this.half.h !== hh) this.half = resizeTarget(gl, this.half, hw, hh);
    const half = this.half;
    // Hard band edges: no linear blending when the half-res result is upsampled.
    gl.bindTexture(gl.TEXTURE_2D, half.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    // Stage 1: Kuwahara, brightness normalization, then 5-band map at half resolution.
    GlState.begin(gl, half, 'off');
    this.kuwahara.use();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, frame.textures.video);
    this.kuwahara.setInt('uVideo', 0);
    this.kuwahara.setFloat('uTexel', [1 / half.w, 1 / half.h]);
    this.kuwahara.setInt('uRadius', KUWAHARA_RADIUS);
    this.kuwahara.setFloat('uLumRange', [this.range.lo, this.range.hi]);
    this.kuwahara.setFloat('uGamma', LUM_GAMMA);
    this.kuwahara.setFloat('uFloor', TONE_FLOOR);
    this.kuwahara.setFloat('uInk', PALETTE_VEC3.ink);
    this.kuwahara.setFloat('uCharcoal', PALETTE_VEC3.charcoal);
    this.kuwahara.setFloat('uSlate', PALETTE_VEC3.slate);
    this.kuwahara.setFloat('uBands', CLOAK_BANDS);
    this.quad.draw();

    // Stage 2: mask, ink lines, rim light, premultiplied output.
    GlState.begin(gl, this.pickTarget(frame), 'premultiplied', frame.size);
    this.person.use();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, half.tex);
    this.person.setInt('uStyled', 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, frame.textures.mask);
    this.person.setInt('uMask', 1);
    // Same half-res texture, bilinear via a sampler object (bands stay NEAREST on unit 0).
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, half.tex);
    gl.bindSampler(2, this.linearSampler);
    this.person.setInt('uLum', 2);
    this.person.setFloat('uTexel', [1 / frame.size.w, 1 / frame.size.h]);
    this.person.setFloat('uInkEdge', INK_EDGE);
    this.person.setInt('uHasSegmenter', frame.hasSegmenter ? 1 : 0);
    this.person.setFloat('uInk', PALETTE_VEC3.ink);
    this.person.setFloat('uLight', PALETTE_VEC3.light);
    this.person.setFloat('uHalo', HALO_COLOR);
    this.person.setFloat('uRimWidth', RIM_WIDTH_PX);
    this.person.setFloat('uHaloAlpha', HALO_ALPHA);
    this.quad.draw();
    gl.bindSampler(2, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
  }

  resize(_w: number, _h: number): void {}

  dispose(): void {
    const gl = this.ctx.gl;
    if (this.half) disposeTarget(gl, this.half);
    this.half = null;
    if (this.stats) disposeTarget(gl, this.stats);
    this.stats = null;
    if (this.fence) gl.deleteSync(this.fence);
    this.fence = null;
    if (this.pbo) gl.deleteBuffer(this.pbo);
    this.pbo = null;
    if (this.linearSampler) gl.deleteSampler(this.linearSampler);
    this.linearSampler = null;
    this.kuwahara.dispose();
    this.person.dispose();
    this.lumStats.dispose();
    this.quad.dispose();
  }
}
