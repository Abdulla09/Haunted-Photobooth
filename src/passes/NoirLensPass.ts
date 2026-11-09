import type { GlContext } from '../gl/GlContext.ts';
import { withIncludes } from '../gl/glslInclude.ts';
import { GlState } from '../gl/GlState.ts';
import { Program } from '../gl/Program.ts';
import { Quad } from '../gl/Quad.ts';
import type { Target } from '../gl/Targets.ts';
import { NOIR_VEC3 } from '../app/palette.ts';
import vert from '../shaders/fullscreen.vert.glsl?raw';
import halftoneSrc from '../shaders/halftone.glsl?raw';
import lensFrag from '../shaders/noir_lens.frag.glsl?raw';
import { LENS_ASPECT, LensSmoother } from './lensMath.ts';
import { halftoneCellPx } from './noirMath.ts';
import type { FrameState, RenderPass } from './Pass.ts';

/**
 * Spider-Noir round goggles tracked to the eyes, drawn premultiplied over
 * the mask (cups, bridge, straps and both lenses in one fullscreen draw).
 * Lens frames come from lensMath (raised, inset corner midpoint, radius
 * from the corner distance with a kept bridge gap, eye-line roll, yaw
 * foreshortening, squint, strap ends at the face-oval sides), smoothed per
 * rendered frame.
 */
export class NoirLensPass implements RenderPass {
  readonly name = 'noir-lens';
  private ctx!: GlContext;
  private program!: Program;
  private quad!: Quad;
  private readonly smoother = new LensSmoother();
  private lastMs: number | null = null;
  private lastW = 0;
  private lastH = 0;
  private readonly pickTarget: (frame: FrameState) => Target | null;

  constructor(pickTarget: (frame: FrameState) => Target | null = () => null) {
    this.pickTarget = pickTarget;
  }

  init(ctx: GlContext): void {
    this.ctx = ctx;
    this.program = new Program(ctx.gl, vert, withIncludes(lensFrag, halftoneSrc), 'noir_lens');
    this.quad = new Quad(ctx.gl);
  }

  enabled(frame: FrameState): boolean {
    return frame.mode !== 'normal' && frame.face.valid;
  }

  render(frame: FrameState): void {
    const gl = this.ctx.gl;
    const target = this.pickTarget(frame);
    const ow = target ? target.w : frame.size.w;
    const oh = target ? target.h : frame.size.h;

    // Snap after a size change; smooth by the time since the last rendered frame otherwise.
    if (ow !== this.lastW || oh !== this.lastH) {
      this.smoother.reset();
      this.lastW = ow;
      this.lastH = oh;
    }
    const dt = this.lastMs === null ? 0 : frame.nowMs - this.lastMs;
    this.lastMs = frame.nowMs;
    const { landmarks, matrix, blend } = frame.face;
    if (!this.smoother.update(landmarks, matrix, blend, ow, oh, dt) && !this.smoother.isValid) return;

    GlState.begin(gl, target, 'premultiplied', frame.size);
    const p = this.program;
    p.use();
    const [l0, l1] = this.smoother.frames;
    p.setFloat('uLensA[0]', [l0.cx, l0.cy, l0.ax, l0.ay]);
    p.setFloat('uLensB[0]', [l0.ux, l0.uy, l0.radius, l0.foreshorten]);
    p.setFloat('uLensH[0]', l0.heightScale);
    p.setFloat('uLensA[1]', [l1.cx, l1.cy, l1.ax, l1.ay]);
    p.setFloat('uLensB[1]', [l1.ux, l1.uy, l1.radius, l1.foreshorten]);
    p.setFloat('uLensH[1]', l1.heightScale);
    p.setFloat('uStrap[0]', [l0.sx, l0.sy]);
    p.setFloat('uStrap[1]', [l1.sx, l1.sy]);
    p.setFloat('uLensAspect', LENS_ASPECT);
    p.setFloat('uCell', halftoneCellPx(oh));
    p.setFloat('uBlack', NOIR_VEC3.black);
    p.setFloat('uGraphite', NOIR_VEC3.graphite);
    p.setFloat('uSteel', NOIR_VEC3.steel);
    p.setFloat('uPaper', NOIR_VEC3.paper);
    this.quad.draw();

    // Back to the baseline.
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ZERO);
  }

  resize(_w: number, _h: number): void {
    this.smoother.reset();
  }

  dispose(): void {
    if (!this.ctx) return;
    this.program.dispose();
    this.quad.dispose();
  }
}
