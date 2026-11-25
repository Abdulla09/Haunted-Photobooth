/** Central constants: timings, sizes, counts. */
export const CONFIG = {
  /** Recording: maximum clip length (the stop button ends it earlier) */
  RECORD_DURATION_MS: 15000,
  /** Output canvas max width (px) */
  MAX_CANVAS_WIDTH: 1280,
  /** Segmentation mask side (px) */
  MASK_SIZE: 256,
  /** Frame_Gesture hold (ms), range 100 to 1000 */
  FRAME_HOLD_MS: 300,
  /** Portal re-open cooldown after closing (ms), range 0 to 2000 */
  PORTAL_CLOSE_COOLDOWN_MS: 300,
  /** Minimum portal quad area (fraction of the canvas), range 0.001 to 0.25 */
  PORTAL_MIN_AREA: 0.02,
  /** Minimum portal quad aspect (short / long side), range 0.05 to 1.0 */
  PORTAL_MIN_ASPECT: 0.25,
  /** Grace period before a lost portal closes (ms), range 0 to 1000 */
  PORTAL_GRACE_MS: 200,
  /** Portal open / close animation (ms), range 1 to 1000 */
  PORTAL_ANIM_MS: 150,
  /** One Euro corner smoothing: min cutoff (Hz) 0.01 to 30, beta 0 to 1000, derivative cutoff (Hz) 0.01 to 30 */
  PORTAL_SMOOTH_MIN_CUTOFF_HZ: 1.0,
  PORTAL_SMOOTH_BETA: 5.0,
  PORTAL_SMOOTH_D_CUTOFF_HZ: 1.0,
} as const;
