import type { HandResult, Landmark } from '../inference/HandTracker';
import { resolvePortalConfig } from '../portal/portalConfig';
import { countLPose } from './framePose';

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
 * Frame_Gesture hold detector. Time is injected through `nowMs`. The gesture
 * is active once exactly two hands, both in L_Pose, have been seen on every
 * update for at least `holdMs`, measured from the first update of the current
 * run. Any other update clears the run. An update with time going backwards
 * (or NaN) reports inactive; if it shows two L_Poses it starts a new run at
 * its own `nowMs`.
 */
export class GestureDetector {
  private readonly holdMs: number;
  /** nowMs of the first update in the current run of two-L_Pose updates, or null. */
  private runStartMs: number | null = null;
  private lastNowMs = -Infinity;

  constructor(holdMs: number = resolvePortalConfig().frameHoldMs) {
    this.holdMs = holdMs;
  }

  update(hands: readonly (readonly Landmark[])[], nowMs: number): FrameGestureResult {
    const lPoseCount = countLPose(hands);
    const twoL = hands.length === 2 && lPoseCount === 2;
    const backwards = Number.isNaN(nowMs) || nowMs < this.lastNowMs;
    this.lastNowMs = nowMs;
    if (backwards) {
      this.runStartMs = twoL ? nowMs : null;
      return { active: false, lPoseCount };
    }
    if (!twoL) {
      this.runStartMs = null;
      return { active: false, lPoseCount };
    }
    if (this.runStartMs === null) this.runStartMs = nowMs;
    return { active: nowMs - this.runStartMs >= this.holdMs, lPoseCount };
  }
}
