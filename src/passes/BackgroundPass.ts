import type { GlContext } from '../gl/GlContext.ts';
import { GlState } from '../gl/GlState.ts';
import { Program } from '../gl/Program.ts';
import { Quad } from '../gl/Quad.ts';
import { createTarget, disposeTarget, type Target } from '../gl/Targets.ts';
import { PALETTE_VEC3 } from '../app/palette.ts';
import vert from '../shaders/fullscreen.vert.glsl?raw';
import lumFrag from '../shaders/bglum.frag.glsl?raw';
import blurFrag from '../shaders/blur9.frag.glsl?raw';
import hazeFrag from '../shaders/haze.frag.glsl?raw';
import type { FrameState, RenderPass } from './Pass.ts';

/** Blur targets are 1/DIVISOR of the frame size in each axis. */
const DIVISOR = 4;
/** Blur radius (outermost tap) as a fraction of frame height. */
const BLUR_RADIUS = 0.012;
/** Taps per side in blur9.frag.glsl. */
const BLUR_TAPS_PER_SIDE = 4;

/**
 * Monster_Mode background: a high-key misty cartoon version of the room.
 * Every frame the mirrored video luminance is downsampled to 1/4 resolution
 * and blurred with a separable 9-tap Gaussian (depth-of-field softening);
 * haze.frag.glsl then posterizes it into flat greys and adds haze, sun bloom,
 * light rays, a sparkle, dust motes, vignette and grain. Output is opaque.
 */
export class BackgroundPass implements RenderPass {
  readonly name = 'background';
  private ctx!: GlContext;
  private lum!: Program;
  private blur!: Program;
  private haze!: Program;
  private quad!: Quad;
  private lumA: Target | null = null;
  private lumB: Target | null = null;
  private w = 0;
  private h = 0;
  private readonly pickTarget: (frame: FrameState) => Target | null;

  constructor(pickTarget: (frame: FrameState) => Target | null = () => null) {
    this.pickTarget = pickTarget;
  }

  init(ctx: GlContext): void {
    this.ctx = ctx;
    this.lum = new Program(ctx.gl, vert, lumFrag, 'bglum');
    this.blur = new Program(ctx.gl, vert, blurFrag, 'blur9');
    this.haze = new Program(ctx.gl, vert, hazeFrag, 'haze');
    this.quad = new Quad(ctx.gl);
  }

  enabled(frame: FrameState): boolean {
    return frame.mode !== 'normal';
  }

  render(frame: FrameState): void {
    this.allocate(frame.size.w, frame.size.h);
    const a = this.lumA!;
    const b = this.lumB!;
    const gl = this.ctx.gl;
    const target = this.pickTarget(frame);
    const res: [number, number] = target ? [target.w, target.h] : [frame.size.w, frame.size.h];

    // 1. Mirrored video luminance -> lumA (1/4 res).
    GlState.begin(gl, a, 'off');
    this.lum.use();
    gl.bindTexture(gl.TEXTURE_2D, frame.textures.video);
    this.lum.setInt('uVideo', 0);
    this.lum.setFloat('uTexel', [1 / a.w, 1 / a.h]);
    this.quad.draw();

    // 2. Separable blur: lumA -> lumB (horizontal) -> lumA (vertical).
    const stepV = BLUR_RADIUS / BLUR_TAPS_PER_SIDE; // UV units of height
    const stepH = stepV * (a.h / a.w);
    this.blur.use();
    this.blur.setInt('uSrc', 0);
    GlState.begin(gl, b, 'off');
    gl.bindTexture(gl.TEXTURE_2D, a.tex);
    this.blur.setFloat('uStep', [stepH, 0]);
    this.quad.draw();
    GlState.begin(gl, a, 'off');
    gl.bindTexture(gl.TEXTURE_2D, b.tex);
    this.blur.setFloat('uStep', [0, stepV]);
    this.quad.draw();

    // 3. Misty composite into the destination.
    GlState.begin(gl, target, 'off', frame.size);
    const p = this.haze;
    p.use();
    gl.bindTexture(gl.TEXTURE_2D, a.tex);
    p.setInt('uLum', 0);
    p.setFloat('uResolution', res);
    p.setFloat('uStepTime', frame.stepTimeSec);
    p.setFloat('uSeed', frame.step % 4096);
    p.setFloat('uCharcoal', PALETTE_VEC3.charcoal);
    p.setFloat('uSlate', PALETTE_VEC3.slate);
    p.setFloat('uAsh', PALETTE_VEC3.ash);
    p.setFloat('uMist', PALETTE_VEC3.mist);
    p.setFloat('uBone', PALETTE_VEC3.bone);
    p.setFloat('uLight', PALETTE_VEC3.light);
    this.quad.draw();

    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.disable(gl.BLEND);
  }

  resize(w: number, h: number): void {
    if (!this.ctx) return;
    this.allocate(w, h);
  }

  /** (Re)creates the blur targets when the 1/4-res size changes. */
  private allocate(w: number, h: number): void {
    const tw = Math.max(1, Math.round(w / DIVISOR));
    const th = Math.max(1, Math.round(h / DIVISOR));
    if (this.lumA && this.lumB && tw === this.w && th === this.h) return;
    this.releaseTargets();
    const gl = this.ctx.gl;
    this.lumA = createTarget(gl, tw, th);
    this.lumB = createTarget(gl, tw, th);
    this.w = tw;
    this.h = th;
  }

  private releaseTargets(): void {
    const gl = this.ctx.gl;
    if (this.lumA) disposeTarget(gl, this.lumA);
    if (this.lumB) disposeTarget(gl, this.lumB);
    this.lumA = null;
    this.lumB = null;
  }

  dispose(): void {
    if (!this.ctx) return;
    this.releaseTargets();
    this.lum.dispose();
    this.blur.dispose();
    this.haze.dispose();
    this.quad.dispose();
  }
}
