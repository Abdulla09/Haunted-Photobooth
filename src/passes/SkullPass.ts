import type { GlContext } from '../gl/GlContext.ts';
import { GlState } from '../gl/GlState.ts';
import { Program } from '../gl/Program.ts';
import { Quad } from '../gl/Quad.ts';
import { createTarget, disposeTarget, type Target } from '../gl/Targets.ts';
import fullscreenVert from '../shaders/fullscreen.vert.glsl?raw';
import skullVert from '../shaders/skull.vert.glsl?raw';
import skullFrag from '../shaders/skull.frag.glsl?raw';
import compositeFrag from '../shaders/mesh_composite.frag.glsl?raw';
import skinClothSrc from '../shaders/skin_cloth.glsl?raw';
import { withIncludes } from '../gl/glslInclude.ts';
import { clothSamplePoints, NO_CLOTH_POINTS } from './clothTone.ts';
import { headZone } from './headZone.ts';
import { FACE_FAR, FACE_FOVY_RAD, FACE_NEAR, normalMat3, perspectiveMat4 } from './faceProjection.ts';
import { loadSkullAsset, type MaskAsset, type MaskPart } from './maskAsset.ts';
import { jawAngle, maskFitMatrix } from './maskFit.ts';
import { spineBodyMatrix } from './spineBlend.ts';
import type { FrameState, RenderPass } from './Pass.ts';

/** Key light from the upper left, toward the viewer (view space). */
export const LIGHT_DIR = normalize3([-0.55, 0.65, 0.5]);
const MSAA_SAMPLES = 4;
const PART_ID = { cranium: 0, mandible: 1, teethUpper: 2, teethLower: 3, spine: 5 } as const;
/** uPart of the mouth backing plate. */
const PART_MOUTH = 4;
/**
 * Mouth backing plate (model cm), behind the incisors inside the dental arch:
 * rows of [half-width, y] from the palate down past the open lower teeth,
 * narrow enough to stay hidden behind the teeth and the mandible; depth z.
 */
const MOUTH_PLATE = { rows: [[3.0, -5.0], [3.0, -8.0], [2.2, -11.0]], z: 2.2 } as const;

function normalize3(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
}

/**
 * The procedural skull (public/models/skull.*, scripts/build-procedural-skull.mjs),
 * fitted once onto MediaPipe's canonical face (maskFit.ts): model = face
 * matrix * fit, view = identity, the face projection with the output aspect.
 * The mandible and lower teeth rotate about the jaw hinge with the smoothed
 * jawOpen blendshape (vertex shader). The cervical spine part follows the
 * head at its top and an upright body transform with a fraction of the
 * yaw / roll at its bottom (spineBlend.ts), and fades out where the camera
 * shows the shirt in front of it. Realistic bone shading
 * (skull.frag.glsl), one draw per part.
 *
 * The asset loads asynchronously; until it is ready the pass draws nothing.
 * Pass-owned 4x MSAA colour + depth buffer cleared to transparent, depth
 * test, no culling (the mesh is closed; a back face only shows through a
 * gap, drawn as the dark inside) plus a dark plate behind the teeth so the
 * open mouth is dark; resolve, premultiplied composite.
 */
export class SkullPass implements RenderPass {
  readonly name = 'skull';
  private ctx!: GlContext;
  private program!: Program;
  private composite!: Program;
  private quad!: Quad;
  private vao: WebGLVertexArrayObject | null = null;
  private plateVao: WebGLVertexArrayObject | null = null;
  private buffers: WebGLBuffer[] = [];
  private parts: MaskPart[] = [];
  private hinge: [number, number, number] = [0, 0, 0];
  private spineTop: [number, number, number] = [0, -5, -1];
  private spineY: [number, number] = [-5, -17.5];
  private readonly body = new Float32Array(16);
  private readonly bodyNormal = new Float32Array(9);
  private ready = false;
  private disposed = false;
  private readonly fit = new Float32Array(16);
  private readonly fitNormal = new Float32Array(9);
  private readonly faceNormal = new Float32Array(9);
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
    this.program = new Program(gl, skullVert, withIncludes(skullFrag, skinClothSrc), 'skull');
    this.composite = new Program(gl, fullscreenVert, compositeFrag, 'mesh_composite');
    this.quad = new Quad(gl);
    loadSkullAsset()
      .then((asset) => {
        if (!this.disposed) this.upload(asset);
      })
      .catch((e: unknown) => console.warn('skull: asset unavailable', e));
  }

  private upload(asset: MaskAsset): void {
    const gl = this.ctx.gl;
    const vao = gl.createVertexArray();
    if (!vao) throw new Error('skull: failed to create VAO');
    gl.bindVertexArray(vao);
    const attrib = (loc: number, data: Float32Array | Uint16Array, size: number, type: number, normalized: boolean): void => {
      const buf = gl.createBuffer();
      if (!buf) throw new Error('skull: failed to create buffer');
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
    if (!ib) throw new Error('skull: failed to create index buffer');
    this.buffers.push(ib);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, asset.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);

    // Mouth backing: a dark plate behind the teeth (fixed to the cranium, tall
    // enough for the open jaw) so the scene never shows through the mouth.
    const plateVao = gl.createVertexArray();
    const plateBuf = gl.createBuffer();
    if (!plateVao || !plateBuf) throw new Error('skull: failed to create mouth plate');
    this.buffers.push(plateBuf);
    gl.bindVertexArray(plateVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, plateBuf);
    const { rows, z } = MOUTH_PLATE;
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(rows.flatMap(([x, y]) => [-x, y, z, x, y, z])), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    this.plateVao = plateVao;
    this.vao = vao;
    this.parts = asset.header.parts;
    const h = asset.header.anchors.jawHinge;
    this.hinge = [h[0], h[1], h[2]];
    const sp = asset.header.spine;
    if (sp) {
      this.spineTop = [sp.top[0], sp.top[1], sp.top[2]];
      this.spineY = [sp.top[1], sp.bottom[1]];
    }

    maskFitMatrix(asset.header.anchors, undefined, this.fit);
    if (!normalMat3(this.fit, this.fitNormal)) throw new Error('skull: singular fit');
    this.ready = true;
  }

  enabled(frame: FrameState): boolean {
    return this.ready && frame.face.valid;
  }

  private ensureBuffers(w: number, h: number): void {
    if (this.msFbo && w === this.fbW && h === this.fbH) return;
    this.freeBuffers();
    const gl = this.ctx.gl;
    const samples = Math.min(MSAA_SAMPLES, gl.getParameter(gl.MAX_SAMPLES) as number);
    this.msColor = gl.createRenderbuffer();
    this.msDepth = gl.createRenderbuffer();
    this.msFbo = gl.createFramebuffer();
    if (!this.msColor || !this.msDepth || !this.msFbo) throw new Error('skull: failed to allocate framebuffer');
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
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`skull: framebuffer incomplete 0x${status.toString(16)}`);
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
    const face = frame.face.matrix;
    for (let i = 0; i < 16; i++) if (!Number.isFinite(face[i])) return;
    if (!normalMat3(face, this.faceNormal)) return;
    spineBodyMatrix(face, this.spineTop, this.body, undefined, this.fit);
    if (!normalMat3(this.body, this.bodyNormal)) return;
    const target = this.pickTarget(frame);
    const w = target ? target.w : frame.size.w;
    const h = target ? target.h : frame.size.h;
    this.ensureBuffers(w, h);
    const resolve = this.resolve!;
    perspectiveMat4(FACE_FOVY_RAD, w / h, FACE_NEAR, FACE_FAR, this.proj);
    const jaw = jawAngle(frame.face.blend.jawOpen);

    // 1. Mesh into the MSAA buffer (depth test, no culling).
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

    const p = this.program;
    p.use();
    gl.uniformMatrix4fv(p.loc('uFace'), false, face);
    gl.uniformMatrix4fv(p.loc('uFit'), false, this.fit);
    gl.uniformMatrix3fv(p.loc('uFitNormal'), false, this.fitNormal);
    gl.uniformMatrix3fv(p.loc('uFaceNormal'), false, this.faceNormal);
    gl.uniformMatrix4fv(p.loc('uProj'), false, this.proj);
    p.setFloat('uLightDir', LIGHT_DIR);
    p.setFloat('uHinge', this.hinge);
    gl.uniformMatrix4fv(p.loc('uBody'), false, this.body);
    gl.uniformMatrix3fv(p.loc('uBodyNormal'), false, this.bodyNormal);
    p.setFloat('uSpineY', this.spineY);
    p.setFloat('uViewport', [w, h]);
    p.setInt('uOccluder', frame.hasSegmenter ? 1 : 0);
    // Same clothing references as ComicFigurePass (zone space with the output aspect).
    const neck = frame.hasSegmenter ? headZone(face)?.neck ?? null : null;
    const lCloth = p.loc('uClothPt[0]');
    if (lCloth) gl.uniform2fv(lCloth, neck ? clothSamplePoints(neck, w / h) : NO_CLOTH_POINTS);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, frame.textures.video);
    p.setInt('uVideo', 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, frame.textures.mask);
    p.setInt('uMask', 1);
    gl.bindVertexArray(this.vao);
    for (const part of this.parts) {
      const id = PART_ID[part.name] ?? 0;
      p.setInt('uPart', id);
      p.setInt('uSpine', id === PART_ID.spine ? 1 : 0);
      // Only the mandible and the lower teeth follow the jaw.
      p.setFloat('uJaw', id === PART_ID.mandible || id === PART_ID.teethLower ? jaw : 0);
      gl.drawElements(gl.TRIANGLES, part.indexCount, gl.UNSIGNED_SHORT, part.firstIndex * 2);
    }
    if (this.plateVao) {
      p.setInt('uPart', PART_MOUTH);
      p.setInt('uSpine', 0);
      p.setFloat('uJaw', 0);
      gl.bindVertexArray(this.plateVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, MOUTH_PLATE.rows.length * 2);
    }
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.disable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);

    // 2. Resolve the MSAA colour.
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msFbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, resolve.fbo);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // 3. Composite premultiplied into the destination.
    GlState.begin(gl, target, 'premultiplied', frame.size);
    const c = this.composite;
    c.use();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, resolve.tex);
    c.setInt('uLayer', 0);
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
    if (this.plateVao) gl.deleteVertexArray(this.plateVao);
    for (const b of this.buffers) gl.deleteBuffer(b);
    this.vao = null;
    this.plateVao = null;
    this.buffers = [];
    this.ready = false;
    this.program.dispose();
    this.composite.dispose();
    this.quad.dispose();
  }
}
