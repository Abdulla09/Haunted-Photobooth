import type { Landmark } from './HandTracker';

/**
 * Head pose in the personCenter convention: normalized frame coordinates,
 * x mirrored (1 - x) to match the mirrored feed, y down.
 */
export interface HeadPose {
  valid: boolean;
  /** Face centre, normalized, mirrored x. */
  x: number;
  /** Face centre, normalized, y down. */
  y: number;
  /** Forehead-top (10) to chin (152) distance in normalized frame-height units. */
  size: number;
  /**
   * In-plane tilt in radians from the outer eye-corner line, aspect-corrected,
   * measured on the mirrored on-screen image. Positive = counter-clockwise on
   * screen with y up (the screen-right eye corner sits higher than the left).
   */
  roll: number;
  /**
   * Approximate turn in [-1, 1]: nose tip offset from the cheek midpoint along
   * the cheek axis, divided by half the cheek distance, on the mirrored image.
   * Positive = nose moved toward the right side of the screen.
   */
  yaw: number;
  /** jawOpen blendshape clamped to 0..1. */
  jaw: number;
}

export const INVALID_HEAD: HeadPose = { valid: false, x: 0.5, y: 0.5, size: 0, roll: 0, yaw: 0, jaw: 0 };

// MediaPipe face mesh indices. 33 / 234 are the subject's right side, which
// appears on the right of the mirrored screen.
const EYE_SCREEN_RIGHT = 33;
const EYE_SCREEN_LEFT = 263;
const NOSE_TIP = 1;
const CHIN = 152;
const FOREHEAD = 10;
const CHEEK_SCREEN_RIGHT = 234;
const CHEEK_SCREEN_LEFT = 454;
const REQUIRED = [EYE_SCREEN_RIGHT, EYE_SCREEN_LEFT, NOSE_TIP, CHIN, FOREHEAD, CHEEK_SCREEN_RIGHT, CHEEK_SCREEN_LEFT];

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/**
 * Derives the head pose from unmirrored normalized face landmarks.
 * `aspect` is frame width / height. Returns `valid = false` for missing or
 * degenerate input.
 */
export function headPoseFromLandmarks(
  landmarks: ReadonlyArray<Landmark> | null | undefined,
  jawOpen: number,
  aspect: number,
): HeadPose {
  if (!landmarks || !(aspect > 0) || !Number.isFinite(aspect)) return { ...INVALID_HEAD };
  for (const i of REQUIRED) {
    const p = landmarks[i];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return { ...INVALID_HEAD };
  }
  // Mirrored screen coordinates; X scaled by aspect so both axes are in frame-height units.
  const sx = (i: number): number => (1 - landmarks[i].x) * aspect;
  const sy = (i: number): number => landmarks[i].y;

  const eyeMidX = (sx(EYE_SCREEN_LEFT) + sx(EYE_SCREEN_RIGHT)) / 2;
  const eyeMidY = (sy(EYE_SCREEN_LEFT) + sy(EYE_SCREEN_RIGHT)) / 2;
  const cx = (eyeMidX + sx(CHIN)) / 2;
  const cy = (eyeMidY + sy(CHIN)) / 2;

  const size = Math.hypot(sx(CHIN) - sx(FOREHEAD), sy(CHIN) - sy(FOREHEAD));

  const ex = sx(EYE_SCREEN_RIGHT) - sx(EYE_SCREEN_LEFT);
  const eyUp = -(sy(EYE_SCREEN_RIGHT) - sy(EYE_SCREEN_LEFT));
  const eyeDist = Math.hypot(ex, eyUp);

  const ux = sx(CHEEK_SCREEN_RIGHT) - sx(CHEEK_SCREEN_LEFT);
  const uy = sy(CHEEK_SCREEN_RIGHT) - sy(CHEEK_SCREEN_LEFT);
  const cheekDist = Math.hypot(ux, uy);

  if (!(size > 1e-6) || !(eyeDist > 1e-6) || !(cheekDist > 1e-6)) return { ...INVALID_HEAD };

  const roll = Math.atan2(eyUp, ex);

  const mx = (sx(CHEEK_SCREEN_RIGHT) + sx(CHEEK_SCREEN_LEFT)) / 2;
  const my = (sy(CHEEK_SCREEN_RIGHT) + sy(CHEEK_SCREEN_LEFT)) / 2;
  const along = ((sx(NOSE_TIP) - mx) * ux + (sy(NOSE_TIP) - my) * uy) / cheekDist;
  const yaw = clamp(along / (cheekDist / 2), -1, 1);

  return {
    valid: true,
    x: cx / aspect,
    y: cy,
    size,
    roll,
    yaw,
    jaw: Number.isFinite(jawOpen) ? clamp(jawOpen, 0, 1) : 0,
  };
}

/** Frame-rate-independent exponential smoothing factor for time constant `tauMs`. */
export function expAlpha(dtMs: number, tauMs: number): number {
  if (!(dtMs > 0)) return 0;
  if (!(tauMs > 0)) return 1;
  return 1 - Math.exp(-dtMs / tauMs);
}

/** Wraps an angle to (-PI, PI]. */
export function wrapAngle(a: number): number {
  const t = Math.PI * 2;
  let r = a % t;
  if (r <= -Math.PI) r += t;
  else if (r > Math.PI) r -= t;
  return r;
}

export const HEAD_SMOOTHING_MS = { position: 70, roll: 90, jaw: 50 } as const;

/**
 * Smooths `prev` toward `target` over `dtMs`. Roll is unwrapped (moves along
 * the shortest arc). An invalid `prev` snaps to the target.
 */
export function smoothHead(prev: HeadPose, target: HeadPose, dtMs: number): HeadPose {
  if (!target.valid) return prev;
  if (!prev.valid) return { ...target };
  const ap = expAlpha(dtMs, HEAD_SMOOTHING_MS.position);
  const ar = expAlpha(dtMs, HEAD_SMOOTHING_MS.roll);
  const aj = expAlpha(dtMs, HEAD_SMOOTHING_MS.jaw);
  return {
    valid: true,
    x: prev.x + ap * (target.x - prev.x),
    y: prev.y + ap * (target.y - prev.y),
    size: prev.size + ap * (target.size - prev.size),
    yaw: prev.yaw + ap * (target.yaw - prev.yaw),
    roll: wrapAngle(prev.roll + ar * wrapAngle(target.roll - prev.roll)),
    jaw: prev.jaw + aj * (target.jaw - prev.jaw),
  };
}
