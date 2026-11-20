import type { GlContext } from '../gl/GlContext.ts';
import { MsaaMeshLayer } from '../gl/MsaaMeshLayer.ts';
import { Program } from '../gl/Program.ts';
import type { Target } from '../gl/Targets.ts';
import plagueFrag from '../shaders/plague.frag.glsl?raw';
import plagueVert from '../shaders/plague.vert.glsl?raw';
import { FACE_FAR, FACE_FOVY_RAD, FACE_NEAR, normalMat3, perspectiveMat4 } from './faceProjection.ts';
import { loadMaskAsset, parsePlagueSeams, PLAGUE_ASSET_URL, type MaskAsset, type MaskPart } from './maskAsset.ts';
import { maskFitMatrix } from './maskFit.ts';
import type { FrameState, RenderPass } from './Pass.ts';
import { PLAGUE_FIT } from './plagueMath.ts';
import { LIGHT_DIR } from './SkullPass.ts';

const PART_ID: Partial<Record<MaskPart['name'], number>> = { leather: 0, metal: 1, glass: 2 };
/** Matches uHoles[12] in plague.frag.glsl. */
const MAX_HOLES = 12;

/**
 * The procedural plague doctor mask (public/models/plague.*,
 * scripts/build-procedural-plague.mjs), fitted onto MediaPipe's canonical
 * face (plagueMath.ts PLAGUE_FIT: the lenses over the eyes): model = face
 * matrix * fit, view = identity, the face projection with the output aspect
 * (near 1 cm, so the ~20 cm beak never clips). Realistic leather shading
 * (plague.vert/frag.glsl, with the per-vertex seam block and the punched
 * hole centres), one draw per part (leather, metal, glass) into a 4x
 * MSAA layer with depth (MsaaMeshLayer). The hood covers the head, ears and
 * jaw; the opaque lenses hide the eyes. The hair / ear / neck hiding is
 * ComicFigurePass's shared head zone. No moving jaw. Draws nothing until the
 * asset has loaded.
 */
export class PlaguePass implements RenderPass {
  readonly name = 'plague';
  private ctx!: GlContext;
  private program!: Program;
  private layer!: MsaaMeshLayer;
  private vao: WebGLVertexArrayObject | null = null;
  private buffers: WebGLBuffer[] = [];
  private parts: MaskPart[] = [];
  private ready = false;
  private disposed = false;
  private readonly fit = new Float32Array(16);
  private readonly fitNormal = new Float32Array(9);
  private readonly faceNormal = new Float32Array(9);
  private readonly proj = new Float32Array(16);
  private readonly normalMat = new Float32Array(9);
  private readonly holes = new Float32Array(MAX_HOLES * 3);
  private holeCount = 0;
  private holeR = 0;
  private seamRange: [number, number, number, number] = [0, 1, 0, 1];
  private seamIds = 1;
  private readonly pickTarget: (frame: FrameState) => Target | null;

  constructor(pickTarget: (frame: FrameState) => Target | null = () => null) {
    this.pickTarget = pickTarget;
  }

  init(ctx: GlContext): void {
    this.ctx = ctx;
    const gl = ctx.gl;
    this.program = new Program(gl, plagueVert, plagueFrag, 'plague');
    this.layer = new MsaaMeshLayer(gl, 'plague');
    loadMaskAsset(PLAGUE_ASSET_URL)
      .then((asset) => {
        if (!this.disposed) this.upload(asset);
      })
      .catch((e: unknown) => console.warn('plague: asset unavailable', e));
  }

  private upload(asset: MaskAsset): void {
    const gl = this.ctx.gl;
    const vao = gl.createVertexArray();
    if (!vao) throw new Error('plague: failed to create VAO');
    gl.bindVertexArray(vao);
    const attrib = (loc: number, data: Float32Array | Uint16Array, size: number, type: number, normalized: boolean): void => {
      const buf = gl.createBuffer();
      if (!buf) throw new Error('plague: failed to create buffer');
      this.buffers.push(buf);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, type, normalized, 0, 0);
    };
    attrib(0, asset.positions, 3, gl.FLOAT, false);
    attrib(1, asset.normals, 3, gl.FLOAT, false);
    attrib(2, asset.uvs, 2, gl.UNSIGNED_SHORT, true);
    const seams = parsePlagueSeams(asset.header, asset.bin);
    attrib(3, seams.data, 3, gl.UNSIGNED_SHORT, true);
    this.seamRange = seams.range;
    this.seamIds = seams.ids;
    const holes = asset.header.holes ?? [];
    if (holes.length > MAX_HOLES) throw new Error('plague: too many holes');
    holes.forEach((h, i) => this.holes.set(h, i * 3));
    this.holeCount = holes.length;
    this.holeR = asset.header.holeRadius ?? 0;
    const ib = gl.createBuffer();
    if (!ib) throw new Error('plague: failed to create index buffer');
    this.buffers.push(ib);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, asset.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    this.vao = vao;
    this.parts = asset.header.parts;
    maskFitMatrix(asset.header.anchors, PLAGUE_FIT, this.fit);
    if (!normalMat3(this.fit, this.fitNormal)) throw new Error('plague: singular fit');
    this.ready = true;
  }

  enabled(frame: FrameState): boolean {
    return this.ready && frame.face.valid;
  }

  render(frame: FrameState): void {
    const gl = this.ctx.gl;
    if (!this.vao) return;
    const face = frame.face.matrix;
    for (let i = 0; i < 16; i++) if (!Number.isFinite(face[i])) return;
    if (!normalMat3(face, this.faceNormal)) return;
    const target = this.pickTarget(frame);
    const w = target ? target.w : frame.size.w;
    const h = target ? target.h : frame.size.h;
    perspectiveMat4(FACE_FOVY_RAD, w / h, FACE_NEAR, FACE_FAR, this.proj);

    this.layer.begin(w, h);
    const p = this.program;
    p.use();
    gl.uniformMatrix4fv(p.loc('uFace'), false, face);
    gl.uniformMatrix4fv(p.loc('uFit'), false, this.fit);
    gl.uniformMatrix3fv(p.loc('uFitNormal'), false, this.fitNormal);
    gl.uniformMatrix3fv(p.loc('uFaceNormal'), false, this.faceNormal);
    gl.uniformMatrix4fv(p.loc('uProj'), false, this.proj);
    p.setFloat('uLightDir', LIGHT_DIR);
    p.setFloat('uSeamRange', this.seamRange);
    p.setFloat('uSeamIds', this.seamIds);
    mul3(this.faceNormal, this.fitNormal, this.normalMat);
    gl.uniformMatrix3fv(p.loc('uNormalMat'), false, this.normalMat);
    gl.uniform3fv(p.loc('uHoles'), this.holes);
    p.setInt('uHoleCount', this.holeCount);
    p.setFloat('uHoleR', this.holeR);
    gl.bindVertexArray(this.vao);
    for (const part of this.parts) {
      p.setInt('uPart', PART_ID[part.name] ?? 0);
      gl.drawElements(gl.TRIANGLES, part.indexCount, gl.UNSIGNED_SHORT, part.firstIndex * 2);
    }
    this.layer.end(target, frame.size);
  }

  resize(_w: number, _h: number): void {}

  dispose(): void {
    this.disposed = true;
    if (!this.ctx) return;
    const gl = this.ctx.gl;
    if (this.vao) gl.deleteVertexArray(this.vao);
    for (const b of this.buffers) gl.deleteBuffer(b);
    this.vao = null;
    this.buffers = [];
    this.ready = false;
    this.program.dispose();
    this.layer.dispose();
  }
}

/** out = a * b for column-major 3x3 matrices. */
function mul3(a: Float32Array, b: Float32Array, out: Float32Array): void {
  for (let c = 0; c < 3; c++)
    for (let r = 0; r < 3; r++) out[c * 3 + r] = a[r] * b[c * 3] + a[3 + r] * b[c * 3 + 1] + a[6 + r] * b[c * 3 + 2];
}
