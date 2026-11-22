import type { GlContext } from '../gl/GlContext.ts';
import { MsaaMeshLayer } from '../gl/MsaaMeshLayer.ts';
import { withIncludes } from '../gl/glslInclude.ts';
import { Program } from '../gl/Program.ts';
import type { Target } from '../gl/Targets.ts';
import pumpkinFrag from '../shaders/pumpkin.frag.glsl?raw';
import pumpkinVert from '../shaders/pumpkin.vert.glsl?raw';
import neckBaseSrc from '../shaders/neck_base.glsl?raw';
import { FACE_FAR, FACE_FOVY_RAD, FACE_NEAR, normalMat3, perspectiveMat4 } from './faceProjection.ts';
import { HEAD_ZONE, headZone } from './headZone.ts';
import { loadMaskAsset, PUMPKIN_ASSET_URL, type MaskAsset, type MaskPart } from './maskAsset.ts';
import { jawAngle, maskFitMatrix } from './maskFit.ts';
import type { FrameState, RenderPass } from './Pass.ts';
import { candleFlicker, PUMPKIN_FIT, PUMPKIN_HANG } from './pumpkinMath.ts';
import { LIGHT_DIR } from './SkullPass.ts';

/** Shader paths: the wall parts (shell, interior, jaw) share one. */
const PART_ID: Partial<Record<MaskPart['name'], number>> = { shell: 0, interior: 0, jaw: 0, stem: 2, pulp: 3, seeds: 4, stump: 5 };
/** Candle position when the header has none, model cm. */
const DEFAULT_CANDLE: [number, number, number] = [0.6, -5.3, -4.6];
/** Drip slots in the shader. */
const MAX_DRIPS = 8;

/**
 * The procedural jack-o'-lantern head (public/models/pumpkin.*,
 * scripts/build-procedural-pumpkin.mjs), fitted onto MediaPipe's canonical
 * face (pumpkinMath.ts PUMPKIN_FIT: the carved eyes over the eyes): model =
 * face matrix * fit, view = identity, the face projection with the output
 * aspect. The jaw part rotates about the hinge with the smoothed jawOpen
 * blendshape (vertex shader), the pulp strands spanning the mouth by their
 * per-vertex jaw weight, so they stretch. Soft realistic rotting shading
 * (rot, mould, scratches and drips in the shader) with a dim, uneven,
 * flickering candle lighting the inside (pumpkin.frag.glsl; the flicker
 * changes on twos), one draw per part into a 4x MSAA layer with depth
 * (MsaaMeshLayer). The hollow is closed except for the carving and the jaw
 * crack, so through the cuts only the candle-lit inside shows, never the face
 * behind. The hair / ear / neck hiding is ComicFigurePass's
 * shared head zone. Draws nothing until the asset has loaded.
 */
export class PumpkinPass implements RenderPass {
  readonly name = 'pumpkin';
  private ctx!: GlContext;
  private program!: Program;
  private layer!: MsaaMeshLayer;
  private vao: WebGLVertexArrayObject | null = null;
  private buffers: WebGLBuffer[] = [];
  private parts: MaskPart[] = [];
  private candle: [number, number, number] = DEFAULT_CANDLE;
  private hinge: [number, number, number] = [0, -2.6, -5.4];
  private readonly drips = new Float32Array(MAX_DRIPS * 4);
  private dripCount = 0;
  private ready = false;
  private disposed = false;
  private readonly fit = new Float32Array(16);
  private readonly fitNormal = new Float32Array(9);
  private readonly faceNormal = new Float32Array(9);
  private readonly normalMat = new Float32Array(9);
  private readonly proj = new Float32Array(16);
  private readonly pickTarget: (frame: FrameState) => Target | null;

  constructor(pickTarget: (frame: FrameState) => Target | null = () => null) {
    this.pickTarget = pickTarget;
  }

  init(ctx: GlContext): void {
    this.ctx = ctx;
    const gl = ctx.gl;
    this.program = new Program(gl, withIncludes(pumpkinVert, neckBaseSrc), withIncludes(pumpkinFrag, neckBaseSrc), 'pumpkin');
    this.layer = new MsaaMeshLayer(gl, 'pumpkin');
    loadMaskAsset(PUMPKIN_ASSET_URL)
      .then((asset) => {
        if (!this.disposed) this.upload(asset);
      })
      .catch((e: unknown) => console.warn('pumpkin: asset unavailable', e));
  }

  private upload(asset: MaskAsset): void {
    const gl = this.ctx.gl;
    const vao = gl.createVertexArray();
    if (!vao) throw new Error('pumpkin: failed to create VAO');
    gl.bindVertexArray(vao);
    const attrib = (loc: number, data: Float32Array | Uint16Array, size: number, type: number, normalized: boolean): void => {
      const buf = gl.createBuffer();
      if (!buf) throw new Error('pumpkin: failed to create buffer');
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
    if (!ib) throw new Error('pumpkin: failed to create index buffer');
    this.buffers.push(ib);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, asset.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    this.vao = vao;
    this.parts = asset.header.parts;
    const c = asset.header.candle;
    if (c) this.candle = [c[0], c[1], c[2]];
    const hg = asset.header.anchors.jawHinge;
    this.hinge = [hg[0], hg[1], hg[2]];
    const drips = (asset.header.drips ?? []).slice(0, MAX_DRIPS);
    drips.forEach((d, i) => this.drips.set(d, i * 4));
    this.dripCount = drips.length;
    maskFitMatrix(asset.header.anchors, PUMPKIN_FIT, this.fit);
    if (!normalMat3(this.fit, this.fitNormal)) throw new Error('pumpkin: singular fit');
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
    p.setFloat('uCandle', this.candle);
    p.setFloat('uFlicker', candleFlicker(frame.twos));
    p.setFloat('uHinge', this.hinge);
    const lDrip = p.loc('uDrip[0]');
    if (lDrip) gl.uniform4fv(lDrip, this.drips);
    p.setInt('uDripCount', this.dripCount);
    // The stump hangs from the neck pivot and ends just over the collar (neckBase.ts), as the figure's hidden neck.
    p.setFloat('uNeckTop', HEAD_ZONE.neckTop);
    p.setFloat('uHangRange', PUMPKIN_HANG);
    p.setFloat('uViewport', [w, h]);
    const neck = frame.hasSegmenter ? headZone(face)?.neck ?? null : null;
    p.setInt('uNeckOn', neck ? 1 : 0);
    if (neck) {
      p.setFloat('uNeckA', neck.a);
      p.setFloat('uNeckB', neck.b);
      p.setFloat('uNeckRb', neck.rb);
      p.setFloat('uNeckCm', neck.cm);
    }
    const jaw = jawAngle(frame.face.blend.jawOpen, PUMPKIN_FIT);
    mul3(this.faceNormal, this.fitNormal, this.normalMat);
    gl.uniformMatrix3fv(p.loc('uNormalMat'), false, this.normalMat);
    gl.bindVertexArray(this.vao);
    for (const part of this.parts) {
      p.setInt('uPart', PART_ID[part.name] ?? 0);
      // The jaw rotates whole; the pulp by its per-vertex weight; the rest is rigid.
      const moves = part.name === 'jaw' || part.name === 'pulp' || part.name === 'seeds';
      p.setFloat('uJaw', moves ? jaw : 0);
      p.setInt('uJawByUv', part.name === 'pulp' || part.name === 'seeds' ? 1 : 0);
      p.setInt('uHang', part.name === 'stump' ? 1 : 0);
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
