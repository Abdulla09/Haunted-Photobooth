import type { BackgroundId, MaskId } from '../app/sceneOptions.ts';
import type { GlContext } from '../gl/GlContext.ts';
import type { Target } from '../gl/Targets.ts';
import type { FaceState } from '../inference/poseMath.ts';
import type { PortalView } from '../portal/PortalController.ts';

export interface FrameState {
  gl: WebGL2RenderingContext;
  nowMs: number;
  /** 12 fps frame index (twosIndex(nowMs)); seeds the film grade. */
  twos: number;
  /**
   * Comic background inside the portal (background picker / B key). 'sunburst' =
   * the bright yellow comic panel; 'plainRoom' = the plain mirrored camera image
   * (the shared print grade still runs over it). See ComicBackgroundPass.
   */
  background: BackgroundId;
  /** Head mask inside the portal (mask picker / M key). See MaskSelectPass. */
  mask: MaskId;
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
  /** Portal state for this display frame (Screen_Space quad, unscaled). */
  portal: PortalView;
  /** monster: comic scene; grade: print-graded comic image (shown inside the portal). */
  targets: { monster: Target; grade: Target };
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
