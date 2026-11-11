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

/** 2D Euclidean distance over normalized x / y; z is ignored. */
function dist(a: Landmark, b: Landmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function isFinitePoint(p: Landmark | undefined): boolean {
  return p != null && Number.isFinite(p.x) && Number.isFinite(p.y);
}

/**
 * L_Pose: index extended, middle / ring / pinky curled (tip vs PIP distance to
 * the wrist, 2D, strict), thumb extended (tip farther from the pinky MCP than
 * the IP). Returns false for < 21 landmarks or any non-finite x / y in
 * L_POSE_LANDMARKS. Never throws, never mutates.
 */
export function isLPose(landmarks: readonly Landmark[]): boolean {
  if (!Array.isArray(landmarks) || landmarks.length < 21) return false;
  for (const i of L_POSE_LANDMARKS) {
    if (!isFinitePoint(landmarks[i])) return false;
  }
  const wrist = landmarks[WRIST];
  // (a) index tip farther from the wrist than the index PIP.
  if (!(dist(landmarks[INDEX_TIP], wrist) > dist(landmarks[INDEX_PIP], wrist))) return false;
  // (b) middle, ring and pinky tips closer to the wrist than their PIPs.
  for (let k = 0; k < CURLED_TIPS.length; k++) {
    if (!(dist(landmarks[CURLED_TIPS[k]], wrist) < dist(landmarks[CURLED_PIPS[k]], wrist))) {
      return false;
    }
  }
  // (c) thumb tip farther from the pinky MCP than the thumb IP.
  const pinky = landmarks[PINKY_MCP];
  return dist(landmarks[THUMB_TIP], pinky) > dist(landmarks[THUMB_IP], pinky);
}

/** Number of hands in the list that are in L_Pose (Debug_Overlay). */
export function countLPose(hands: readonly (readonly Landmark[])[]): number {
  let n = 0;
  for (const hand of hands) {
    if (isLPose(hand)) n++;
  }
  return n;
}
