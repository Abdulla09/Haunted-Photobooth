import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { WASM_PATH } from './HandTracker';

export interface PoseLandmark {
  x: number;
  y: number;
  z: number;
  visibility: number;
}

export interface PoseResult {
  /** Normalized 33 landmarks of the first person (unmirrored frame), or null when nobody is visible. */
  landmarks: PoseLandmark[] | null;
  /** performance.now()-based timestamp of the sample. */
  timestampMs: number;
}

export const POSE_MODEL_PATH = '/models/pose_landmarker_lite.task';

/** Wraps the MediaPipe PoseLandmarker lite (GPU delegate, same-origin assets, no segmentation masks). */
export class PoseTracker {
  private landmarker: PoseLandmarker | null = null;
  private lastVideoTs = -1;

  async load(): Promise<void> {
    const vision = await FilesetResolver.forVisionTasks(WASM_PATH);
    this.landmarker = await PoseLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: POSE_MODEL_PATH, delegate: 'GPU' },
      runningMode: 'VIDEO',
      numPoses: 1,
      outputSegmentationMasks: false,
    });
  }

  /** Synchronous inference on the given reduced-size source. Throws on failure. */
  detect(source: HTMLCanvasElement, nowMs: number): PoseResult {
    if (!this.landmarker) throw new Error('PoseTracker not loaded');
    // MediaPipe requires strictly increasing timestamps.
    const ts = nowMs > this.lastVideoTs ? nowMs : this.lastVideoTs + 1;
    this.lastVideoTs = ts;
    const res = this.landmarker.detectForVideo(source, ts);
    const first = res.landmarks[0];
    return {
      landmarks: first ? first.map((l) => ({ x: l.x, y: l.y, z: l.z, visibility: l.visibility ?? 0 })) : null,
      timestampMs: nowMs,
    };
  }

  dispose(): void {
    this.landmarker?.close();
    this.landmarker = null;
  }
}
