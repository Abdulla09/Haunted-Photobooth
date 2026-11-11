import type { GlContext } from '../gl/GlContext.ts';
import { withIncludes } from '../gl/glslInclude.ts';
import { GlState } from '../gl/GlState.ts';
import { Program } from '../gl/Program.ts';
import { Quad } from '../gl/Quad.ts';
import { createTarget, disposeTarget, type Target } from '../gl/Targets.ts';
import { NOIR_VEC3 } from '../app/palette.ts';
import fullscreenVert from '../shaders/fullscreen.vert.glsl?raw';
import halftoneSrc from '../shaders/halftone.glsl?raw';
import maskVert from '../shaders/noir_mask.vert.glsl?raw';
import maskFrag from '../shaders/noir_mask.frag.glsl?raw';
import compositeFrag from '../shaders/noir_hat_composite.frag.glsl?raw';
import { FACE_FAR, FACE_FOVY_RAD, FACE_NEAR, mulMat4, perspectiveMat4 } from './fedoraMesh.ts';
import { loadMaskAsset, type MaskAsset } from './maskAsset.ts';
import { maskFitMatrix } from './maskFit.ts';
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
 * Spider-Noir fabric mask: the sculpted head model (public/models/noir_mask.*,
 * "Spider-Man" by Kuzzy, CC-BY-4.0), rigid, fitted once onto MediaPipe's
 * canonical face (maskFit.ts) and placed like the hat: model = face matrix *
 * fit, view = identity, the face projection with the output aspect.
 * Toon-shaded with the baked web lines (noir_mask.frag.glsl).
 *
 * The asset loads asynchronously; until it is ready the pass draws nothing
 * (the figure's SDF hood stays the black head). Drawn after the figure and
 * the collar, before the goggles and the hat. Pass-owned 4x MSAA colour +
 * depth buffer cleared to transparent, depth test, back faces culled (the
 * glTF is CCW-front, the fit and the mirrored face matrix are proper
 * rotations, so the winding is kept), resolve, premultiplied composite.
 */
export class NoirMaskPass implements RenderPass {
  readonly name = 'noir-mask';
  private ctx!: GlContext;
  private program!: Program;
  private composite!: Program;
  private quad!: Quad;
  private vao: WebGLVertexArrayObject | null = null;
  private buffers: WebGLBuffer[] = [];
  private webTex: WebGLTexture | null = null;
  private indexCount = 0;
  private ready = false;
  private disposed = false;
  private readonly fit = new Float32Array(16);
  private readonly model = new Float32Array(16);
  private readonly proj = new Float32Array(16);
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
    loadMaskAsset()
      .then(({ asset, web }) => {
        if (!this.disposed) this.upload(asset, web);
        web.close();
      })
      .catch((e: unknown) => console.warn('noir-mask: asset unavailable, using the hood only', e));
  }

  private upload(asset: MaskAsset, web: ImageBitmap): void {
    const gl = this.ctx.gl;
    const vao = gl.createVertexArray();
    if (!vao) throw new Error('noir-mask: failed to create VAO');
    gl.bindVertexArray(vao);
    const attrib = (loc: number, data: Float32Array | Uint16Array, size: number, type: number, normalized: boolean): void => {
      const buf = gl.createBuffer();
      if (!buf) throw new Error('noir-mask: failed to create buffer');
      this.buffers.push(buf);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, type, normalized, 0, 0);
    };
    attrib(0, asset.positions, 3, gl.FLOAT, false);
    attrib(1, asset.normals, 3, gl.FLOAT, false);
    attrib(2, asset.uvs, 2, gl.UNSIGNED_SHORT, true);
    const ib = gl.createBuffer();
    if (!ib) throw new Error('noir-mask: failed to create index buffer');
    this.buffers.push(ib);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, asset.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    this.vao = vao;
    this.indexCount = asset.indices.length;

    // Web lines: single channel, mipmapped trilinear (glTF UVs: v down = image rows top first, no flip).
    const tex = gl.createTexture();
    if (!tex) throw new Error('noir-mask: failed to create texture');
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, web);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    this.webTex = tex;

    maskFitMatrix(asset.header.anchors, undefined, this.fit);
    this.ready = true;
  }

  enabled(frame: FrameState): boolean {
    return this.ready && frame.mode !== 'normal' && frame.face.valid;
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
    if (!this.vao || !this.webTex) return;
    const face = frame.face.matrix;
    for (let i = 0; i < 16; i++) if (!Number.isFinite(face[i])) return;
    const target = this.pickTarget(frame);
    const w = target ? target.w : frame.size.w;
    const h = target ? target.h : frame.size.h;
    this.ensureBuffers(w, h);
    const resolve = this.resolve!;
    perspectiveMat4(FACE_FOVY_RAD, w / h, FACE_NEAR, FACE_FAR, this.proj);
    mulMat4(face, this.fit, this.model);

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
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.frontFace(gl.CCW);

    const p = this.program;
    p.use();
    gl.uniformMatrix4fv(p.loc('uModel'), false, this.model);
    gl.uniformMatrix4fv(p.loc('uFit'), false, this.fit);
    gl.uniformMatrix4fv(p.loc('uProj'), false, this.proj);
    p.setFloat('uLightDir', LIGHT_DIR);
    p.setFloat('uCell', halftoneCellPx(h));
    p.setFloat('uBlack', NOIR_VEC3.black);
    p.setFloat('uInk', NOIR_VEC3.ink);
    p.setFloat('uCoal', NOIR_VEC3.coal);
    p.setFloat('uGraphite', NOIR_VEC3.graphite);
    p.setFloat('uSteel', NOIR_VEC3.steel);
    p.setFloat('uSilver', NOIR_VEC3.silver);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.webTex);
    p.setInt('uWeb', 0);
    gl.bindVertexArray(this.vao);
    gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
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
    this.disposed = true;
    if (!this.ctx) return;
    const gl = this.ctx.gl;
    this.freeBuffers();
    if (this.vao) gl.deleteVertexArray(this.vao);
    for (const b of this.buffers) gl.deleteBuffer(b);
    if (this.webTex) gl.deleteTexture(this.webTex);
    this.vao = null;
    this.webTex = null;
    this.buffers = [];
    this.ready = false;
    this.program.dispose();
    this.composite.dispose();
    this.quad.dispose();
  }
}
