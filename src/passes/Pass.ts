import type { GlContext } from '../gl/GlContext.ts';
import type { Target } from '../gl/Targets.ts';
import type { FaceState } from '../inference/poseMath.ts';
import type { PortalView } from '../portal/PortalController.ts';

export type Mode = 'normal' | 'transitioning' | 'monster';

/** Shatter timeline snapshot (progress values in 0..1, evaluated at stepped time). */
export interface TransitionSnapshot {
  crack: number;
  separate: number;
}

export interface FrameState {
  gl: WebGL2RenderingContext;
  nowMs: number;
  step: number;
  stepTimeSec: number;
  /** 12 fps frame index (twosIndex(nowMs)); seeds the film grade. */
  twos: number;
  mode: Mode;
  /**
   * Monster_Mode background: true = the bright yellow comic background
   * (sunburst behind the head, bold halftone, faint room shapes); false = the plain mirrored camera
   * image (the shared print grade still runs over it).
   */
  backgroundEffect: boolean;
  burstStartMs: number | null;
  size: { w: number; h: number };
  textures: { video: WebGLTexture; mask: WebGLTexture };
  maskVersion: number;
  personCenter: { x: number; y: number };
  /** Smoothed head pose (personCenter convention; see faceMath.HeadPose). valid = false when no face. */
  head: { valid: boolean; x: number; y: number; size: number; roll: number; yaw: number; jaw: number };
  /**
   * Smoothed face data (see inference/poseMath for the conventions): 478
   * mirrored landmarks, the mirrored facial transformation matrix
   * S * M * S (S = diag(-1, 1, 1, 1), column-major, cm) and blendshapes.
   * Buffers are reused across frames; do not keep references past the frame.
   */
  face: FaceState;
  hasSegmenter: boolean;
  transition: { progress: TransitionSnapshot; origin: { x: number; y: number } } | null;
  /** Portal state for this display frame (Screen_Space quad, unscaled). */
  portal: PortalView;
  /** monster: comic scene; grade: print-graded monster image (what is presented); normal: feed for the shatter. */
  targets: { monster: Target; grade: Target; normal: Target };
}

export interface RenderPass {
  readonly name: string;
  init(ctx: GlContext): void;
  enabled(frame: FrameState): boolean;
  /** Writes only to the target it was told to. */
  render(frame: FrameState): void;
  resize(w: number, h: number): void;
  dispose(): void;
}
