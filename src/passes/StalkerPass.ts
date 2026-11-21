import type { GlContext } from '../gl/GlContext.ts';
import { withIncludes } from '../gl/glslInclude.ts';
import { GlState } from '../gl/GlState.ts';
import { MsaaMeshLayer } from '../gl/MsaaMeshLayer.ts';
import { Program } from '../gl/Program.ts';
import { Quad } from '../gl/Quad.ts';
import type { Target } from '../gl/Targets.ts';
import fullscreenVert from '../shaders/fullscreen.vert.glsl?raw';
import skinClothSrc from '../shaders/skin_cloth.glsl?raw';
import stalkerFrag from '../shaders/stalker.frag.glsl?raw';
import glowFrag from '../shaders/stalker_glow.frag.glsl?raw';
import stalkerVert from '../shaders/stalker.vert.glsl?raw';
import { clothSamplePoints, NO_CLOTH_POINTS } from './clothTone.ts';
import { FACE_FAR, FACE_FOVY_RAD, FACE_NEAR, normalMat3, perspectiveMat4 } from './faceProjection.ts';
import { headZone } from './headZone.ts';
import { loadMaskAsset, STALKER_ASSET_URL, type MaskAsset, type MaskPart } from './maskAsset.ts';
import { fitPoint, jawAngle, maskFitMatrix, type V3 } from './maskFit.ts';
import type { FrameState, RenderPass } from './Pass.ts';
import { LIGHT_DIR } from './SkullPass.ts';
import { EYE_CORE, EYE_HALO, eyeFlicker, eyeGlowWeight, STALKER_FIT, STALKER_NECK_TUCK } from './stalkerMath.ts';

const PART_ID: Partial<Record<MaskPart['name'], number>> = { head: 0, jaw: 1, eye: 2 };
/** Glow radius per eye, model cm (the almond is ~2.3 cm wide). */
const GLOW_RADIUS_CM = 1.5;
/** Eye outward directions in model space (turned out a little, the almonds follow the brow). */
const EYE_OUT: V3[] = [
  [0.3, 0.05, 1],
  [-0.3, 0.05, 1],
];
/** Fallback eye centres when the header has none, model cm. */
const DEFAULT_EYES: V3[] = [
  [3.25, 2.55, 4.7],
  [-3.25, 2.55, 4.7],
];

/**
 * The procedural stalker head (public/models/stalker.*,
 * scripts/build-procedural-stalker.mjs), fitted onto MediaPipe's canonical
 * face (stalkerMath.ts STALKER_FIT, identity: the almond eyes over the
 * eyes): model = face matrix * fit, view = identity, the face projection
 * with the output aspect. The jaw part rotates about the hinge with the
 * smoothed jawOpen blendshape (vertex shader), so the jagged grin gapes.
 * Matte near-black with a faint cold rim, emissive flickering eyes, a dim
 * orange grin (stalker.frag.glsl), one draw per part into a 4x MSAA layer
 * with depth (MsaaMeshLayer); then an additive screen-space bloom on the
 * projected eyes (stalker_glow.frag.glsl), weighted by how much each eye
 * faces the camera. The neck tucks under the clothing as the mummy's. The
 * body is ComicFigurePass's black silhouette (stalkerMath.ts
 * figureStyleFor). Draws nothing until the asset has loaded.
 */
export class StalkerPass implements RenderPass {
  readonly name = 'stalker';
  private ctx!: GlContext;
  private program!: Program;
  private glow!: Program;
  private quad!: Quad;
  private layer!: MsaaMeshLayer;
  private vao: WebGLVertexArrayObject | null = null;
  private buffers: WebGLBuffer[] = [];
  private parts: MaskPart[] = [];
  private hinge: V3 = [0, -1.6, -4.0];
  private grin: [number, number, number, number, number, number] = [-4.45, 1.75, 4.7, 0.3, 0.95, -2.7];
  private eyes: V3[] = DEFAULT_EYES;
  private ready = false;
  private disposed = false;
  private readonly fit = new Float32Array(16);
  private readonly fitNormal = new Float32Array(9);
  private readonly faceNormal = new Float32Array(9);
  private readonly normalMat = new Float32Array(9);
  private readonly proj = new Float32Array(16);
  private readonly eyeUniform = new Float32Array(8);
  private readonly pickTarget: (frame: FrameState) => Target | null;

  constructor(pickTarget: (frame: FrameState) => Target | null = () => null) {
    this.pickTarget = pickTarget;
  }

  init(ctx: GlContext): void {
    this.ctx = ctx;
    const gl = ctx.gl;
    this.program = new Program(gl, stalkerVert, withIncludes(stalkerFrag, skinClothSrc), 'stalker');
    this.glow = new Program(gl, fullscreenVert, glowFrag, 'stalker_glow');
    this.quad = new Quad(gl);
    this.layer = new MsaaMeshLayer(gl, 'stalker');
    loadMaskAsset(STALKER_ASSET_URL)
      .then((asset) => {
        if (!this.disposed) this.upload(asset);
      })
      .catch((e: unknown) => console.warn('stalker: asset unavailable', e));
  }

  private upload(asset: MaskAsset): void {
    const gl = this.ctx.gl;
    const vao = gl.createVertexArray();
    if (!vao) throw new Error('stalker: failed to create VAO');
    gl.bindVertexArray(vao);
    const attrib = (loc: number, data: Float32Array | Uint16Array, size: number, type: number, normalized: boolean): void => {
      const buf = gl.createBuffer();
      if (!buf) throw new Error('stalker: failed to create buffer');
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
    if (!ib) throw new Error('stalker: failed to create index buffer');
    this.buffers.push(ib);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, asset.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    this.vao = vao;
    const hd = asset.header;
    this.parts = hd.parts;
    const h = hd.anchors.jawHinge;
    this.hinge = [h[0], h[1], h[2]];
    const g = hd.grin;
    if (g) this.grin = [g.y0, g.rise, g.halfWidth, g.teeth, g.period, g.corner];
    if (hd.eyes && hd.eyes.length === 2) this.eyes = hd.eyes.map((e) => [e.centre[0], e.centre[1], e.centre[2]] as V3);
    maskFitMatrix(hd.anchors, STALKER_FIT, this.fit);
    if (!normalMat3(this.fit, this.fitNormal)) throw new Error('stalker: singular fit');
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
    mul3(this.faceNormal, this.fitNormal, this.normalMat);
    const jaw = jawAngle(frame.face.blend.jawOpen, STALKER_FIT);
    const flicker = eyeFlicker(frame.twos);

    this.layer.begin(w, h);
    const p = this.program;
    p.use();
    gl.uniformMatrix4fv(p.loc('uFace'), false, face);
    gl.uniformMatrix4fv(p.loc('uFit'), false, this.fit);
    gl.uniformMatrix3fv(p.loc('uNormalMat'), false, this.normalMat);
    gl.uniformMatrix4fv(p.loc('uProj'), false, this.proj);
    p.setFloat('uHinge', this.hinge);
    p.setFloat('uLightDir', LIGHT_DIR);
    p.setFloat('uFlicker', flicker);
    p.setFloat('uGrin', this.grin.slice(0, 4));
    p.setFloat('uGrin2', this.grin.slice(4, 6));
    p.setFloat('uEyeCore', EYE_CORE);
    p.setFloat('uEyeHalo', EYE_HALO);
    p.setFloat('uNeckTuck', STALKER_NECK_TUCK);
    p.setFloat('uViewport', [w, h]);
    p.setInt('uOccluder', frame.hasSegmenter ? 1 : 0);
    // Same clothing references as ComicFigurePass / the mummy's neck (zone space with the output aspect).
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
      p.setFloat('uJaw', id === PART_ID.jaw ? jaw : 0);
      gl.drawElements(gl.TRIANGLES, part.indexCount, gl.UNSIGNED_SHORT, part.firstIndex * 2);
    }
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
    this.layer.end(target, frame.size);

    // Eye bloom, additive.
    if (!this.eyeGlow(face, w, h)) return;
    GlState.begin(gl, target, 'additive', frame.size);
    const g = this.glow;
    g.use();
    gl.uniform4fv(g.loc('uEye[0]'), this.eyeUniform);
    g.setFloat('uCore', EYE_CORE);
    g.setFloat('uHalo', EYE_HALO);
    g.setFloat('uFlicker', flicker);
    g.setFloat('uAspectEye', [1.35, 1]);
    this.quad.draw();
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ZERO);
  }

  /** Projects both eyes into target px (x, y, glow radius, weight); false when neither glows. */
  private eyeGlow(face: Float32Array, w: number, h: number): boolean {
    let any = false;
    for (let i = 0; i < 2; i++) {
      const c = this.eyes[i];
      const view = (m: V3): V3 => fitPoint(face, fitPoint(this.fit, m));
      const pc = view(c);
      const pr = view([c[0] + GLOW_RADIUS_CM, c[1], c[2]]);
      const sc = this.toPx(pc, w, h), sr = this.toPx(pr, w, h);
      const o = EYE_OUT[i], ol = Math.hypot(o[0], o[1], o[2]);
      const m = this.normalMat;
      const mv = (r: number): number => (m[r] * o[0] + m[3 + r] * o[1] + m[6 + r] * o[2]) / ol;
      const on: V3 = [mv(0), mv(1), mv(2)];
      const onl = Math.hypot(on[0], on[1], on[2]) || 1;
      const cl = Math.hypot(pc[0], pc[1], pc[2]) || 1;
      const weight = sc && sr ? eyeGlowWeight([on[0] / onl, on[1] / onl, on[2] / onl], [-pc[0] / cl, -pc[1] / cl, -pc[2] / cl]) : 0;
      const radius = sc && sr ? Math.hypot(sr[0] - sc[0], sr[1] - sc[1]) : 0;
      this.eyeUniform.set([sc ? sc[0] : 0, sc ? sc[1] : 0, radius, weight], i * 4);
      if (weight > 0 && radius > 0) any = true;
    }
    return any;
  }

  /** Camera-space cm -> target px (y up), or null behind the camera. */
  private toPx(p: V3, w: number, h: number): [number, number] | null {
    const m = this.proj;
    const cx = m[0] * p[0] + m[8] * p[2], cy = m[5] * p[1] + m[9] * p[2], cw = m[11] * p[2];
    if (!(cw > 1e-6)) return null;
    return [((cx / cw) * 0.5 + 0.5) * w, ((cy / cw) * 0.5 + 0.5) * h];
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
    this.glow.dispose();
    this.quad.dispose();
    this.layer.dispose();
  }
}

/** out = a * b for column-major 3x3 matrices. */
function mul3(a: Float32Array, b: Float32Array, out: Float32Array): void {
  for (let c = 0; c < 3; c++)
    for (let r = 0; r < 3; r++) out[c * 3 + r] = a[r] * b[c * 3] + a[3 + r] * b[c * 3 + 1] + a[6 + r] * b[c * 3 + 2];
}
