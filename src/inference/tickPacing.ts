/** Inference tick pacing (pure). Hands run every tick; the mask / face slot model on about 2 of 3 ticks. */

/** Shortest tick period: slightly under one 30 fps camera frame. */
export const BASE_TICK_MS = 30;
export const MAX_TICK_MS = 100;
/** Share of ticks that also run a slot model (mask 10 Hz + face 10 Hz on ~30 ticks / s). */
export const SLOT_DUTY = 2 / 3;
/** Inference may use about 1 / LOAD_FACTOR of the main thread. */
export const LOAD_FACTOR = 1.5;
/**
 * Taken off the wait before the next video-frame callback: the callback
 * itself waits for the next camera frame, so a period a little over one
 * frame still lands on the next frame instead of skipping to the one after.
 */
export const RVFC_SLACK_MS = 10;

/** Target tick period for the measured average costs (ms). Non-finite costs count as 0. */
export function tickPeriodMs(handCostMs: number, slotCostMs: number): number {
  const h = Number.isFinite(handCostMs) ? Math.max(0, handCostMs) : 0;
  const s = Number.isFinite(slotCostMs) ? Math.max(0, slotCostMs) : 0;
  return Math.min(MAX_TICK_MS, Math.max(BASE_TICK_MS, (h + SLOT_DUTY * s) * LOAD_FACTOR));
}

/** Delay (ms) after a tick that took `elapsedMs` before waiting for the next frame. */
export function tickDelayMs(handCostMs: number, slotCostMs: number, elapsedMs: number, frameCallback: boolean): number {
  const e = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
  return Math.max(0, tickPeriodMs(handCostMs, slotCostMs) - e - (frameCallback ? RVFC_SLACK_MS : 0));
}
