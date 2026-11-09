import type { GlContext } from '../gl/GlContext.ts';
import { GlState } from '../gl/GlState.ts';
import { Program } from '../gl/Program.ts';
import { Quad } from '../gl/Quad.ts';
import type { Target } from '../gl/Targets.ts';
import { PALETTE_VEC3 } from '../app/palette.ts';
import vert from '../shaders/fullscreen.vert.glsl?raw';
import frag from '../shaders/skull.frag.glsl?raw';
import type { FrameState, RenderPass } from './Pass.ts';
import { skullFrame } from './skullMath.ts';

/**
 * Flat cartoon skull drawn over the face, premultiplied over the target.
 * The pose is passed every frame unstepped (the skull stays locked to the
 * head); only the socket sketch boil follows the stepped clock.
 */
export class SkullPass implements RenderPass {
  readonly name = 'skull';
  private ctx!: GlContext;
  private program!: Program;
  private quad!: Quad;
  private readonly pickTarget: (frame: FrameState) => Target | null;

  constructor(pickTarget: (frame: FrameState) => Target | null) {
    this.pickTarget = pickTarget;
  }

  init(ctx: GlContext): void {
    this.ctx = ctx;
    this.program = new Program(ctx.gl, vert, frag, 'skull');
    this.quad = new Quad(ctx.gl);
  }

  enabled(frame: FrameState): boolean {
    return frame.mode !== 'normal' && frame.head.valid;
  }

  render(frame: FrameState): void {
    const gl = this.ctx.gl;
    const target = this.pickTarget(frame);
    const w = target ? target.w : frame.size.w;
    const h = target ? target.h : frame.size.h;
    const sf = skullFrame(frame.head, w, h);
    if (!sf) return;
    GlState.begin(gl, target, 'premultiplied', frame.size);
    const p = this.program;
    p.use();
    p.setFloat('uCenterPx', sf.centerPx);
    p.setFloat('uSizePx', sf.sizePx);
    p.setFloat('uRot', [sf.cos, sf.sin]);
    p.setFloat('uYaw', frame.head.yaw);
    p.setFloat('uJaw', frame.head.jaw);
    p.setFloat('uStepTime', frame.stepTimeSec);
    p.setFloat('uInk', PALETTE_VEC3.ink);
    p.setFloat('uCharcoal', PALETTE_VEC3.charcoal);
    p.setFloat('uSlate', PALETTE_VEC3.slate);
    p.setFloat('uAsh', PALETTE_VEC3.ash);
    p.setFloat('uMist', PALETTE_VEC3.mist);
    p.setFloat('uBone', PALETTE_VEC3.bone);
    p.setFloat('uLight', PALETTE_VEC3.light);
    this.quad.draw();
    gl.disable(gl.BLEND);
  }

  resize(_w: number, _h: number): void {}

  dispose(): void {
    if (!this.ctx) return;
    this.program.dispose();
    this.quad.dispose();
  }
}
