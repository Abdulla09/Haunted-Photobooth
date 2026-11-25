import type { Landmark } from '../inference/HandTracker.ts';

/**
 * Test fixtures: plausible 21-point MediaPipe hands (wrist at the origin,
 * fingers up, units of about one palm length), posed and placed in a frame.
 * Not used by the app.
 */
type P = readonly [number, number];

const BASE: readonly P[] = [
  [0, 0], // 0 wrist
  [0.25, -0.15], [0.45, -0.3], [0.62, -0.42], [0.8, -0.5], // 1-4 thumb out to the side
  [0.25, -0.75], [0.27, -1.1], [0.28, -1.3], [0.29, -1.5], // 5-8 index straight up
  [0.05, -0.78], [0.05, -1.0], [0.08, -0.85], [0.1, -0.72], // 9-12 middle curled
  [-0.13, -0.72], [-0.14, -0.92], [-0.1, -0.8], [-0.08, -0.68], // 13-16 ring curled
  [-0.3, -0.62], [-0.33, -0.8], [-0.3, -0.7], [-0.27, -0.6], // 17-20 pinky curled
];

/** Straight middle / ring / pinky: [pip, dip, tip] per finger. */
const STRAIGHT: Record<number, readonly P[]> = {
  9: [[0.05, -1.15], [0.05, -1.35], [0.05, -1.55]],
  13: [[-0.14, -1.05], [-0.15, -1.22], [-0.16, -1.38]],
  17: [[-0.33, -0.9], [-0.35, -1.03], [-0.37, -1.15]],
};

/** Half-curled (finger bent at the PIP, tip just past the PIP: tip / PIP ratio about 1.05). */
const HALF: Record<number, readonly P[]> = {
  9: [[0.05, -1.1], [0.1, -1.18], [0.13, -1.15]],
  13: [[-0.14, -1.0], [-0.1, -1.07], [-0.07, -1.04]],
  17: [[-0.33, -0.85], [-0.3, -0.92], [-0.28, -0.88]],
};

export type FingerState = 'curled' | 'half' | 'straight';

export interface HandPose {
  /** Wrist position, normalized [0, 1] frame coordinates. */
  readonly cx: number;
  readonly cy: number;
  /** Palm length as a fraction of the frame height. */
  readonly scale?: number;
  /** In-plane rotation (degrees, clockwise on screen); 0 = index up, thumb to +x. */
  readonly angleDeg?: number;
  /** Mirror the hand (thumb to -x): the other hand, or the palm turned around. */
  readonly flip?: boolean;
  /** Frame width / height of the source (landmarks are normalized per axis). */
  readonly aspect?: number;
  /** Middle, ring, pinky. */
  readonly fingers?: readonly [FingerState, FingerState, FingerState];
  /** Index finger curled into the palm (not an L). */
  readonly indexCurled?: boolean;
}

export function poseHand(p: HandPose): Landmark[] {
  const pts = BASE.map((q) => [q[0], q[1]] as [number, number]);
  const fingers = p.fingers ?? ['curled', 'curled', 'curled'];
  [9, 13, 17].forEach((mcp, k) => {
    const state = fingers[k];
    if (state === 'curled') return;
    const src = state === 'half' ? HALF[mcp] : STRAIGHT[mcp];
    for (let j = 0; j < 3; j++) pts[mcp + 1 + j] = [src[j][0], src[j][1]];
  });
  if (p.indexCurled) {
    pts[6] = [0.27, -1.0];
    pts[7] = [0.3, -0.85];
    pts[8] = [0.3, -0.72];
  }
  const s = p.scale ?? 0.16;
  const a = p.aspect ?? 16 / 9;
  const t = ((p.angleDeg ?? 0) * Math.PI) / 180;
  const c = Math.cos(t);
  const n = Math.sin(t);
  return pts.map(([x0, y]) => {
    const x = p.flip ? -x0 : x0;
    const rx = x * c - y * n;
    const ry = x * n + y * c;
    return { x: p.cx + (rx * s) / a, y: p.cy + ry * s, z: 0 };
  });
}

/**
 * The two hands of the portal gesture in camera (unmirrored) coordinates:
 * both L's side by side, index fingers up, thumbs pointing in toward each
 * other, so the four fingertips span the window (index tips on top, thumb
 * tips below). `angleDeg` tilts both hands about their wrists.
 */
export function frameHands(opts: { aspect?: number; angleDeg?: number; fingers?: HandPose['fingers'] } = {}): Landmark[][] {
  const aspect = opts.aspect ?? 16 / 9;
  const tilt = opts.angleDeg ?? 0;
  return [
    poseHand({ cx: 0.7, cy: 0.75, flip: true, angleDeg: tilt, aspect, fingers: opts.fingers }),
    poseHand({ cx: 0.3, cy: 0.75, angleDeg: tilt, aspect, fingers: opts.fingers }),
  ];
}
