import compositeFrag from '../shaders/mesh_composite.frag.glsl?raw';
import fullscreenVert from '../shaders/fullscreen.vert.glsl?raw';
import { GlState } from './GlState.ts';
import { Program } from './Program.ts';
import { Quad } from './Quad.ts';
import { createTarget, disposeTarget, type Target } from './Targets.ts';

const MSAA_SAMPLES = 4;

/**
 * Off-screen layer for the 3D head masks: a 4x MSAA colour + depth buffer
 * cleared to transparent, resolved and composited premultiplied over the
 * destination. begin() binds it with the depth test on (LEQUAL, no
 * culling); end() resolves, composites and returns to the GL baseline.
 */
export class MsaaMeshLayer {
  private readonly gl: WebGL2RenderingContext;
  private readonly label: string;
  private readonly composite: Program;
  private readonly quad: Quad;
  private msFbo: WebGLFramebuffer | null = null;
  private msColor: WebGLRenderbuffer | null = null;
  private msDepth: WebGLRenderbuffer | null = null;
  private resolve: Target | null = null;
  private fbW = 0;
  private fbH = 0;

  constructor(gl: WebGL2RenderingContext, label: string) {
    this.gl = gl;
    this.label = label;
    this.composite = new Program(gl, fullscreenVert, compositeFrag, 'mesh_composite');
    this.quad = new Quad(gl);
  }

  private ensure(w: number, h: number): void {
    if (this.msFbo && w === this.fbW && h === this.fbH) return;
    this.free();
    const gl = this.gl;
    const samples = Math.min(MSAA_SAMPLES, gl.getParameter(gl.MAX_SAMPLES) as number);
    this.msColor = gl.createRenderbuffer();
    this.msDepth = gl.createRenderbuffer();
    this.msFbo = gl.createFramebuffer();
    if (!this.msColor || !this.msDepth || !this.msFbo) throw new Error(`${this.label}: failed to allocate framebuffer`);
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
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`${this.label}: framebuffer incomplete 0x${status.toString(16)}`);
    this.resolve = createTarget(gl, w, h);
    this.fbW = w;
    this.fbH = h;
  }

  private free(): void {
    const gl = this.gl;
    if (this.msFbo) gl.deleteFramebuffer(this.msFbo);
    if (this.msColor) gl.deleteRenderbuffer(this.msColor);
    if (this.msDepth) gl.deleteRenderbuffer(this.msDepth);
    if (this.resolve) disposeTarget(gl, this.resolve);
    this.msFbo = this.msColor = this.msDepth = null;
    this.resolve = null;
    this.fbW = this.fbH = 0;
  }

  /** Binds the (re)allocated w x h MSAA buffer, clears colour + depth, depth test on (LEQUAL), no blending / culling. */
  begin(w: number, h: number): void {
    this.ensure(w, h);
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msFbo);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.CULL_FACE);
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
  }

  /** Resolves the MSAA colour and composites it premultiplied into `target` (null = default framebuffer of `size`); back to the baseline. */
  end(target: Target | null, size: { w: number; h: number }): void {
    const gl = this.gl;
    const resolve = this.resolve!;
    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msFbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, resolve.fbo);
    gl.blitFramebuffer(0, 0, this.fbW, this.fbH, 0, 0, this.fbW, this.fbH, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    GlState.begin(gl, target, 'premultiplied', size);
    const c = this.composite;
    c.use();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, resolve.tex);
    c.setInt('uLayer', 0);
    this.quad.draw();

    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ZERO);
  }

  dispose(): void {
    this.free();
    this.composite.dispose();
    this.quad.dispose();
  }
}
