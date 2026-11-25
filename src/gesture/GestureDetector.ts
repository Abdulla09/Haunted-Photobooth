import type { HandResult, Landmark } from '../inference/HandTracker';
import { resolvePortalConfig } from '../portal/portalConfig';
import { countLPose, L_POSE_ENTER, L_POSE_KEEP } from './framePose';

/** The empty hand list, shared and frozen. */
export const NO_HANDS: readonly (readonly Landmark[])[] = Object.freeze([]);

/**
 * The hand list for this frame: the sample's hands when the hand model is
 * available and the sample is at most `staleMs` old, otherwise NO_HANDS.
 */
export function selectHands(
  sample: HandResult | undefined,
  nowMs: number,
  available: boolean,
  staleMs: number,
): readonly (readonly Landmark[])[] {
  return available && sample !== undefined && nowMs - sample.timestampMs <= staleMs
    ? sample.hands
    : NO_HANDS;
}

export interface FrameGestureResult {
  /** Frame_Gesture active on this update. */
  readonly active: boolean;
  /** Hands in the list classified as L_Pose (0 to n), for the Debug_Overlay. */
  readonly lPoseCount: number;
}

/**
 * Frame_Gesture hold detector. Time is injected through `nowMs`.
 *
 * - A run starts on an update with exactly two hands, both in L_Pose by the
 *   L_POSE_ENTER thresholds. While a run is going, hands are tested with the
 *   looser L_POSE_KEEP thresholds (easier to keep than to start).
 * - The gesture is active on two-L updates once the run is at least `holdMs` old.
 * - A failing update (a hand missing, an extra hand, a hand not in L) reports
 *   inactive but only ends the run once failures have lasted `dropMs`
 *   (measured from the first failing update to this one), so one or two dropped tracker
 *   frames neither reset the hold nor need a new start. `dropMs` 0 ends the
 *   run on the first failing update.
 * - An update with time going backwards (or NaN) reports inactive and
 *   restarts: a new run at its own `nowMs` if it shows two (entry) L_Poses.
 *
 * `aspect` is the hand input's width / height (see isLPose).
 */
export class GestureDetector {
  private readonly holdMs: number;
  private readonly dropMs: number;
  /** nowMs of the first update in the current run of two-L_Pose updates, or null. */
  private runStartMs: number | null = null;
  /** nowMs of the first failing update since the run's last two-L update, or null. */
  private failStartMs: number | null = null;
  private lastNowMs = -Infinity;

  constructor(holdMs: number = resolvePortalConfig().frameHoldMs, dropMs: number = resolvePortalConfig().frameDropMs) {
    this.holdMs = holdMs;
    this.dropMs = dropMs;
  }

  update(hands: readonly (readonly Landmark[])[], nowMs: number, aspect = 1): FrameGestureResult {
    const backwards = Number.isNaN(nowMs) || nowMs < this.lastNowMs;
    this.lastNowMs = nowMs;
    const keeping = this.runStartMs !== null && !backwards;
    const lPoseCount = countLPose(hands, keeping ? L_POSE_KEEP : L_POSE_ENTER, aspect);
    const twoL = hands.length === 2 && lPoseCount === 2;
    if (backwards) {
      this.runStartMs = twoL ? nowMs : null;
      this.failStartMs = null;
      return { active: false, lPoseCount };
    }
    if (!twoL) {
      if (this.runStartMs !== null) {
        if (this.failStartMs === null) this.failStartMs = nowMs;
        if (nowMs - this.failStartMs >= this.dropMs) {
          this.runStartMs = null;
          this.failStartMs = null;
        }
      }
      return { active: false, lPoseCount };
    }
    this.failStartMs = null;
    if (this.runStartMs === null) this.runStartMs = nowMs;
    return { active: nowMs - this.runStartMs >= this.holdMs, lPoseCount };
  }
}
