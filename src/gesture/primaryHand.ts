/**
 * Picks the one hand that drives gesture recognition when the tracker
 * reports several: the highest handedness score wins, ties (and missing or
 * non-finite scores) go to the earliest result. Returns -1 when there is no
 * hand. Pure, so gestures stay deterministic with two tracked hands.
 */
export function primaryHandIndex(count: number, scores: ArrayLike<number | undefined>): number {
  let best = -1;
  let bestScore = -Infinity;
  for (let i = 0; i < count; i++) {
    const raw = scores[i];
    const s = typeof raw === 'number' && Number.isFinite(raw) ? raw : -1;
    if (best < 0 || s > bestScore) {
      best = i;
      bestScore = s;
    }
  }
  return best;
}
