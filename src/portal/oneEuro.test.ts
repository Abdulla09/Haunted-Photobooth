import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Quad, Vec2 } from './geometry.ts';
import { CornerSmoother } from './oneEuro.ts';
import { resolvePortalConfig } from './portalConfig.ts';

/** Smoother parameters from the CONFIG defaults. */
const PARAMS = resolvePortalConfig().smooth;

const TOL = 1e-9;

/** A finite coordinate, wide enough to cover off-screen corners without overflowing the filter maths. */
const coordArb = fc.double({ min: -1000, max: 1000, noNaN: true, noDefaultInfinity: true });

const vec2Arb: fc.Arbitrary<Vec2> = fc.record({ x: coordArb, y: coordArb });

/** A quad with four finite corners (any shape; the smoother does not validate geometry). */
const finiteQuadArb: fc.Arbitrary<Quad> = fc.tuple(vec2Arb, vec2Arb, vec2Arb, vec2Arb);

/** A finite timestamp in ms. */
const nowMsArb = fc.double({ min: -1e9, max: 1e9, noNaN: true, noDefaultInfinity: true });

/** Any timestamp, including NaN and ±Infinity. */
const anyNowMsArb = fc.oneof(nowMsArb, fc.constantFrom(Number.NaN, Infinity, -Infinity));

/** A history of updates: a start time and positive steps, so the times strictly increase. */
const historyArb = fc.record({
  startMs: nowMsArb,
  steps: fc.array(
    fc.record({ quad: finiteQuadArb, dtMs: fc.double({ min: 1, max: 200, noNaN: true }) }),
    { minLength: 0, maxLength: 20 },
  ),
});

function expectQuadClose(actual: Quad, expected: Quad): void {
  for (let i = 0; i < 4; i++) {
    expect(Math.abs(actual[i].x - expected[i].x)).toBeLessThanOrEqual(TOL);
    expect(Math.abs(actual[i].y - expected[i].y)).toBeLessThanOrEqual(TOL);
  }
}

describe('Property 11: Smoother first update is the identity', () => {
  // Feature: portal-gesture, Property 11: Smoother first update is the identity
  it('returns the input on the first update after construction or after reset', () => {
    fc.assert(
      fc.property(historyArb, finiteQuadArb, anyNowMsArb, (history, quad, nowMs) => {
        // After construction.
        const fresh = new CornerSmoother(PARAMS);
        expectQuadClose(fresh.update(quad, nowMs), quad);

        // After reset, whatever came before.
        const used = new CornerSmoother(PARAMS);
        let t = history.startMs;
        for (const step of history.steps) {
          used.update(step.quad, t);
          t += step.dtMs;
        }
        used.reset();
        expectQuadClose(used.update(quad, nowMs), quad);
      }),
      { numRuns: 200 },
    );
  });
});

describe('Property 12: Constant input is a fixed point', () => {
  // Feature: portal-gesture, Property 12: Constant input is a fixed point
  it('returns the constant input on every update, first included', () => {
    const timesArb = fc.record({
      startMs: nowMsArb,
      dtsMs: fc.array(fc.double({ min: 1, max: 500, noNaN: true }), { minLength: 0, maxLength: 30 }),
    });
    fc.assert(
      fc.property(finiteQuadArb, timesArb, (quad, times) => {
        const smoother = new CornerSmoother(PARAMS);
        let t = times.startMs;
        expectQuadClose(smoother.update(quad, t), quad);
        for (const dt of times.dtsMs) {
          t += dt;
          expectQuadClose(smoother.update(quad, t), quad);
        }
      }),
      { numRuns: 200 },
    );
  });
});
