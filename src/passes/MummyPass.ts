import type { GlContext } from '../gl/GlContext.ts';
import { withIncludes } from '../gl/glslInclude.ts';
import { MsaaMeshLayer } from '../gl/MsaaMeshLayer.ts';
import { Program } from '../gl/Program.ts';
import type { Target } from '../gl/Targets.ts';
import mummyFrag from '../shaders/mummy.frag.glsl?raw';
import mummyVert from '../shaders/mummy.vert.glsl?raw';
import skinClothSrc from '../shaders/skin_cloth.glsl?raw';
import { clothSamplePoints, NO_CLOTH_POINTS } from './clothTone.ts';
import { headZone } from './headZone.ts';
import { FACE_FAR, FACE_FOVY_RAD, FACE_NEAR, normalMat3, perspectiveMat4 } from './faceProjection.ts';
import { loadMaskAsset, MUMMY_ASSET_URL, parseMummyBinding, type MaskAsset, type MaskPart } from './maskAsset.ts';
import { buildStrips, GLOW_EYE, liveDeltas, MOUTH, MOUTH_Y, MUMMY_LANDMARKS, NECK_TUCK, NOSE, packStrips, SLIT_EYE, STRIP_CENTER } from './mummyMath.ts';
import type { FrameState, RenderPass } from './Pass.ts';
import { LIGHT_DIR } from './SkullPass.ts';

const PART_ID: Partial<Record<MaskPart['name'], number>> = { wrap: 0, loose: 1, eye: 2, teethUpper: 3, teethLower: 3 };
const MAX_STRIPS = 32;

/**
 * The procedural mummy head wrap (public/models/mummy.*,
 * scripts/build-procedural-mummy.mjs): a bandaged head modelled in canonical
 * face space (no fit: model = canonical), its front bound to the face
 * landmarks. Each frame liveDeltas() turns the smoothed live landmarks into
 * per-landmark model-space offsets from the rigid pose (uploaded as a 468 x 1
 * RGBA32F texture); the vertex shader moves each bound vertex by its weighted
 * landmark offsets, so the bandaged face follows the jaw, mouth and brows
 * while the cranium follows the face matrix. The bandage strips are a strip
 * field in the fragment shader (mummyMath.ts buildStrips, mummy.frag.glsl):
 * torn, slack strips at many angles with gaps, holes and rotted-away patches
 * showing the decayed flesh layer of the same surface (carved sunken cheeks,
 * collapsed nasal cavity, a slit eye, an always-open mouth). Rigid parts
 * bound to landmarks: the glowing eyeball (wearer's left eye) and the rotten
 * upper / lower teeth (the lower row follows the jaw); torn flaps lift off
 * the outline, rigid with the head. The neck tucks under the clothing the
 * camera shows (skin_cloth.glsl test). One draw per part (wrap, loose, eye, teeth) into a 4x
 * MSAA layer with depth. Hair / ear / neck hiding is ComicFigurePass's
 * shared head zone. Draws nothing until the asset has loaded.
 */
export class MummyPass implements RenderPass {
  readonly name = 'mummy';
  private ctx!: GlContext;
  private program!: Program;
  private layer!: MsaaMeshLayer;
  private vao: WebGLVertexArrayObject | null = null;
  private buffers: WebGLBuffer[] = [];
  private deltaTex: WebGLTexture | null = null;
  private parts: MaskPart[] = [];
  private rest: Float32Array = new Float32Array(MUMMY_LANDMARKS * 3);
  private ready = false;
  private disposed = false;
  private readonly strips = packStrips(buildStrips());
  private readonly stripCount = this.strips.length / 12;
  private readonly deltas = new Float32Array(MUMMY_LANDMARKS * 4);
  private readonly faceNormal = new Float32Array(9);
  private readonly proj = new Float32Array(16);
  private readonly pickTarget: (frame: FrameState) => Target | null;

  constructor(pickTarget: (frame: FrameState) => Target | null = () => null) {
    this.pickTarget = pickTarget;
    if (this.stripCount > MAX_STRIPS) throw new Error('mummy: too many strips');
  }

  init(ctx: GlContext): void {
    this.ctx = ctx;
    const gl = ctx.gl;
    this.program = new Program(gl, mummyVert, withIncludes(mummyFrag, skinClothSrc), 'mummy');
    this.layer = new MsaaMeshLayer(gl, 'mummy');
    loadMaskAsset(MUMMY_ASSET_URL)
      .then((asset) => {
        if (!this.disposed) this.upload(asset);
      })
      .catch((e: unknown) => console.warn('mummy: asset unavailable', e));
  }

  private upload(asset: MaskAsset): void {
    const gl = this.ctx.gl;
    const binding = parseMummyBinding(asset.header, asset.bin, MUMMY_LANDMARKS);
    const vao = gl.createVertexArray();
    if (!vao) throw new Error('mummy: failed to create VAO');
    gl.bindVertexArray(vao);
    const buffer = (target: number, data: ArrayBufferView): void => {
      const buf = gl.createBuffer();
      if (!buf) throw new Error('mummy: failed to create buffer');
      this.buffers.push(buf);
      gl.bindBuffer(target, buf);
      gl.bufferData(target, data, gl.STATIC_DRAW);
    };
    const attrib = (loc: number, data: Float32Array | Uint16Array, size: number, type: number, normalized: boolean): void => {
      buffer(gl.ARRAY_BUFFER, data);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, type, normalized, 0, 0);
    };
    attrib(0, asset.positions, 3, gl.FLOAT, false);
    attrib(1, asset.normals, 3, gl.FLOAT, false);
    attrib(2, asset.uvs, 2, gl.UNSIGNED_SHORT, true);
    buffer(gl.ARRAY_BUFFER, binding.joints);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribIPointer(3, 4, gl.UNSIGNED_SHORT, 0, 0);
    attrib(4, binding.weights, 4, gl.UNSIGNED_SHORT, true);
    buffer(gl.ELEMENT_ARRAY_BUFFER, asset.indices);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);

    const tex = gl.createTexture();
    if (!tex) throw new Error('mummy: failed to create texture');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, MUMMY_LANDMARKS, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);

    this.deltaTex = tex;
    this.vao = vao;
    this.parts = asset.header.parts;
    this.rest = binding.rest;
    this.ready = true;
  }

  enabled(frame: FrameState): boolean {
    return this.ready && frame.face.valid;
  }

  private uploadDeltas(gl: WebGL2RenderingContext): void {
    gl.bindTexture(gl.TEXTURE_2D, this.deltaTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, MUMMY_LANDMARKS, 1, gl.RGBA, gl.FLOAT, this.deltas);
  }

  render(frame: FrameState): void {
    const gl = this.ctx.gl;
    if (!this.vao || !this.deltaTex) return;
    const face = frame.face.matrix;
    for (let i = 0; i < 16; i++) if (!Number.isFinite(face[i])) return;
    if (!normalMat3(face, this.faceNormal)) return;
    const target = this.pickTarget(frame);
    const w = target ? target.w : frame.size.w;
    const h = target ? target.h : frame.size.h;
    perspectiveMat4(FACE_FOVY_RAD, w / h, FACE_NEAR, FACE_FAR, this.proj);
    liveDeltas(frame.face.landmarks, face, this.rest, w / h, FACE_FOVY_RAD, this.deltas);

    this.layer.begin(w, h);
    gl.activeTexture(gl.TEXTURE0);
    this.uploadDeltas(gl);
    const p = this.program;
    p.use();
    gl.uniformMatrix4fv(p.loc('uFace'), false, face);
    gl.uniformMatrix3fv(p.loc('uFaceNormal'), false, this.faceNormal);
    gl.uniformMatrix4fv(p.loc('uProj'), false, this.proj);
    p.setInt('uDelta', 0);
    p.setFloat('uLightDir', LIGHT_DIR);
    p.setFloat('uStripCenter', STRIP_CENTER);
    p.setInt('uStripCount', this.stripCount);
    gl.uniform4fv(p.loc('uStrip'), this.strips);
    p.setFloat('uEye', [...GLOW_EYE.centre, GLOW_EYE.radius]);
    p.setFloat('uGaze', [...GLOW_EYE.gaze, GLOW_EYE.socket]);
    p.setFloat('uSlitC', SLIT_EYE.centre);
    p.setFloat('uSlitR', SLIT_EYE.radii);
    p.setFloat('uMouthC', MOUTH.centre);
    p.setFloat('uMouthR', MOUTH.radii);
    p.setFloat('uNoseC', [...NOSE.centre, NOSE.spread]);
    p.setFloat('uNoseR', NOSE.radii);
    p.setFloat('uMouthY', MOUTH_Y);
    p.setFloat('uNeckTuck', NECK_TUCK);
    p.setFloat('uViewport', [w, h]);
    p.setInt('uOccluder', frame.hasSegmenter ? 1 : 0);
    // Same clothing references as ComicFigurePass / the skull spine (zone space with the output aspect).
    const neck = frame.hasSegmenter ? headZone(face)?.neck ?? null : null;
    const lCloth = p.loc('uClothPt[0]');
    if (lCloth) gl.uniform2fv(lCloth, neck ? clothSamplePoints(neck, w / h) : NO_CLOTH_POINTS);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, frame.textures.video);
    p.setInt('uVideo', 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, frame.textures.mask);
    p.setInt('uMask', 2);
    gl.bindVertexArray(this.vao);
    for (const part of this.parts) {
      p.setInt('uPart', PART_ID[part.name] ?? 0);
      gl.drawElements(gl.TRIANGLES, part.indexCount, gl.UNSIGNED_SHORT, part.firstIndex * 2);
    }
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null); // unit 2
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
    this.layer.end(target, frame.size);
  }

  resize(_w: number, _h: number): void {}

  dispose(): void {
    this.disposed = true;
    if (!this.ctx) return;
    const gl = this.ctx.gl;
    if (this.vao) gl.deleteVertexArray(this.vao);
    for (const b of this.buffers) gl.deleteBuffer(b);
    if (this.deltaTex) gl.deleteTexture(this.deltaTex);
    this.vao = null;
    this.deltaTex = null;
    this.buffers = [];
    this.ready = false;
    this.program.dispose();
    this.layer.dispose();
  }
}
