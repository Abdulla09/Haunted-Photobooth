import { CONFIG } from '../app/config';
import type { LatestSlot } from '../app/LatestSlot';
import { FaceTracker, type FaceResult } from './FaceTracker';
import { HandTracker, type HandResult } from './HandTracker';
import { PoseTracker, type PoseResult } from './PoseTracker';
import { Segmenter, type MaskResult } from './Segmenter';
import { pickSlot, type SlotCandidate, type SlotModel } from './slotPick';

const HAND_INPUT_WIDTH = 320;
const FACE_INPUT_WIDTH = 320;
/**
 * Slightly under one 30 fps camera frame, so the requestVideoFrameCallback
 * wait lands on the next frame (~30 ticks/s) instead of skipping one.
 */
const BASE_TICK_MS = 30;
const MAX_TICK_MS = 100;
const MAX_CONSECUTIVE_FAILURES = 3;
const EMA_ALPHA = 0.2;
const STALL_FALLBACK_MS = 250;

export type InferenceModel = 'hands' | 'segmenter' | 'face' | 'pose';

export interface InferenceStats {
  lastTickMs: number;
  handMs: number;
  segMs: number;
  faceMs: number;
  poseMs: number;
  handHz: number;
  maskHz: number;
  faceHz: number;
  poseHz: number;
}

export interface InferenceSchedulerOptions {
  video: HTMLVideoElement;
  handSlot: LatestSlot<HandResult>;
  maskSlot: LatestSlot<MaskResult>;
  faceSlot: LatestSlot<FaceResult>;
  poseSlot: LatestSlot<PoseResult>;
  /** Called when a model fails to load or is disabled after repeated failures. */
  onModelUnavailable?: (model: InferenceModel) => void;
}

type VideoWithRvfc = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: () => void) => number;
  cancelVideoFrameCallback?: (id: number) => void;
};

/**
 * Decoupled inference loop. Time-slices the synchronous MediaPipe calls: hand
 * tracking every tick, then, in its own slice, at most ONE of segmentation,
 * face landmarks or pose (so a tick never runs more than two heavy models).
 * The slot goes to the model most overdue against its target interval
 * (mask 100 ms, face 100 ms, pose 110 ms; see slotPick). At ~30 ticks/s that
 * is a mask / face / pose rotation at ~10 / 10 / 9 Hz. The tick period grows
 * with the measured cost (EMA), and all rates degrade together under load.
 * The render loop never calls or awaits it.
 */
export class InferenceScheduler {
  hasHands = false;
  hasSegmenter = false;
  hasFace = false;
  hasPose = false;
  readonly stats: InferenceStats = {
    lastTickMs: 0,
    handMs: 0,
    segMs: 0,
    faceMs: 0,
    poseMs: 0,
    handHz: 0,
    maskHz: 0,
    faceHz: 0,
    poseHz: 0,
  };

  private readonly video: VideoWithRvfc;
  private readonly handSlot: LatestSlot<HandResult>;
  private readonly maskSlot: LatestSlot<MaskResult>;
  private readonly faceSlot: LatestSlot<FaceResult>;
  private readonly poseSlot: LatestSlot<PoseResult>;
  private readonly onModelUnavailable?: (model: InferenceModel) => void;

  private readonly hands = new HandTracker();
  private readonly segmenter = new Segmenter();
  private readonly face = new FaceTracker();
  private readonly pose = new PoseTracker();
  private readonly handCanvas = document.createElement('canvas');
  private readonly segCanvas = document.createElement('canvas');
  /** Shared by face and pose; they never run in the same tick. */
  private readonly faceCanvas = document.createElement('canvas');
  private readonly handCtx: CanvasRenderingContext2D;
  private readonly segCtx: CanvasRenderingContext2D;
  private readonly faceCtx: CanvasRenderingContext2D;

  private running = false;
  private timer: number | undefined;
  private fallbackTimer: number | undefined;
  private rvfcId: number | undefined;
  private handFailures = 0;
  private segFailures = 0;
  private faceFailures = 0;
  private poseFailures = 0;
  private lastMaskAt = 0;
  private lastHandAt = 0;
  private lastFaceAt = 0;
  private lastPoseAt = 0;
  private lastTickStart = 0;
  private tickPeriodEma = BASE_TICK_MS;
  private handCostEma = 0;
  private segCostEma = 0;
  private faceCostEma = 0;
  private poseCostEma = 0;
  private readonly candidates: SlotCandidate[] = [
    { model: 'mask', available: false, lastRunMs: 0 },
    { model: 'face', available: false, lastRunMs: 0 },
    { model: 'pose', available: false, lastRunMs: 0 },
  ];

  constructor(opts: InferenceSchedulerOptions) {
    this.video = opts.video as VideoWithRvfc;
    this.handSlot = opts.handSlot;
    this.maskSlot = opts.maskSlot;
    this.faceSlot = opts.faceSlot;
    this.poseSlot = opts.poseSlot;
    this.onModelUnavailable = opts.onModelUnavailable;
    this.segCanvas.width = CONFIG.MASK_SIZE;
    this.segCanvas.height = CONFIG.MASK_SIZE;
    this.handCanvas.width = HAND_INPUT_WIDTH;
    this.handCanvas.height = Math.round((HAND_INPUT_WIDTH * 9) / 16);
    this.faceCanvas.width = FACE_INPUT_WIDTH;
    this.faceCanvas.height = Math.round((FACE_INPUT_WIDTH * 9) / 16);
    const hc = this.handCanvas.getContext('2d', { willReadFrequently: false });
    const sc = this.segCanvas.getContext('2d', { willReadFrequently: false });
    const fc = this.faceCanvas.getContext('2d', { willReadFrequently: false });
    if (!hc || !sc || !fc) throw new Error('2D canvas unavailable for inference input');
    this.handCtx = hc;
    this.segCtx = sc;
    this.faceCtx = fc;
  }

  /** Loads all models independently; a failure clears only that model's flag. Never rejects. */
  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    await Promise.all([this.loadHands(), this.loadSegmenter(), this.loadFace(), this.loadPose()]);
    if (!this.running) return;
    if (!this.anyModel()) return;
    this.schedule(0);
  }

  stop(): void {
    this.running = false;
    this.clearPending();
    this.hands.dispose();
    this.segmenter.dispose();
    this.face.dispose();
    this.pose.dispose();
    this.hasHands = false;
    this.hasSegmenter = false;
    this.hasFace = false;
    this.hasPose = false;
  }

  private anyModel(): boolean {
    return this.hasHands || this.hasSegmenter || this.hasFace || this.hasPose;
  }

  private async loadHands(): Promise<void> {
    try {
      await this.hands.load();
      this.hasHands = true;
    } catch (err) {
      console.warn('Hand tracker failed to load', err);
      this.hasHands = false;
      this.onModelUnavailable?.('hands');
    }
  }

  private async loadSegmenter(): Promise<void> {
    try {
      await this.segmenter.load();
      this.hasSegmenter = true;
    } catch (err) {
      console.warn('Segmenter failed to load', err);
      this.hasSegmenter = false;
      this.onModelUnavailable?.('segmenter');
    }
  }

  private async loadFace(): Promise<void> {
    try {
      await this.face.load();
      this.hasFace = true;
    } catch (err) {
      console.warn('Face tracker failed to load', err);
      this.hasFace = false;
      this.onModelUnavailable?.('face');
    }
  }

  private async loadPose(): Promise<void> {
    try {
      await this.pose.load();
      this.hasPose = true;
    } catch (err) {
      console.warn('Pose tracker failed to load', err);
      this.hasPose = false;
      this.onModelUnavailable?.('pose');
    }
  }

  private clearPending(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    if (this.fallbackTimer !== undefined) clearTimeout(this.fallbackTimer);
    if (this.rvfcId !== undefined) this.video.cancelVideoFrameCallback?.(this.rvfcId);
    this.timer = this.fallbackTimer = this.rvfcId = undefined;
  }

  private tickInterval(): number {
    // Grow the tick period when the per-tick work eats too much of the budget.
    // Each tick runs hands plus at most one slot model; budget for the costliest.
    let slotMax = 0;
    if (this.hasSegmenter) slotMax = Math.max(slotMax, this.segCostEma);
    if (this.hasFace) slotMax = Math.max(slotMax, this.faceCostEma);
    if (this.hasPose) slotMax = Math.max(slotMax, this.poseCostEma);
    const cost = this.handCostEma + slotMax;
    return Math.min(MAX_TICK_MS, Math.max(BASE_TICK_MS, cost * 1.5));
  }

  /** Waits `delay`, then for a fresh video frame (when supported), then ticks. */
  private schedule(delay: number): void {
    if (!this.running) return;
    this.timer = window.setTimeout(() => {
      this.timer = undefined;
      if (!this.running) return;
      let fired = false;
      const go = (): void => {
        if (fired) return;
        fired = true;
        if (this.fallbackTimer !== undefined) clearTimeout(this.fallbackTimer);
        this.fallbackTimer = this.rvfcId = undefined;
        void this.tick();
      };
      if (this.video.requestVideoFrameCallback) {
        this.rvfcId = this.video.requestVideoFrameCallback(go);
        // Paused or stalled video never fires rVFC; keep ticking anyway.
        this.fallbackTimer = window.setTimeout(go, STALL_FALLBACK_MS);
      } else {
        go();
      }
    }, delay);
  }

  private pickSlotModel(now: number): SlotModel | null {
    const [m, f, p] = this.candidates;
    m.available = this.hasSegmenter;
    m.lastRunMs = this.lastMaskAt;
    f.available = this.hasFace;
    f.lastRunMs = this.lastFaceAt;
    p.available = this.hasPose;
    p.lastRunMs = this.lastPoseAt;
    return pickSlot(this.candidates, now, this.tickPeriodEma);
  }

  private async tick(): Promise<void> {
    if (!this.running) return;
    const t0 = performance.now();
    if (this.lastTickStart) {
      const period = Math.min(MAX_TICK_MS * 2, t0 - this.lastTickStart);
      this.tickPeriodEma += EMA_ALPHA * (period - this.tickPeriodEma);
    }
    this.lastTickStart = t0;

    if (this.video.readyState >= 2 && this.video.videoWidth > 0) {
      if (this.hasHands) this.runHands(t0);
      const slot = this.pickSlotModel(t0);
      if (slot) {
        // Separate slice: let the event loop breathe between the blocking calls.
        await new Promise<void>((r) => setTimeout(r, 0));
        if (!this.running) return;
        const now = performance.now();
        if (slot === 'mask') this.runSegmenter(now);
        else if (slot === 'face') this.runFace(now);
        else this.runPose(now);
      }
    }

    const end = performance.now();
    this.stats.lastTickMs = end - t0;
    if (!this.anyModel()) return; // all disabled: stop ticking
    this.schedule(Math.max(0, this.tickInterval() - (end - t0)));
  }

  private runHands(now: number): void {
    const v = this.video;
    this.handCanvas.height = Math.max(1, Math.round((HAND_INPUT_WIDTH * v.videoHeight) / v.videoWidth));
    const t = performance.now();
    try {
      // Unmirrored: the gesture layer mirrors positions itself.
      this.handCtx.drawImage(v, 0, 0, this.handCanvas.width, this.handCanvas.height);
      const res = this.hands.detect(this.handCanvas, now);
      this.handSlot.publish(res);
      this.handFailures = 0;
    } catch (err) {
      if (++this.handFailures >= MAX_CONSECUTIVE_FAILURES) {
        console.warn('Hand tracker disabled after repeated failures', err);
        this.hasHands = false;
        this.hands.dispose();
        this.onModelUnavailable?.('hands');
      }
    }
    const cost = performance.now() - t;
    this.handCostEma = this.handCostEma ? this.handCostEma + EMA_ALPHA * (cost - this.handCostEma) : cost;
    this.stats.handMs = this.handCostEma;
    if (this.lastHandAt) this.stats.handHz = 1000 / Math.max(1, now - this.lastHandAt);
    this.lastHandAt = now;
  }

  private runSegmenter(now: number): void {
    const t = performance.now();
    try {
      this.segCtx.drawImage(this.video, 0, 0, CONFIG.MASK_SIZE, CONFIG.MASK_SIZE);
      const res = this.segmenter.segment(this.segCanvas, now);
      if (res) this.maskSlot.publish(res);
      this.segFailures = 0;
    } catch (err) {
      if (++this.segFailures >= MAX_CONSECUTIVE_FAILURES) {
        console.warn('Segmenter disabled after repeated failures', err);
        this.hasSegmenter = false;
        this.segmenter.dispose();
        this.onModelUnavailable?.('segmenter');
      }
    }
    const cost = performance.now() - t;
    this.segCostEma = this.segCostEma ? this.segCostEma + EMA_ALPHA * (cost - this.segCostEma) : cost;
    this.stats.segMs = this.segCostEma;
    if (this.lastMaskAt) this.stats.maskHz = 1000 / Math.max(1, now - this.lastMaskAt);
    this.lastMaskAt = now;
  }

  /** Draws the unmirrored video into the shared 320 px face/pose input canvas. */
  private drawFaceInput(): void {
    const v = this.video;
    const h = Math.max(1, Math.round((FACE_INPUT_WIDTH * v.videoHeight) / v.videoWidth));
    if (this.faceCanvas.height !== h) this.faceCanvas.height = h;
    this.faceCtx.drawImage(v, 0, 0, this.faceCanvas.width, this.faceCanvas.height);
  }

  private runFace(now: number): void {
    const t = performance.now();
    try {
      // Unmirrored: faceMath / poseMath mirror positions themselves.
      this.drawFaceInput();
      const res = this.face.detect(this.faceCanvas, now);
      this.faceSlot.publish(res);
      this.faceFailures = 0;
    } catch (err) {
      if (++this.faceFailures >= MAX_CONSECUTIVE_FAILURES) {
        console.warn('Face tracker disabled after repeated failures', err);
        this.hasFace = false;
        this.face.dispose();
        this.onModelUnavailable?.('face');
      }
    }
    const cost = performance.now() - t;
    this.faceCostEma = this.faceCostEma ? this.faceCostEma + EMA_ALPHA * (cost - this.faceCostEma) : cost;
    this.stats.faceMs = this.faceCostEma;
    if (this.lastFaceAt) this.stats.faceHz = 1000 / Math.max(1, now - this.lastFaceAt);
    this.lastFaceAt = now;
  }

  private runPose(now: number): void {
    const t = performance.now();
    try {
      this.drawFaceInput();
      const res = this.pose.detect(this.faceCanvas, now);
      this.poseSlot.publish(res);
      this.poseFailures = 0;
    } catch (err) {
      if (++this.poseFailures >= MAX_CONSECUTIVE_FAILURES) {
        console.warn('Pose tracker disabled after repeated failures', err);
        this.hasPose = false;
        this.pose.dispose();
        this.onModelUnavailable?.('pose');
      }
    }
    const cost = performance.now() - t;
    this.poseCostEma = this.poseCostEma ? this.poseCostEma + EMA_ALPHA * (cost - this.poseCostEma) : cost;
    this.stats.poseMs = this.poseCostEma;
    if (this.lastPoseAt) this.stats.poseHz = 1000 / Math.max(1, now - this.lastPoseAt);
    this.lastPoseAt = now;
  }
}
