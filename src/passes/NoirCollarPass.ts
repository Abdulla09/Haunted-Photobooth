import type { GlContext } from '../gl/GlContext.ts';
import { withIncludes } from '../gl/glslInclude.ts';
import { GlState } from '../gl/GlState.ts';
import { Program } from '../gl/Program.ts';
import { Quad } from '../gl/Quad.ts';
import { createTarget, disposeTarget, type Target } from '../gl/Targets.ts';
import { NOIR_VEC3 } from '../app/palette.ts';
import fullscreenVert from '../shaders/fullscreen.vert.glsl?raw';
import halftoneSrc from '../shaders/halftone.glsl?raw';
import meshVert from '../shaders/noir_hat.vert.glsl?raw';
import collarFrag from '../shaders/noir_collar.frag.glsl?raw';
import compositeFrag from '../shaders/noir_hat_composite.frag.glsl?raw';
import { buildCollar, buildNeckProxy, collarTarget, CollarSmoother, createCollarPose } from './collarMesh.ts';
import { buildHeadProxy, FACE_FAR, FACE_FOVY_RAD, FACE_NEAR, perspectiveMat4 } from './fedoraMesh.ts';
import { halftoneCellPx } from './noirMath.ts';
import { uploadMesh, type GpuMesh } from './NoirHatPass.ts';
import type { FrameState, RenderPass } from './Pass.ts';

/** Key light from the upper left, toward the viewer (view space), same as the hat. */
const LIGHT_DIR = normalize3([-0.55, 0.65, 0.5]);
/** dot(n, L) below this is solid black. */
const TERMINATOR = 0.15;
const MSAA_SAMPLES = 4;

function normalize3(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
}

/**
 * Spider-Noir popped trench-coat collar: a 3D mesh (collarMesh.ts) anchored
 * to the shoulders when the body pose is valid, else at a fixed offset below
 * the head in face space (collarTarget), smoothed over ~80 ms. Drawn after
 * the figure and before the lenses and the hat.
 *
 * Same scheme as NoirHatPass: a pass-owned 4x MSAA colour + depth buffer
 * cleared to transparent; depth-only head proxy (face space) and neck proxy
 * (collar space) first, so the face and the neck stay in front of the back
 * of the collar; then the collar with back-face culling; resolve and
 * composite premultiplied (hat composite shader, shadow off).
 */
export class NoirCollarPass implements RenderPass {
  readonly name = 'noir-collar';
  private ctx!: GlContext;
  private program!: Program;
  private composite!: Program;
  private quad!: Quad;
  private collar: GpuMesh | null = null;
  private head: GpuMesh | null = null;
  private neck: GpuMesh | null = null;
  private msFbo: WebGLFramebuffer | null = null;
  private msColor: WebGLRenderbuffer | null = null;
  private msDepth: WebGLRenderbuffer | null = null;
  private resolve: Target | null = null;
  private fbW = 0;
  private fbH = 0;
  private readonly target = createCollarPose();
  private readonly smoother = new CollarSmoother();
  private readonly model = new Float32Array(16);
  private readonly proj = new Float32Array(16);
  private readonly pickTarget: (frame: FrameState) => Target | null;

  constructor(pickTarget: (frame: FrameState) => Target | null = () => null) {
    this.pickTarget = pickTarget;
  }

  init(ctx: GlContext): void {
    this.ctx = ctx;
    const gl = ctx.gl;
    this.program = new Program(gl, meshVert, withIncludes(collarFrag, halftoneSrc), 'noir_collar');
    this.composite = new Program(gl, fullscreenVert, compositeFrag, 'noir_collar_composite');
    this.quad = new Quad(gl);
    this.collar = uploadMesh(gl, buildCollar());
    this.head = uploadMesh(gl, buildHeadProxy());
    this.neck = uploadMesh(gl, buildNeckProxy());
  }

  enabled(frame: FrameState): boolean {
    return frame.mode !== 'normal' && frame.face.valid;
  }

  private ensureBuffers(w: number, h: number): void {
    if (this.msFbo && w === this.fbW && h === this.fbH) return;
    this.freeBuffers();
    const gl = this.ctx.gl;
    const samples = Math.min(MSAA_SAMPLES, gl.getParameter(gl.MAX_SAMPLES) as number);
    this.msColor = gl.createRenderbuffer();
    this.msDepth = gl.createRenderbuffer();
    this.msFbo = gl.createFramebuffer();
    if (!this.msColor || !this.msDepth || !this.msFbo) throw new Error('noir-collar: failed to allocate framebuffer');
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.msColor);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, w, h);
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.msDepth);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, w, h);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msFbo);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.msColor);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.msDepth);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`noir-collar: framebuffer incomplete 0x${status.toString(16)}`);
    this.resolve = createTarget(gl, w, h);
    this.fbW = w;
    this.fbH = h;
  }

  private freeBuffers(): void {
    const gl = this.ctx.gl;
    if (this.msFbo) gl.deleteFramebuffer(this.msFbo);
    if (this.msColor) gl.deleteRenderbuffer(this.msColor);
    if (this.msDepth) gl.deleteRenderbuffer(this.msDepth);
    if (this.resolve) disposeTarget(gl, this.resolve);
    this.msFbo = this.msColor = this.msDepth = null;
    this.resolve = null;
    this.fbW = this.fbH = 0;
  }

  render(frame: FrameState): void {
    const gl = this.ctx.gl;
    const { collar, head, neck } = this;
    if (!collar || !head || !neck) return;
    const face = frame.face.matrix;

    const target = this.pickTarget(frame);
    const w = target ? target.w : frame.size.w;
    const h = target ? target.h : frame.size.h;
    if (!collarTarget(face, frame.body, w / h, Math.tan(FACE_FOVY_RAD / 2), this.target)) return;
    this.smoother.update(this.target, frame.nowMs);
    this.smoother.matrix(this.model);
    for (let i = 0; i < 16; i++) if (!Number.isFinite(this.model[i])) return;

    this.ensureBuffers(w, h);
    const resolve = this.resolve!;
    perspectiveMat4(FACE_FOVY_RAD, w / h, FACE_NEAR, FACE_FAR, this.proj);

    // 1. Head + neck proxies (depth only), then the collar, into the MSAA buffer.
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msFbo);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);

    const p = this.program;
    p.use();
    gl.uniformMatrix4fv(p.loc('uProj'), false, this.proj);
    p.setFloat('uLightDir', LIGHT_DIR);
    p.setFloat('uTerminator', TERMINATOR);
    p.setFloat('uCell', halftoneCellPx(h));
    p.setFloat('uBlack', NOIR_VEC3.black);
    p.setFloat('uCoal', NOIR_VEC3.coal);
    p.setFloat('uGraphite', NOIR_VEC3.graphite);
    p.setFloat('uSilver', NOIR_VEC3.silver);
    p.setFloat('uPaper', NOIR_VEC3.paper);

    gl.colorMask(false, false, false, false);
    gl.uniformMatrix4fv(p.loc('uModel'), false, face);
    gl.bindVertexArray(head.vao);
    gl.drawElements(gl.TRIANGLES, head.count, gl.UNSIGNED_SHORT, 0);
    gl.uniformMatrix4fv(p.loc('uModel'), false, this.model);
    gl.bindVertexArray(neck.vao);
    gl.drawElements(gl.TRIANGLES, neck.count, gl.UNSIGNED_SHORT, 0);
    gl.colorMask(true, true, true, true);

    gl.bindVertexArray(collar.vao);
    gl.drawElements(gl.TRIANGLES, collar.count, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    // 2. Resolve the MSAA colour.
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msFbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, resolve.fbo);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // 3. Composite premultiplied into the destination (no brim shadow).
    GlState.begin(gl, target, 'premultiplied', frame.size);
    const c = this.composite;
    c.use();
    gl.bindTexture(gl.TEXTURE_2D, resolve.tex);
    c.setInt('uHat', 0);
    c.setFloat('uResolution', [w, h]);
    c.setInt('uShadowOn', 0);
    this.quad.draw();

    // Back to the baseline.
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ZERO);
  }

  resize(_w: number, _h: number): void {}

  dispose(): void {
    if (!this.ctx) return;
    const gl = this.ctx.gl;
    this.freeBuffers();
    for (const m of [this.collar, this.head, this.neck]) {
      if (!m) continue;
      gl.deleteVertexArray(m.vao);
      for (const b of m.buffers) gl.deleteBuffer(b);
    }
    this.collar = this.head = this.neck = null;
    this.program.dispose();
    this.composite.dispose();
    this.quad.dispose();
  }
}
