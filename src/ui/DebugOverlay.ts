import type { GestureClass } from '../gesture/classify';
import type { HeadPose } from '../inference/faceMath';
import type { HandResult } from '../inference/HandTracker';
import type { BodyState, FaceState, JointName } from '../inference/poseMath';
import type { MaskResult } from '../inference/Segmenter';
import type { ModeState } from '../mode/ModeController';
import { PALETTE_HEX } from '../app/palette';

/** Hand skeleton connections over the 21 MediaPipe landmarks. */
export const HAND_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

/** Body skeleton over the tracked joints (screen-left / screen-right). */
export const BODY_CONNECTIONS: ReadonlyArray<readonly [JointName, JointName]> = [
  ['shoulderL', 'shoulderR'],
  ['shoulderL', 'elbowL'],
  ['elbowL', 'wristL'],
  ['shoulderR', 'elbowR'],
  ['elbowR', 'wristR'],
  ['shoulderL', 'hipL'],
  ['shoulderR', 'hipR'],
  ['hipL', 'hipR'],
];

/** MediaPipe's face-geometry camera: vertical FOV 63 degrees, principal point at the centre. */
const FACE_CAM_FOCAL = 1 / Math.tan(((63 * Math.PI) / 180) / 2);
const AXIS_LEN_CM = 6;

export interface DebugFrame {
  nowMs: number;
  hand: HandResult | undefined;
  mask: MaskResult | undefined;
  maskVersion: number;
  gesture: GestureClass;
  mode: ModeState;
  handMs: number;
  segMs: number;
  faceMs: number;
  poseMs: number;
  /** Smoothed head pose (normalized, mirrored x, y down). */
  head: HeadPose;
  /** Smoothed face state (mirrored matrix). */
  face: FaceState;
  /** Smoothed body joints (mirrored, y down). */
  body: BodyState;
}

/**
 * Debug_Overlay: a separate 2D canvas plus a stats block, layered above the
 * Output_Canvas (never recorded). Hidden at start; toggled with `toggle()`.
 */
export class DebugOverlay {
  private readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D;
  private readonly stats = document.createElement('pre');
  private readonly maskCanvas = document.createElement('canvas');
  private readonly maskCtx: CanvasRenderingContext2D;
  private _visible = false;
  private maskDrawnVersion = -1;

  private frames = 0;
  private fpsWindowStart = 0;
  private fps = 0;

  private readonly outputCanvas: HTMLCanvasElement;

  constructor(container: HTMLElement, outputCanvas: HTMLCanvasElement) {
    this.outputCanvas = outputCanvas;
    const ctx = this.canvas.getContext('2d');
    const mctx = this.maskCanvas.getContext('2d');
    if (!ctx || !mctx) throw new Error('2D canvas unavailable for debug overlay');
    this.ctx = ctx;
    this.maskCtx = mctx;
    this.canvas.className = 'debug-canvas';
    this.stats.className = 'debug-stats';
    this.canvas.hidden = true;
    this.stats.hidden = true;
    container.append(this.canvas, this.stats);
  }

  get visible(): boolean {
    return this._visible;
  }

  setVisible(v: boolean): void {
    this._visible = v;
    this.canvas.hidden = !v;
    this.stats.hidden = !v;
    if (!v) this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  toggle(): void {
    this.setVisible(!this._visible);
  }

  /** Call once per rendered frame. Cheap when hidden. */
  update(f: DebugFrame): void {
    this.frames++;
    if (this.fpsWindowStart === 0) this.fpsWindowStart = f.nowMs;
    const elapsed = f.nowMs - this.fpsWindowStart;
    if (elapsed >= 1000) {
      this.fps = (this.frames * 1000) / elapsed;
      this.frames = 0;
      this.fpsWindowStart = f.nowMs;
      if (this._visible) this.writeStats(f);
    }
    if (!this._visible) return;
    this.syncCanvas();
    this.draw(f);
  }

  private writeStats(f: DebugFrame): void {
    this.stats.textContent =
      `FPS ${this.fps.toFixed(1)}\n` +
      `Gesture ${f.gesture}\n` +
      `Mode ${f.mode}\n` +
      `Hand ${f.handMs.toFixed(1)} ms\n` +
      `Seg ${f.segMs.toFixed(1)} ms\n` +
      `Face ${f.faceMs.toFixed(1)} ms\n` +
      `Pose ${f.poseMs.toFixed(1)} ms`;
  }

  private syncCanvas(): void {
    const o = this.outputCanvas;
    if (this.canvas.width !== o.width || this.canvas.height !== o.height) {
      this.canvas.width = o.width;
      this.canvas.height = o.height;
    }
    const r = o.getBoundingClientRect();
    const s = this.canvas.style;
    s.left = `${r.left}px`;
    s.top = `${r.top}px`;
    s.width = `${r.width}px`;
    s.height = `${r.height}px`;
  }

  private draw(f: DebugFrame): void {
    const { ctx, canvas } = this;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    if (f.mask) {
      this.drawMask(f.mask, f.maskVersion);
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.translate(w, 0);
      ctx.scale(-1, 1); // mask is unmirrored; the feed is mirrored
      ctx.drawImage(this.maskCanvas, 0, 0, w, h);
      ctx.restore();
    }

    const lm = f.hand?.landmarks;
    if (lm && lm.length >= 21) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = PALETTE_HEX.mist;
      ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        ctx.moveTo((1 - lm[a].x) * w, lm[a].y * h);
        ctx.lineTo((1 - lm[b].x) * w, lm[b].y * h);
      }
      ctx.stroke();
      ctx.fillStyle = PALETTE_HEX.light;
      for (const p of lm) {
        ctx.beginPath();
        ctx.arc((1 - p.x) * w, p.y * h, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (f.head.valid) this.drawHead(f.head, w, h);
    if (f.body.valid) this.drawBody(f.body, w, h);
    if (f.face.valid) this.drawFaceAxes(f.face.matrix, w, h);
  }

  /** Shoulders, elbows, wrists and hips; opacity follows visibility. */
  private drawBody(body: BodyState, w: number, h: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.lineWidth = 3;
    ctx.strokeStyle = PALETTE_HEX.bone;
    for (const [a, b] of BODY_CONNECTIONS) {
      const pa = body[a];
      const pb = body[b];
      ctx.globalAlpha = Math.max(0.15, Math.min(pa.vis, pb.vis));
      ctx.beginPath();
      ctx.moveTo(pa.x * w, pa.y * h);
      ctx.lineTo(pb.x * w, pb.y * h);
      ctx.stroke();
    }
    ctx.fillStyle = PALETTE_HEX.light;
    for (const [a, b] of BODY_CONNECTIONS) {
      for (const p of [body[a], body[b]]) {
        ctx.globalAlpha = Math.max(0.15, p.vis);
        ctx.beginPath();
        ctx.arc(p.x * w, p.y * h, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  /** Projects the mirrored face matrix's origin and X / Y / Z axes with MediaPipe's camera. */
  private drawFaceAxes(m: Float32Array, w: number, h: number): void {
    const { ctx } = this;
    const aspect = w / h;
    const project = (x: number, y: number, z: number): [number, number] | null => {
      const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
      const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
      const cz = m[2] * x + m[6] * y + m[10] * z + m[14];
      if (cz > -1e-3) return null; // behind the camera
      const nx = (cx / -cz) * (FACE_CAM_FOCAL / aspect);
      const ny = (cy / -cz) * FACE_CAM_FOCAL;
      return [(nx * 0.5 + 0.5) * w, (0.5 - ny * 0.5) * h];
    };
    const o = project(0, 0, 0);
    if (!o) return;
    const axes: Array<[number, number, number, string, number[]]> = [
      [AXIS_LEN_CM, 0, 0, PALETTE_HEX.light, []],
      [0, AXIS_LEN_CM, 0, PALETTE_HEX.mist, [6, 4]],
      [0, 0, AXIS_LEN_CM, PALETTE_HEX.ash, [2, 4]],
    ];
    ctx.save();
    ctx.lineWidth = 3;
    for (const [x, y, z, color, dash] of axes) {
      const p = project(x, y, z);
      if (!p) continue;
      ctx.strokeStyle = color;
      ctx.setLineDash(dash);
      ctx.beginPath();
      ctx.moveTo(o[0], o[1]);
      ctx.lineTo(p[0], p[1]);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Face centre dot, a size box rotated by roll, and the roll line (eye-line direction). */
  private drawHead(head: HeadPose, w: number, h: number): void {
    const { ctx } = this;
    const cx = head.x * w;
    const cy = head.y * h;
    const side = head.size * h; // size is in frame-height units
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-head.roll); // roll is CCW with y up; canvas rotates CW with y down
    ctx.lineWidth = 2;
    ctx.strokeStyle = PALETTE_HEX.bone;
    ctx.strokeRect(-side / 2, -side / 2, side, side);
    ctx.strokeStyle = PALETTE_HEX.light;
    ctx.beginPath();
    ctx.moveTo(-side * 0.6, 0);
    ctx.lineTo(side * 0.6, 0);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = PALETTE_HEX.light;
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawMask(mask: MaskResult, version: number): void {
    if (version === this.maskDrawnVersion) return;
    this.maskDrawnVersion = version;
    const mc = this.maskCanvas;
    if (mc.width !== mask.width || mc.height !== mask.height) {
      mc.width = mask.width;
      mc.height = mask.height;
    }
    const img = this.maskCtx.createImageData(mask.width, mask.height);
    const d = img.data;
    for (let i = 0; i < mask.data.length; i++) {
      const o = i * 4;
      // mist #C9CACD
      d[o] = 0xc9;
      d[o + 1] = 0xca;
      d[o + 2] = 0xcd;
      d[o + 3] = mask.data[i] >= 128 ? 255 : 0;
    }
    this.maskCtx.putImageData(img, 0, 0);
  }
}
