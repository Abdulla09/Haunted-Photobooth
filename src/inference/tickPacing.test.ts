import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BASE_TICK_MS, MAX_TICK_MS, tickDelayMs, tickPeriodMs } from './tickPacing';

const FRAME_MS = 1000 / 30;

/**
 * Simulated inference loop on a 30 fps camera: a tick starts on a camera
 * frame, runs hands (+ a slot model on 2 of 3 ticks), waits `delay`, then
 * waits for the next camera frame. Returns hand detections per second.
 */
function handHz(handMs: number, slotMs: number, delay: (elapsed: number) => number): number {
  let t = 0;
  let ticks = 0;
  for (let i = 0; t < 3000; i++) {
    const elapsed = handMs + (i % 3 === 2 ? 0 : slotMs);
    const ready = t + Math.max(elapsed, elapsed + delay(elapsed));
    t = Math.ceil(ready / FRAME_MS - 1e-9) * FRAME_MS; // next camera frame
    ticks++;
  }
  return ticks / 3;
}

/** The previous rule: period = 1.5 x (hands + the costliest slot model), no frame-callback slack. */
const before = (h: number, s: number) => (e: number) => Math.max(0, Math.min(MAX_TICK_MS, Math.max(BASE_TICK_MS, (h + s) * 1.5)) - e);
const now = (h: number, s: number) => (e: number) => tickDelayMs(h, s, e, true);

describe('tick pacing', () => {
  it('cheap models: every camera frame, before and now', () => {
    expect(handHz(5, 6, now(5, 6))).toBeGreaterThanOrEqual(29.5);
    expect(handHz(5, 6, before(5, 6))).toBeGreaterThanOrEqual(29.5);
  });

  it('mid-range cost (hands 12 ms, slot 12 ms): hands stay at 30 Hz (were 15 Hz)', () => {
    expect(handHz(12, 12, before(12, 12))).toBeLessThan(15.5);
    expect(handHz(12, 12, now(12, 12))).toBeGreaterThanOrEqual(29.5);
  });

  it('heavy cost still backs off (hands 25 ms, slot 30 ms)', () => {
    expect(handHz(25, 30, now(25, 30))).toBeLessThan(20);
  });

  it('property: the period stays in [BASE, MAX] and grows with cost; the delay is never negative', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 200, noNaN: true }),
        fc.double({ min: 0, max: 200, noNaN: true }),
        fc.double({ min: 0, max: 100, noNaN: true }),
        fc.double({ min: -500, max: 500, noNaN: true }),
        fc.boolean(),
        (h, s, extra, elapsed, rvfc) => {
          const p = tickPeriodMs(h, s);
          expect(p).toBeGreaterThanOrEqual(BASE_TICK_MS);
          expect(p).toBeLessThanOrEqual(MAX_TICK_MS);
          expect(tickPeriodMs(h + extra, s)).toBeGreaterThanOrEqual(p);
          const d = tickDelayMs(h, s, elapsed, rvfc);
          expect(d).toBeGreaterThanOrEqual(0);
          expect(d).toBeLessThanOrEqual(MAX_TICK_MS);
        },
      ),
    );
  });

  it('non-finite inputs fall back safely', () => {
    expect(tickPeriodMs(Number.NaN, Number.POSITIVE_INFINITY)).toBe(BASE_TICK_MS);
    expect(tickDelayMs(0, 0, Number.NaN, false)).toBe(BASE_TICK_MS);
  });
});
