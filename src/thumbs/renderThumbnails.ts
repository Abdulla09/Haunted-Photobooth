/*
 * Dev-only thumbnail renderer for the scene pickers. Not imported by the app:
 * scripts/build-thumbnails.mjs loads it in a headless browser from the Vite
 * dev server, and writes the results to public/thumbs/. It runs the real
 * background, mask and grade passes on a fixed synthetic pose
 * (passes/thumbnailPose.ts), so the thumbnails show exactly what the app draws.
 */
import { BACKGROUND_IDS, MASK_IDS, type BackgroundId, type MaskId } from '../app/sceneOptions.ts';
import { GlContext } from '../gl/GlContext.ts';
import { GlState } from '../gl/GlState.ts';
import { createTarget, type Target } from '../gl/Targets.ts';
import { createMaskTexture, createVideoTexture } from '../gl/Textures.ts';
import { createFaceState } from '../inference/poseMath.ts';
import type { FrameState } from '../passes/Pass.ts';
import { defaultPasses } from '../passes/Pipeline.ts';
import {
  THUMB_FRAMING,
  THUMB_HEAD,
  THUMB_PITCH_DEG,
  THUMB_PORTAL,
  THUMB_TWOS,
  THUMB_YAW_DEG,
  thumbnailFaceMatrix,
} from '../passes/thumbnailPose.ts';
import { TWOS_FPS } from '../passes/twos.ts';

/** Render size (square) and output size of the written PNGs. */
const RENDER = 384;
const OUT = 144;

/** A dim, generic room as the fake camera image (sunburst shows it as faint flat shapes). */
function roomCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 320;
  c.height = 240;
  const g = c.getContext('2d')!;
  const wall = g.createLinearGradient(0, 0, 0, 240);
  wall.addColorStop(0, '#8d8a84');
  wall.addColorStop(1, '#5d5a55');
  g.fillStyle = wall;
  g.fillRect(0, 0, 320, 240);
  g.fillStyle = '#b9b4aa';
  g.fillRect(30, 40, 70, 60); // window
  g.fillStyle = '#4a4540';
  g.fillRect(230, 60, 60, 150); // door
  g.fillStyle = '#3f3c38';
  g.fillRect(0, 200, 320, 40); // floor
  return c;
}

function readRgba(gl: WebGL2RenderingContext, t: Target): Uint8ClampedArray {
  const px = new Uint8Array(t.w * t.h * 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
  gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  // Flip rows (GL is bottom-up).
  const out = new Uint8ClampedArray(px.length);
  const row = t.w * 4;
  for (let y = 0; y < t.h; y++) out.set(px.subarray((t.h - 1 - y) * row, (t.h - y) * row), y * row);
  return out;
}

/** Premultiplied RGBA -> straight alpha (PNG). */
function unpremultiply(px: Uint8ClampedArray): void {
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3];
    if (a === 0 || a === 255) continue;
    for (let k = 0; k < 3; k++) px[i + k] = Math.min(255, Math.round((px[i + k] * 255) / a));
  }
}

/** Square crop (x, y, side) around the opaque pixels with a margin, so every mask fills its circle alike. */
function alphaCrop(px: Uint8ClampedArray, w: number, h: number): [number, number, number] {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (px[(y * w + x) * 4 + 3] < 24) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return [0, 0, w];
  const side = Math.max(x1 - x0, y1 - y0) * 1.16;
  return [(x0 + x1) / 2 - side / 2, (y0 + y1) / 2 - side / 2, side];
}

function toPng(px: Uint8ClampedArray, w: number, h: number, crop: [number, number, number] = [0, 0, w]): string {
  const src = document.createElement('canvas');
  src.width = w;
  src.height = h;
  src.getContext('2d')!.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  const out = document.createElement('canvas');
  out.width = OUT;
  out.height = OUT;
  const g = out.getContext('2d')!;
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  const [cx, cy, side] = crop;
  const s = OUT / side;
  g.drawImage(src, -cx * s, -cy * s, w * s, h * s);
  return out.toDataURL('image/png');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface ThumbnailSet {
  backgrounds: Partial<Record<BackgroundId, string>>;
  masks: Partial<Record<MaskId, string>>;
}

/** Renders every procedural background and every mask; data: URLs of PNGs. */
export async function renderThumbnails(): Promise<ThumbnailSet> {
  const canvas = document.createElement('canvas');
  const ctx = GlContext.create(canvas);
  if (!ctx) throw new Error('thumbnails: WebGL2 unavailable');
  ctx.setSize(RENDER, RENDER);
  const gl = ctx.gl;
  GlState.applyBaseline(gl);
  const passes = defaultPasses();
  for (const p of [passes.background, passes.mask, passes.grade]) p.init(ctx);
  for (const p of [passes.background, passes.mask, passes.grade]) p.resize(RENDER, RENDER);

  const video = createVideoTexture(gl);
  gl.bindTexture(gl.TEXTURE_2D, video);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, roomCanvas());
  gl.bindTexture(gl.TEXTURE_2D, null);
  const segMask = createMaskTexture(gl);
  const targets = { monster: createTarget(gl, RENDER, RENDER), grade: createTarget(gl, RENDER, RENDER) };
  const face = createFaceState();
  face.landmarks.fill(Number.NaN); // no live landmark offsets (mummy): the rest shape

  const frame = (background: BackgroundId, mask: MaskId): FrameState => ({
    gl,
    nowMs: (THUMB_TWOS * 1000) / TWOS_FPS,
    twos: THUMB_TWOS,
    background,
    mask,
    size: { w: RENDER, h: RENDER },
    textures: { video, mask: segMask },
    maskVersion: 0,
    personCenter: { x: THUMB_HEAD.x, y: THUMB_HEAD.y },
    head: THUMB_HEAD,
    face,
    hasSegmenter: false,
    portal: THUMB_PORTAL,
    targets,
  });

  const out: ThumbnailSet = { backgrounds: {}, masks: {} };

  for (const id of BACKGROUND_IDS) {
    if (id === 'plainRoom') continue; // the picker shows a live camera frame instead
    const f = frame(id, 'skull');
    // A few frames so the eased burst centre / portal box settle on the pose.
    for (let i = 0; i < 40; i++) passes.background.render(f);
    passes.grade.render(f);
    GlState.applyBaseline(gl);
    out.backgrounds[id] = toPng(readRgba(gl, targets.grade), RENDER, RENDER);
  }

  for (const id of MASK_IDS) {
    const fr = THUMB_FRAMING[id];
    thumbnailFaceMatrix(THUMB_YAW_DEG, THUMB_PITCH_DEG, fr.distanceCm, fr.liftCm, face.matrix, fr.shiftCm ?? 0);
    face.valid = true;
    const f = frame('sunburst', id);
    // Mesh assets load asynchronously: retry until the mask draws something.
    for (let attempt = 0; attempt < 100; attempt++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, targets.monster.fbo);
      gl.viewport(0, 0, RENDER, RENDER);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (passes.mask.enabled(f)) passes.mask.render(f);
      GlState.applyBaseline(gl);
      const px = readRgba(gl, targets.monster);
      let covered = 0;
      for (let i = 3; i < px.length; i += 4) if (px[i] > 0) covered++;
      if (covered > 1000) {
        unpremultiply(px);
        out.masks[id] = toPng(px, RENDER, RENDER, alphaCrop(px, RENDER, RENDER));
        break;
      }
      await sleep(100);
    }
  }
  return out;
}

(window as unknown as { __renderThumbnails?: typeof renderThumbnails }).__renderThumbnails = renderThumbnails;
