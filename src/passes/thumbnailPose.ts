import type { MaskId } from '../app/sceneOptions.ts';
import type { PortalView } from '../portal/PortalController.ts';

/*
 * Fixed synthetic pose for the picker thumbnails (thumbs/renderThumbnails.ts,
 * run at build time by scripts/build-thumbnails.mjs):
 * the real mask passes draw onto a neutral head in a front three-quarter
 * view, the real backgrounds behind a centred head inside a full-frame
 * portal. Pure, no GL.
 */

/** Head turn (deg, + = toward screen-left, the key light side) and nod (deg, + = chin down). */
export const THUMB_YAW_DEG = 24;
export const THUMB_PITCH_DEG = 6;

/** Per-mask framing: camera distance (cm), how far the head sits above the centre (cm) and right of it (cm). */
export const THUMB_FRAMING: Record<MaskId, { distanceCm: number; liftCm: number; shiftCm?: number }> = {
  skull: { distanceCm: 31, liftCm: 2 },
  pumpkin: { distanceCm: 31, liftCm: 2 },
  plague: { distanceCm: 44, liftCm: 3, shiftCm: 3 },
  mummy: { distanceCm: 32, liftCm: 2 },
};

/**
 * Mirrored face matrix (model -> camera cm, column-major; see poseMath) for
 * T(0, -lift, -distance) * Ry(yaw) * Rx(pitch): a rigid transform, the head
 * centred in front of the camera.
 */
export function thumbnailFaceMatrix(
  yawDeg: number,
  pitchDeg: number,
  distanceCm: number,
  liftCm: number,
  out: Float32Array = new Float32Array(16),
  shiftCm = 0,
): Float32Array {
  const y = (-yawDeg * Math.PI) / 180;
  const p = (pitchDeg * Math.PI) / 180;
  const cy = Math.cos(y), sy = Math.sin(y), cp = Math.cos(p), sp = Math.sin(p);
  // R = Ry * Rx, columns.
  out[0] = cy; out[1] = 0; out[2] = -sy; out[3] = 0;
  out[4] = sy * sp; out[5] = cp; out[6] = cy * sp; out[7] = 0;
  out[8] = sy * cp; out[9] = -sp; out[10] = cy * cp; out[11] = 0;
  out[12] = shiftCm; out[13] = -liftCm; out[14] = -distanceCm; out[15] = 1;
  return out;
}

/** Head pose (personCenter convention) behind which the background thumbnails centre their burst / halo. */
export const THUMB_HEAD = Object.freeze({ valid: true, x: 0.5, y: 0.44, size: 0.3, roll: 0, yaw: 0, jaw: 0 });

/** A portal covering the whole thumbnail, so the scenery is framed by it. */
export const THUMB_PORTAL: PortalView = Object.freeze({
  state: 'open',
  scale: 1,
  quad: Object.freeze([
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ]),
}) as PortalView;

/** Fixed 12 fps frame index, so flickers / ghosts / grain look the same on every start. */
export const THUMB_TWOS = 7;
