import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { CONFIG } from '../app/config.ts';
import { primaryHandIndex } from '../gesture/primaryHand.ts';

/** Hands tracked per frame (one glove each). */
export const NUM_HANDS = 2;

export interface Landmark {
  x: number;
  y: number;
  z: number;
}

export interface HandResult {
  /**
   * Normalized landmarks (unmirrored frame) of the gesture hand, or null when
   * no hand is visible: the hand with the highest handedness score, ties to
   * the first result (primaryHandIndex). Gestures use only this hand.
   */
  landmarks: Landmark[] | null;
  /** All tracked hands (up to NUM_HANDS), in tracker order; the gloves use these. */
  hands: Landmark[][];
  /** performance.now()-based timestamp of the sample. */
  timestampMs: number;
}

export const WASM_PATH = `${import.meta.env.BASE_URL}mediapipe/wasm`;
export const HAND_MODEL_PATH = `${import.meta.env.BASE_URL}models/hand_landmarker.task`;

/** Wraps the MediaPipe HandLandmarker (GPU delegate, same-origin assets). */
export class HandTracker {
  private landmarker: HandLandmarker | null = null;
  private lastVideoTs = -1;

  /** GPU delegate first; if it cannot be created, the CPU (WASM) delegate. */
  async load(): Promise<void> {
    const vision = await FilesetResolver.forVisionTasks(WASM_PATH);
    const common = {
      runningMode: 'VIDEO' as const,
      numHands: NUM_HANDS,
      minHandDetectionConfidence: CONFIG.HAND_MIN_DETECTION_CONFIDENCE,
      minHandPresenceConfidence: CONFIG.HAND_MIN_PRESENCE_CONFIDENCE,
      minTrackingConfidence: CONFIG.HAND_MIN_TRACKING_CONFIDENCE,
    };
    try {
      this.landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: HAND_MODEL_PATH, delegate: 'GPU' },
        ...common,
      });
    } catch (err) {
      console.warn('Hand tracker GPU delegate unavailable, using CPU', err);
      this.landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: HAND_MODEL_PATH, delegate: 'CPU' },
        ...common,
      });
    }
  }

  /** Synchronous inference on the given reduced-size source. Throws on failure. */
  detect(source: HTMLCanvasElement, nowMs: number): HandResult {
    if (!this.landmarker) throw new Error('HandTracker not loaded');
    // MediaPipe requires strictly increasing timestamps.
    const ts = nowMs > this.lastVideoTs ? nowMs : this.lastVideoTs + 1;
    this.lastVideoTs = ts;
    const res = this.landmarker.detectForVideo(source, ts);
    const hands = res.landmarks.slice(0, NUM_HANDS).map((h) => h.map((l) => ({ x: l.x, y: l.y, z: l.z })));
    const handed = res.handedness ?? res.handednesses ?? [];
    const primary = primaryHandIndex(hands.length, hands.map((_h, i) => handed[i]?.[0]?.score));
    return {
      landmarks: primary >= 0 ? hands[primary] : null,
      hands,
      timestampMs: nowMs,
    };
  }

  dispose(): void {
    this.landmarker?.close();
    this.landmarker = null;
  }
}
