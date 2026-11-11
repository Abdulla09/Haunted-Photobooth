import type { GlContext } from '../gl/GlContext.ts';
import { withIncludes } from '../gl/glslInclude.ts';
import { GlState } from '../gl/GlState.ts';
import { Program } from '../gl/Program.ts';
import { Quad } from '../gl/Quad.ts';
import { createTarget, disposeTarget, type Target } from '../gl/Targets.ts';
import { NOIR_VEC3 } from '../app/palette.ts';
import faceObj from '../assets/canonical_face_model.obj?raw';
import fullscreenVert from '../shaders/fullscreen.vert.glsl?raw';
import halftoneSrc from '../shaders/halftone.glsl?raw';
import maskVert from '../shaders/noir_mask.vert.glsl?raw';
import maskFrag from '../shaders/noir_mask.frag.glsl?raw';
import compositeFrag from '../shaders/noir_hat_composite.frag.glsl?raw';
import { MASK_VERTEX_COUNT, MaskGeometry, parseFaceObj } from './maskMesh.ts';
import { halftoneCellPx } from './noirMath.ts';
import type { FrameState, RenderPass } from './Pass.ts';

/** Key light from the upper left, toward the viewer (view space), same as the hat and the collar. */
const LIGHT_DIR = normalize3([-0.55, 0.65, 0.5]);
const MSAA_SAMPLES = 4;

function normalize3(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
}

/**
 * Spider-Noir fabric mask: MediaPipe's canonical face mesh (468 vertices)
 * placed on the tracked landmarks (maskMesh.MaskGeometry: lips and nose
 * wings smoothed away, mouth closed, rim expanded, smooth CPU normals),
 * toon-shaded with the web printed in face-local coordinates projected on a
 * cylinder around the face (MaskGeometry.webCoords, noir_mask.frag.glsl).
 *
 * Drawn after the figure (whose SDF hood is the black head behind it) and
 * the collar, before the goggles and the hat. Same scheme as NoirHatPass: a
 * pass-owned 4x MSAA colour + depth buffer cleared to transparent, depth
 * test (the GL index order is flipped for the mirrored landmarks, front
 * faces CCW, which orients the normals; no culling, see render), resolve,
 * premultiplied composite.
 */
export class NoirMaskPass implements RenderPass {
  readonly name = 'noir-mask';
  private ctx!: GlContext;
  private program!: Program;
  private composite!: Program;
  private quad!: Quad;
  private readonly geo = new MaskGeometry(parseFaceObj(faceObj));
  private vao: WebGLVertexArrayObject | null = null;
  private posBuf: WebGLBuffer | null = null;
  private nrmBuf: WebGLBuffer | null = null;
  private uvBuf: WebGLBuffer | null = null;
  private webBuf: WebGLBuffer | null = null;
  private idxBuf: WebGLBuffer | null = null;
  private msFbo: WebGLFramebuffer | null = null;
  private msColor: WebGLRenderbuffer | null = null;
  private msDepth: WebGLRenderbuffer | null = null;
  private resolve: Target | null = null;
  private fbW = 0;
  private fbH = 0;
  private readonly pickTarget: (frame: FrameState) => Target | null;

  constructor(pickTarget: (frame: FrameState) => Target | null = () => null) {
    this.pickTarget = pickTarget;
  }

  init(ctx: GlContext): void {
    this.ctx = ctx;
    const gl = ctx.gl;
    this.program = new Program(gl, maskVert, withIncludes(maskFrag, halftoneSrc), 'noir_mask');
    this.composite = new Program(gl, fullscreenVert, compositeFrag, 'noir_mask_composite');
    this.quad = new Quad(gl);

    const vao = gl.createVertexArray();
    const pos = gl.createBuffer();
    const nrm = gl.createBuffer();
    const uv = gl.createBuffer();
    const web = gl.createBuffer();
    const idx = gl.createBuffer();
    if (!vao || !pos || !nrm || !uv || !web || !idx) throw new Error('noir-mask: failed to create buffers');
    this.vao = vao;
    this.posBuf = pos;
    this.nrmBuf = nrm;
    this.uvBuf = uv;
    this.webBuf = web;
    this.idxBuf = idx;
    gl.bindVertexArray(vao);
    const attrib = (loc: number, buf: WebGLBuffer, data: Float32Array | number, size: number, usage: number): void => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      if (typeof data === 'number') gl.bufferData(gl.ARRAY_BUFFER, data, usage);
      else gl.bufferData(gl.ARRAY_BUFFER, data, usage);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    };
    attrib(0, pos, MASK_VERTEX_COUNT * 3 * 4, 3, gl.DYNAMIC_DRAW);
    attrib(1, nrm, MASK_VERTEX_COUNT * 3 * 4, 3, gl.DYNAMIC_DRAW);
    attrib(2, uv, this.geo.uvs, 2, gl.STATIC_DRAW);
    attrib(3, web, MASK_VERTEX_COUNT * 3 * 4, 3, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idx);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.geo.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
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
    if (!this.msColor || !this.msDepth || !this.msFbo) throw new Error('noir-mask: failed to allocate framebuffer');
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
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`noir-mask: framebuffer incomplete 0x${status.toString(16)}`);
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
    if (!this.vao) return;
    const target = this.pickTarget(frame);
    const w = target ? target.w : frame.size.w;
    const h = target ? target.h : frame.size.h;
    if (!this.geo.update(frame.face.landmarks, w, h)) return;

    this.ensureBuffers(w, h);
    const resolve = this.resolve!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.geo.positions);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.nrmBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.geo.normals);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.webBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.geo.webCoords);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    // 1. Mesh into the MSAA buffer (depth test, back faces culled).
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msFbo);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    // No culling: the index order is CCW-front for the mirrored landmarks (it orients the
    // normals), but the snapped lips can fold a few tiny triangles near the mouth corners;
    // culling them would punch holes. They are shaded with the smooth vertex normals, and
    // the depth test keeps the nearest surface.
    gl.disable(gl.CULL_FACE);

    const p = this.program;
    p.use();
    p.setFloat('uResolution', [w, h]);
    p.setFloat('uLightDir', LIGHT_DIR);
    p.setFloat('uCell', halftoneCellPx(h));
    p.setFloat('uBlack', NOIR_VEC3.black);
    p.setFloat('uInk', NOIR_VEC3.ink);
    p.setFloat('uCoal', NOIR_VEC3.coal);
    p.setFloat('uGraphite', NOIR_VEC3.graphite);
    p.setFloat('uSteel', NOIR_VEC3.steel);
    p.setFloat('uSilver', NOIR_VEC3.silver);
    gl.bindVertexArray(this.vao);
    gl.drawElements(gl.TRIANGLES, this.geo.indices.length, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    // 2. Resolve the MSAA colour.
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msFbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, resolve.fbo);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // 3. Composite premultiplied into the destination.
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
    if (this.vao) gl.deleteVertexArray(this.vao);
    for (const b of [this.posBuf, this.nrmBuf, this.uvBuf, this.webBuf, this.idxBuf]) if (b) gl.deleteBuffer(b);
    this.vao = this.posBuf = this.nrmBuf = this.uvBuf = this.webBuf = this.idxBuf = null;
    this.program.dispose();
    this.composite.dispose();
    this.quad.dispose();
  }
}
