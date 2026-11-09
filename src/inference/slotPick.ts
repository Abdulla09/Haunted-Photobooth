/** The heavy models that share the one per-tick slot after hand tracking. */
export type SlotModel = 'mask' | 'face' | 'pose';

/** Target intervals: mask and face 10 Hz (the Person_Center floor), pose ~9 Hz. */
export const SLOT_TARGET_MS: Readonly<Record<SlotModel, number>> = { mask: 100, face: 100, pose: 110 };

export interface SlotCandidate {
  model: SlotModel;
  available: boolean;
  /** performance.now() of the last run, 0 if never run. */
  lastRunMs: number;
}

/**
 * Chooses at most one slot model for this tick. A model is due when it would
 * otherwise be late by the next tick (elapsed + period / 2 >= target); among
 * due models the most overdue relative to its target wins, ties go to the
 * earlier candidate (pass them in priority order: mask, face, pose). Returns
 * null when nothing is due.
 */
export function pickSlot(candidates: ReadonlyArray<SlotCandidate>, nowMs: number, tickPeriodMs: number): SlotModel | null {
  let best: SlotModel | null = null;
  let bestScore = 0;
  const half = Math.max(0, tickPeriodMs) / 2;
  for (const c of candidates) {
    if (!c.available) continue;
    const target = SLOT_TARGET_MS[c.model];
    const elapsed = c.lastRunMs > 0 ? nowMs - c.lastRunMs : Number.MAX_SAFE_INTEGER;
    if (elapsed + half < target) continue;
    const score = elapsed / target;
    if (score > bestScore) {
      best = c.model;
      bestScore = score;
    }
  }
  return best;
}
