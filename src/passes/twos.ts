/** "On twos": the comic scene animates at 12 fps like hand-drawn animation. */
export const TWOS_FPS = 12;

/** Index of the 12 fps frame containing `nowMs` (floor(nowMs / (1000 / 12))). */
export function twosIndex(nowMs: number): number {
  // nowMs * 12 / 1000 instead of nowMs / 83.33.. keeps exact boundaries for whole ms.
  return Math.floor((nowMs * TWOS_FPS) / 1000);
}

/** True when the scene must re-render: nothing held yet (null) or a new twos frame began. */
export function shouldRenderTwos(lastIdx: number | null, nowMs: number): boolean {
  return lastIdx === null || twosIndex(nowMs) !== lastIdx;
}
