import type { Landmark } from '../inference/HandTracker.ts';

/** Landmarks read by the classifier (Requirement 2.6). */
export const L_POSE_LANDMARKS = [0, 3, 4, 6, 8, 10, 12, 14, 16, 17, 18, 20] as const;

const WRIST = 0;
const THUMB_IP = 3;
const THUMB_TIP = 4;
const INDEX_PIP = 6;
const INDEX_TIP = 8;
const PINKY_MCP = 17;
const CURLED_TIPS = [12, 16, 20] as const;
const CURLED_PIPS = [10, 14, 18] as const;

/**
 * Thresholds of the L_Pose test. Each finger compares its tip's distance to
 * an anchor with its PIP's (thumb: IP) distance; the ratio is tip / PIP.
 */
export interface LPoseThresholds {
  /** Index extended: tip / PIP distance to the wrist strictly above this. */
  readonly indexMin: number;
  /** A middle / ring / pinky finger counts as curled when tip / PIP to the wrist is strictly below this. */
  readonly curlMax: number;
  /** How many of middle, ring and pinky must be curled (1 to 3). */
  readonly minCurled: number;
  /** Thumb extended: tip / IP distance to the pinky MCP strictly above this. */
  readonly thumbMin: number;
}

/**
 * Starting an L: index and thumb out, at least two of the other three
 * fingers curled (a loosely bent ring or pinky, often seen on side-on hands,
 * no longer rejects a real L).
 */
export const L_POSE_ENTER: LPoseThresholds = Object.freeze({ indexMin: 1.0, curlMax: 1.0, minCurled: 2, thumbMin: 1.0 });

/**
 * Keeping an L once both hands were in one (hysteresis): a finger half-way
 * between curled and straight (ratio up to 1.12) still counts as curled, and
 * one curled finger is enough. A flat open hand (ratios ~1.3 or more) still fails.
 */
export const L_POSE_KEEP: LPoseThresholds = Object.freeze({ indexMin: 1.0, curlMax: 1.12, minCurled: 1, thumbMin: 1.0 });

/**
 * 2D distance with x scaled by the source aspect (width / height), so that
 * normalized coordinates compare like pixels; z is ignored.
 */
function dist(a: Landmark, b: Landmark, aspect: number): number {
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y);
}

function isFinitePoint(p: Landmark | undefined): boolean {
  return p != null && Number.isFinite(p.x) && Number.isFinite(p.y);
}

/**
 * L_Pose: index extended (tip vs PIP distance to the wrist), at least
 * `minCurled` of middle / ring / pinky curled, thumb extended (tip vs IP
 * distance to the pinky MCP); all comparisons strict, rotation invariant and
 * independent of which way the palm faces. `aspect` is the hand input's
 * width / height (1 = plain normalized units). Returns false for < 21
 * landmarks or any non-finite x / y in L_POSE_LANDMARKS. Never throws, never mutates.
 */
export function isLPose(landmarks: readonly Landmark[], t: LPoseThresholds = L_POSE_ENTER, aspect = 1): boolean {
  if (!Array.isArray(landmarks) || landmarks.length < 21) return false;
  for (const i of L_POSE_LANDMARKS) {
    if (!isFinitePoint(landmarks[i])) return false;
  }
  const k = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const wrist = landmarks[WRIST];
  // (a) index tip farther from the wrist than the index PIP.
  if (!(dist(landmarks[INDEX_TIP], wrist, k) > t.indexMin * dist(landmarks[INDEX_PIP], wrist, k))) return false;
  // (b) enough of middle, ring and pinky curled.
  let curled = 0;
  for (let f = 0; f < CURLED_TIPS.length; f++) {
    if (dist(landmarks[CURLED_TIPS[f]], wrist, k) < t.curlMax * dist(landmarks[CURLED_PIPS[f]], wrist, k)) curled++;
  }
  if (curled < t.minCurled) return false;
  // (c) thumb tip farther from the pinky MCP than the thumb IP.
  const pinky = landmarks[PINKY_MCP];
  return dist(landmarks[THUMB_TIP], pinky, k) > t.thumbMin * dist(landmarks[THUMB_IP], pinky, k);
}

/** Number of hands in the list that are in L_Pose (Debug_Overlay). */
export function countLPose(hands: readonly (readonly Landmark[])[], t: LPoseThresholds = L_POSE_ENTER, aspect = 1): number {
  let n = 0;
  for (const hand of hands) {
    if (isLPose(hand, t, aspect)) n++;
  }
  return n;
}
