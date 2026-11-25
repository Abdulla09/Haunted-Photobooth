/**
 * Record-with-countdown state machine (pure, no timers or DOM). The record
 * control feeds it events; it answers with the next state and the side
 * effects to run (beep, start / stop the Recorder).
 *
 *   idle --press--> counting(3) --tick--> counting(2) --tick--> counting(1) --tick--> recording
 *   counting --press / cancel--> idle
 *   recording --press--> recording + stop effect; --recorderIdle--> idle
 */

/** First numeral shown. */
export const COUNTDOWN_FROM = 3;
/** Duration of one numeral. */
export const COUNTDOWN_STEP_MS = 1000;

export type CaptureState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'counting'; readonly startMs: number; readonly count: number }
  | { readonly kind: 'recording' };

export type CaptureEvent =
  | { readonly type: 'press'; readonly nowMs: number }
  | { readonly type: 'cancel' }
  | { readonly type: 'tick'; readonly nowMs: number }
  /** The Recorder is no longer recording (finished, failed or never started). */
  | { readonly type: 'recorderIdle' };

export type CaptureEffect =
  | { readonly type: 'beep'; readonly count: number }
  | { readonly type: 'begin' }
  | { readonly type: 'stop' };

export interface CaptureStep {
  readonly state: CaptureState;
  readonly effects: readonly CaptureEffect[];
}

export const IDLE: CaptureState = Object.freeze({ kind: 'idle' });
const RECORDING: CaptureState = Object.freeze({ kind: 'recording' });
const NONE: readonly CaptureEffect[] = Object.freeze([]);

/**
 * The numeral shown `elapsedMs` after the countdown started: 3, 2, 1, then 0
 * (= start recording). Negative or non-finite elapsed time counts as 0 ms.
 */
export function countAt(elapsedMs: number): number {
  const e = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  return Math.max(0, COUNTDOWN_FROM - Math.floor(e / COUNTDOWN_STEP_MS));
}

/** Fraction 0..1 of the current numeral that has elapsed (drives the ring). */
export function stepProgress(elapsedMs: number): number {
  const e = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  return (e % COUNTDOWN_STEP_MS) / COUNTDOWN_STEP_MS;
}

export function captureStep(state: CaptureState, event: CaptureEvent): CaptureStep {
  switch (state.kind) {
    case 'idle':
      if (event.type === 'press' && Number.isFinite(event.nowMs)) {
        return {
          state: { kind: 'counting', startMs: event.nowMs, count: COUNTDOWN_FROM },
          effects: [{ type: 'beep', count: COUNTDOWN_FROM }],
        };
      }
      return { state, effects: NONE };
    case 'counting':
      if (event.type === 'press' || event.type === 'cancel') return { state: IDLE, effects: NONE };
      if (event.type === 'tick') {
        if (!Number.isFinite(event.nowMs)) return { state, effects: NONE };
        const c = countAt(event.nowMs - state.startMs);
        if (c <= 0) return { state: RECORDING, effects: [{ type: 'begin' }] };
        if (c < state.count) {
          return { state: { kind: 'counting', startMs: state.startMs, count: c }, effects: [{ type: 'beep', count: c }] };
        }
      }
      return { state, effects: NONE };
    case 'recording':
      if (event.type === 'press') return { state, effects: [{ type: 'stop' }] };
      if (event.type === 'recorderIdle') return { state: IDLE, effects: NONE };
      return { state, effects: NONE };
  }
}
