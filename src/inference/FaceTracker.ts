import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import { WASM_PATH, type Landmark } from './HandTracker';
import { BLEND_NAMES, createBlend, type BlendName, type FaceBlend } from './poseMath';

export interface FaceResult {
  /** Normalized 478 landmarks (x, y, z) of the first face (unmirrored frame), or null when no face is visible. */
  landmarks: Landmark[] | null;
  /**
   * Facial transformation matrix, column-major Float32Array(16), mapping the
   * canonical face model (cm) into MediaPipe's metric camera space for the
   * unmirrored frame. Null when no face is visible.
   */
  matrix: Float32Array | null;
  /** Selected blendshape scores 0..1 (0 when unavailable). */
  blend: FaceBlend;
  /** performance.now()-based timestamp of the sample. */
  timestampMs: number;
}

export const FACE_MODEL_PATH = `${import.meta.env.BASE_URL}models/face_landmarker.task`;

const WANTED = new Set<string>(BLEND_NAMES);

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
      outputFacialTransformationMatrixes: true,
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
    const blend = createBlend();
    const cats = res.faceBlendshapes?.[0]?.categories;
    if (cats) {
      for (const c of cats) {
        if (WANTED.has(c.categoryName)) blend[c.categoryName as BlendName] = c.score;
      }
    }
    const m = res.facialTransformationMatrixes?.[0];
    const matrix = first && m && m.data.length >= 16 ? new Float32Array(m.data.slice(0, 16)) : null;
    return {
      landmarks: first ? first.map((l) => ({ x: l.x, y: l.y, z: l.z })) : null,
      matrix,
      blend,
      timestampMs: nowMs,
    };
  }

  dispose(): void {
    this.landmarker?.close();
    this.landmarker = null;
  }
}
