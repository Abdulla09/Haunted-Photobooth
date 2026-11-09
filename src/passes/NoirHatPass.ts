import type { GlContext } from '../gl/GlContext.ts';
import { withIncludes } from '../gl/glslInclude.ts';
import { GlState } from '../gl/GlState.ts';
import { Program } from '../gl/Program.ts';
import { Quad } from '../gl/Quad.ts';
import { createTarget, disposeTarget, type Target } from '../gl/Targets.ts';
import { NOIR_VEC3 } from '../app/palette.ts';
import fullscreenVert from '../shaders/fullscreen.vert.glsl?raw';
import halftoneSrc from '../shaders/halftone.glsl?raw';
import hatVert from '../shaders/noir_hat.vert.glsl?raw';
import hatFrag from '../shaders/noir_hat.frag.glsl?raw';
import compositeFrag from '../shaders/noir_hat_composite.frag.glsl?raw';
import {
  brimEdgePoint,
  buildFedora,
  buildHeadProxy,
  FACE_FAR,
  FACE_FOVY_RAD,
  FACE_NEAR,
  hatPlacementMatrix,
  mulMat4,
  perspectiveMat4,
  projectToPx,
  type MeshData,
  type V3,
} from './fedoraMesh.ts';
import { halftoneCellPx } from './noirMath.ts';
import type { FrameState, RenderPass } from './Pass.ts';

/** Key light from the upper left, toward the viewer (view space: x right, y up, z toward the viewer). */
const LIGHT_DIR = normalize3([-0.55, 0.65, 0.5]);
/** dot(n, L) below this is solid black. */
const TERMINATOR = 0.15;
/** MSAA samples for clean silhouettes (clamped to MAX_SAMPLES). */
const MSAA_SAMPLES = 4;
/** Brim shadow on the face: edge points at +-this angle from the front, band depth, strength. */
const SHADOW_THETA_RAD = (28 * Math.PI) / 180;
const SHADOW_DEPTH_CM = 3.0;
const SHADOW_ALPHA = 0.4;

function normalize3(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
}

export interface GpuMesh {
  vao: WebGLVertexArrayObject;
  buffers: WebGLBuffer[];
  count: number;
}

/** Uploads a MeshData (positions 0, normals 1, materials 2, u16 indices) into a VAO. Also used by NoirCollarPass. */
export function uploadMesh(gl: WebGL2RenderingContext, m: MeshData): GpuMesh {
  const vao = gl.createVertexArray();
  if (!vao) throw new Error('noir-hat: failed to create VAO');
  gl.bindVertexArray(vao);
  const buffers: WebGLBuffer[] = [];
  const attrib = (loc: number, data: Float32Array, size: number): void => {
    const buf = gl.createBuffer();
    if (!buf) throw new Error('noir-hat: failed to create buffer');
    buffers.push(buf);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
  };
  attrib(0, m.positions, 3);
  attrib(1, m.normals, 3);
  attrib(2, m.materials, 1);
  const ib = gl.createBuffer();
  if (!ib) throw new Error('noir-hat: failed to create index buffer');
  buffers.push(ib);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
  return { vao, buffers, count: m.indices.length };
}

/**
 * Spider-Noir felt fedora: a real 3D mesh (fedoraMesh.ts) on the tracked
 * face, drawn after the goggle lenses so the brim covers their tops.
 *
 * Model = frame.face.matrix * hat placement, view = identity, MediaPipe's
 * face projection with the output aspect. The hat renders into a pass-owned
 * 4x MSAA colour + depth framebuffer (cleared to transparent): first a
 * depth-only head ellipsoid, so the back of the brim passes behind the head,
 * then the hat with back-face culling. The MSAA buffer is resolved into a
 * texture and composited premultiplied into the destination, together with
 * a soft shadow band under the brim's projected front edge.
 */
export class NoirHatPass implements RenderPass {
  readonly name = 'noir-hat';
  private ctx!: GlContext;
  private hatProgram!: Program;
  private composite!: Program;
  private quad!: Quad;
  private hat: GpuMesh | null = null;
  private proxy: GpuMesh | null = null;
  private msFbo: WebGLFramebuffer | null = null;
  private msColor: WebGLRenderbuffer | null = null;
  private msDepth: WebGLRenderbuffer | null = null;
  private resolve: Target | null = null;
  private fbW = 0;
  private fbH = 0;
  private readonly place = hatPlacementMatrix();
  private readonly model = new Float32Array(16);
  private readonly proj = new Float32Array(16);
  private readonly mvp = new Float32Array(16);
  private readonly edge: V3[] = [brimEdgePoint(-SHADOW_THETA_RAD), brimEdgePoint(SHADOW_THETA_RAD), brimEdgePoint(0)];
  private readonly below: V3;
  private readonly px = [[0, 0], [0, 0], [0, 0], [0, 0]];
  private readonly pickTarget: (frame: FrameState) => Target | null;

  constructor(pickTarget: (frame: FrameState) => Target | null = () => null) {
    this.pickTarget = pickTarget;
    const c = this.edge[2];
    this.below = [c[0], c[1] - SHADOW_DEPTH_CM, c[2]];
  }

  init(ctx: GlContext): void {
    this.ctx = ctx;
    const gl = ctx.gl;
    this.hatProgram = new Program(gl, hatVert, withIncludes(hatFrag, halftoneSrc), 'noir_hat');
    this.composite = new Program(gl, fullscreenVert, compositeFrag, 'noir_hat_composite');
    this.quad = new Quad(gl);
    this.hat = uploadMesh(gl, buildFedora());
    this.proxy = uploadMesh(gl, buildHeadProxy());
  }

  enabled(frame: FrameState): boolean {
    return frame.mode !== 'normal' && frame.face.valid;
  }

  /** (Re)allocates the MSAA framebuffer and the resolve target at w x h. */
  private ensureBuffers(w: number, h: number): void {
    if (this.msFbo && w === this.fbW && h === this.fbH) return;
    this.freeBuffers();
    const gl = this.ctx.gl;
    const samples = Math.min(MSAA_SAMPLES, gl.getParameter(gl.MAX_SAMPLES) as number);
    this.msColor = gl.createRenderbuffer();
    this.msDepth = gl.createRenderbuffer();
    this.msFbo = gl.createFramebuffer();
    if (!this.msColor || !this.msDepth || !this.msFbo) throw new Error('noir-hat: failed to allocate framebuffer');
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
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`noir-hat: framebuffer incomplete 0x${status.toString(16)}`);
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
    const hat = this.hat;
    const proxy = this.proxy;
    if (!hat || !proxy) return;
    const face = frame.face.matrix;
    for (let i = 0; i < 16; i++) if (!Number.isFinite(face[i])) return;

    const target = this.pickTarget(frame);
    const w = target ? target.w : frame.size.w;
    const h = target ? target.h : frame.size.h;
    this.ensureBuffers(w, h);
    const resolve = this.resolve!;

    perspectiveMat4(FACE_FOVY_RAD, w / h, FACE_NEAR, FACE_FAR, this.proj);
    mulMat4(face, this.place, this.model);

    // 1. Head proxy (depth only), then the hat, into the MSAA buffer.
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

    const p = this.hatProgram;
    p.use();
    gl.uniformMatrix4fv(p.loc('uProj'), false, this.proj);
    p.setFloat('uLightDir', LIGHT_DIR);
    p.setFloat('uTerminator', TERMINATOR);
    p.setFloat('uCell', halftoneCellPx(h));
    p.setFloat('uBlack', NOIR_VEC3.black);
    p.setFloat('uInk', NOIR_VEC3.ink);
    p.setFloat('uCoal', NOIR_VEC3.coal);
    p.setFloat('uGraphite', NOIR_VEC3.graphite);
    p.setFloat('uSteel', NOIR_VEC3.steel);
    p.setFloat('uSilver', NOIR_VEC3.silver);
    p.setFloat('uPaper', NOIR_VEC3.paper);

    gl.colorMask(false, false, false, false);
    gl.uniformMatrix4fv(p.loc('uModel'), false, face);
    gl.bindVertexArray(proxy.vao);
    gl.drawElements(gl.TRIANGLES, proxy.count, gl.UNSIGNED_SHORT, 0);
    gl.colorMask(true, true, true, true);

    gl.uniformMatrix4fv(p.loc('uModel'), false, this.model);
    gl.bindVertexArray(hat.vao);
    gl.drawElements(gl.TRIANGLES, hat.count, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    // 2. Resolve the MSAA colour.
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msFbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, resolve.fbo);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // 3. Brim shadow edge in output px: two side points, the front centre, and a point below it.
    mulMat4(this.proj, this.model, this.mvp);
    const [pa, pb, pc, pd] = this.px;
    const shadowOn =
      projectToPx(this.mvp, this.edge[0], w, h, pa) &&
      projectToPx(this.mvp, this.edge[1], w, h, pb) &&
      projectToPx(this.mvp, this.edge[2], w, h, pc) &&
      projectToPx(this.mvp, this.below, w, h, pd);
    const dx = pd[0] - pc[0];
    const dy = pd[1] - pc[1];
    const depthPx = Math.hypot(dx, dy);

    // 4. Composite premultiplied into the destination.
    GlState.begin(gl, target, 'premultiplied', frame.size);
    const c = this.composite;
    c.use();
    gl.bindTexture(gl.TEXTURE_2D, resolve.tex);
    c.setInt('uHat', 0);
    c.setFloat('uResolution', [w, h]);
    const on = shadowOn && depthPx > 0.5;
    c.setInt('uShadowOn', on ? 1 : 0);
    if (on) {
      c.setFloat('uShadowA', pa);
      c.setFloat('uShadowB', pb);
      c.setFloat('uShadowC', pc);
      c.setFloat('uShadowDown', [dx / depthPx, dy / depthPx]);
      c.setFloat('uShadowDepth', depthPx);
      c.setFloat('uShadowAlpha', SHADOW_ALPHA);
    }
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
    for (const m of [this.hat, this.proxy]) {
      if (!m) continue;
      gl.deleteVertexArray(m.vao);
      for (const b of m.buffers) gl.deleteBuffer(b);
    }
    this.hat = this.proxy = null;
    this.hatProgram.dispose();
    this.composite.dispose();
    this.quad.dispose();
  }
}
