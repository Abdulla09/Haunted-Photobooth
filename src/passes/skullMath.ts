/**
 * Head pose -> skull space mapping shared by SkullPass and its shader.
 *
 * Head pose (FrameState.head): x normalized and mirrored, y normalized and
 * down, size = forehead-to-chin in frame-height units, roll radians CCW with
 * y up. Skull space: origin at the head centre, y up, 1 unit = size, axes
 * rotated with the head so +y points to the top of the skull.
 *
 *   centrePx = (x * w, (1 - y) * h)            GL pixel coords (y up)
 *   s        = R(-roll) * (fragPx - centrePx) / (size * h)
 *   R(-roll) = [[ cos, sin], [-sin, cos]]
 */
export interface SkullFrame {
  /** Head centre in GL pixel coordinates (origin bottom-left, y up). */
  centerPx: [number, number];
  /** Pixels per skull unit (forehead-to-chin height in output pixels). */
  sizePx: number;
  cos: number;
  sin: number;
}

/** Below this many pixels per skull unit the skull is not drawn. */
export const MIN_SKULL_SIZE_PX = 8;

export interface HeadLike {
  valid: boolean;
  x: number;
  y: number;
  size: number;
  roll: number;
}

/** Returns the skull frame for a w x h output, or null when the head is invalid or too small. */
export function skullFrame(head: HeadLike, w: number, h: number): SkullFrame | null {
  if (!head.valid || !(w > 0) || !(h > 0)) return null;
  const { x, y, size, roll } = head;
  if (![x, y, size, roll].every(Number.isFinite)) return null;
  const sizePx = size * h;
  if (!(sizePx >= MIN_SKULL_SIZE_PX)) return null;
  return { centerPx: [x * w, (1 - y) * h], sizePx, cos: Math.cos(roll), sin: Math.sin(roll) };
}

/** GL pixel (y up) -> skull space. Mirrors the shader. */
export function pixelToSkull(f: SkullFrame, px: number, py: number): [number, number] {
  const dx = px - f.centerPx[0];
  const dy = py - f.centerPx[1];
  return [(f.cos * dx + f.sin * dy) / f.sizePx, (-f.sin * dx + f.cos * dy) / f.sizePx];
}

/** Skull space -> GL pixel (y up). Inverse of pixelToSkull. */
export function skullToPixel(f: SkullFrame, sx: number, sy: number): [number, number] {
  const ux = sx * f.sizePx;
  const uy = sy * f.sizePx;
  return [f.centerPx[0] + f.cos * ux - f.sin * uy, f.centerPx[1] + f.sin * ux + f.cos * uy];
}
