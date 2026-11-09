import type { GlContext } from '../gl/GlContext.ts';
import type { Target } from '../gl/Targets.ts';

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
  mode: Mode;
  burstStartMs: number | null;
  size: { w: number; h: number };
  textures: { video: WebGLTexture; mask: WebGLTexture };
  maskVersion: number;
  personCenter: { x: number; y: number };
  /** Smoothed head pose (personCenter convention; see faceMath.HeadPose). valid = false when no face. */
  head: { valid: boolean; x: number; y: number; size: number; roll: number; yaw: number; jaw: number };
  hasSegmenter: boolean;
  transition: { progress: TransitionSnapshot; origin: { x: number; y: number } } | null;
  targets: { monster: Target; normal: Target };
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
