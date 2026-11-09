import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import { WASM_PATH, type Landmark } from './HandTracker';

export interface FaceResult {
  /** Normalized 478 landmarks of the first face (unmirrored frame), or null when no face is visible. */
  landmarks: Landmark[] | null;
  /** `jawOpen` blendshape score (0..1), 0 when unavailable. */
  jawOpen: number;
  /** performance.now()-based timestamp of the sample. */
  timestampMs: number;
}

export const FACE_MODEL_PATH = '/models/face_landmarker.task';

/** Wraps the MediaPipe FaceLandmarker (GPU delegate, same-origin assets). */
export class FaceTracker {
  private landmarker: FaceLandmarker | null = null;
  private lastVideoTs = -1;

  async load(): Promise<void> {
    const vision = await FilesetResolver.forVisionTasks(WASM_PATH);
    this.landmarker = await FaceLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: FACE_MODEL_PATH, delegate: 'GPU' },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFaceBlendshapes: true,
    });
  }

  /** Synchronous inference on the given reduced-size source. Throws on failure. */
  detect(source: HTMLCanvasElement, nowMs: number): FaceResult {
    if (!this.landmarker) throw new Error('FaceTracker not loaded');
    // MediaPipe requires strictly increasing timestamps.
    const ts = nowMs > this.lastVideoTs ? nowMs : this.lastVideoTs + 1;
    this.lastVideoTs = ts;
    const res = this.landmarker.detectForVideo(source, ts);
    const first = res.faceLandmarks[0];
    let jawOpen = 0;
    const cats = res.faceBlendshapes?.[0]?.categories;
    if (cats) {
      for (const c of cats) {
        if (c.categoryName === 'jawOpen') {
          jawOpen = c.score;
          break;
        }
      }
    }
    return {
      landmarks: first ? first.map((l) => ({ x: l.x, y: l.y, z: l.z })) : null,
      jawOpen,
      timestampMs: nowMs,
    };
  }

  dispose(): void {
    this.landmarker?.close();
    this.landmarker = null;
  }
}
