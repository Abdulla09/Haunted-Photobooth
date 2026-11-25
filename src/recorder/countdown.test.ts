import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  captureStep,
  COUNTDOWN_FROM,
  countAt,
  IDLE,
  stepProgress,
  type CaptureEvent,
  type CaptureState,
} from './countdown';

function run(events: readonly CaptureEvent[], from: CaptureState = IDLE) {
  let state = from;
  const effects: string[] = [];
  for (const e of events) {
    const r = captureStep(state, e);
    state = r.state;
    for (const fx of r.effects) effects.push(fx.type === 'beep' ? `beep${fx.count}` : fx.type);
  }
  return { state, effects };
}

describe('countAt / stepProgress', () => {
  it('counts 3, 2, 1 then 0', () => {
    expect(countAt(0)).toBe(3);
    expect(countAt(999)).toBe(3);
    expect(countAt(1000)).toBe(2);
    expect(countAt(2999)).toBe(1);
    expect(countAt(3000)).toBe(0);
    expect(countAt(99999)).toBe(0);
  });
  it('treats negative or non-finite time as 0 ms', () => {
    expect(countAt(-50)).toBe(3);
    expect(countAt(Number.NaN)).toBe(3);
    expect(stepProgress(-1)).toBe(0);
    expect(stepProgress(1250)).toBeCloseTo(0.25);
  });
});

describe('captureStep', () => {
  it('idle -> counting(3..1) -> recording -> idle', () => {
    const r = run([
      { type: 'press', nowMs: 100 },
      { type: 'tick', nowMs: 600 },
      { type: 'tick', nowMs: 1100 },
      { type: 'tick', nowMs: 2100 },
      { type: 'tick', nowMs: 3100 },
    ]);
    expect(r.state).toEqual({ kind: 'recording' });
    expect(r.effects).toEqual(['beep3', 'beep2', 'beep1', 'begin']);
    expect(captureStep(r.state, { type: 'recorderIdle' }).state).toEqual(IDLE);
  });

  it('a press during the countdown cancels it without starting', () => {
    const r = run([
      { type: 'press', nowMs: 0 },
      { type: 'tick', nowMs: 1500 },
      { type: 'press', nowMs: 1600 },
      { type: 'tick', nowMs: 5000 },
    ]);
    expect(r.state).toEqual(IDLE);
    expect(r.effects).toEqual(['beep3', 'beep2']);
  });

  it('cancel aborts the countdown; a late tick jumps straight to recording', () => {
    expect(run([{ type: 'press', nowMs: 0 }, { type: 'cancel' }]).state).toEqual(IDLE);
    const late = run([{ type: 'press', nowMs: 0 }, { type: 'tick', nowMs: 4000 }]);
    expect(late.state.kind).toBe('recording');
    expect(late.effects).toEqual(['beep3', 'begin']);
  });

  it('a press while recording asks the Recorder to stop', () => {
    const r = captureStep({ kind: 'recording' }, { type: 'press', nowMs: 0 });
    expect(r.state.kind).toBe('recording');
    expect(r.effects).toEqual([{ type: 'stop' }]);
  });

  it('ignores stray events', () => {
    expect(captureStep(IDLE, { type: 'tick', nowMs: 5 }).state).toBe(IDLE);
    expect(captureStep(IDLE, { type: 'recorderIdle' }).state).toBe(IDLE);
    expect(captureStep(IDLE, { type: 'press', nowMs: Number.NaN }).state).toBe(IDLE);
    const counting: CaptureState = { kind: 'counting', startMs: 0, count: 3 };
    expect(captureStep(counting, { type: 'recorderIdle' }).state).toBe(counting);
    expect(captureStep(counting, { type: 'tick', nowMs: Number.NaN }).state).toBe(counting);
  });
});

const eventArb: fc.Arbitrary<CaptureEvent> = fc.oneof(
  fc.record({ type: fc.constant('press' as const), nowMs: fc.integer({ min: 0, max: 20_000 }) }),
  fc.constant({ type: 'cancel' as const }),
  fc.record({ type: fc.constant('tick' as const), nowMs: fc.integer({ min: 0, max: 20_000 }) }),
  fc.constant({ type: 'recorderIdle' as const }),
);

describe('captureStep properties', () => {
  it('counts stay in 1..3, never increase, and recording only begins after a full countdown', () => {
    fc.assert(
      fc.property(fc.array(eventArb, { maxLength: 40 }), (events) => {
        let state: CaptureState = IDLE;
        for (const e of events) {
          const prev = state;
          const r = captureStep(state, e);
          state = r.state;
          const began = r.effects.some((fx) => fx.type === 'begin');
          // 'begin' is emitted exactly on counting -> recording.
          expect(began).toBe(prev.kind === 'counting' && state.kind === 'recording');
          if (began && prev.kind === 'counting' && e.type === 'tick') {
            expect(e.nowMs - prev.startMs).toBeGreaterThanOrEqual(COUNTDOWN_FROM * 1000);
          }
          if (state.kind === 'counting') {
            expect(state.count).toBeGreaterThanOrEqual(1);
            expect(state.count).toBeLessThanOrEqual(COUNTDOWN_FROM);
            if (prev.kind === 'counting') expect(state.count).toBeLessThanOrEqual(prev.count);
          }
          // Recording is only left through the Recorder going idle.
          if (prev.kind === 'recording' && state.kind !== 'recording') expect(e.type).toBe('recorderIdle');
        }
      }),
    );
  });
});
