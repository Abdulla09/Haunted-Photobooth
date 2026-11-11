import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../app/rng.ts';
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

describe('Property 13: Smoother never overshoots', () => {
  // Feature: portal-gesture, Property 13: Smoother never overshoots
  it('keeps every output coordinate within the range of its inputs since the last reset', () => {
    const stepArb = fc.record({
      quad: finiteQuadArb,
      dtMs: fc.double({ min: 1, max: 500, noNaN: true }),
      resetBefore: fc.boolean(),
    });
    const seqArb = fc.record({
      startMs: nowMsArb,
      steps: fc.array(stepArb, { minLength: 1, maxLength: 30 }),
    });
    fc.assert(
      fc.property(seqArb, (seq) => {
        const smoother = new CornerSmoother(PARAMS);
        // lo/hi per corner and coordinate: index 2i is x, 2i + 1 is y.
        let lo: number[] = [];
        let hi: number[] = [];
        let t = seq.startMs;
        for (const step of seq.steps) {
          // Occasional resets (roughly a tenth of steps) restart the input range.
          if (step.resetBefore && step.dtMs < 50) {
            smoother.reset();
            lo = [];
            hi = [];
          }
          t += step.dtMs;
          for (let i = 0; i < 4; i++) {
            const c = step.quad[i];
            lo[2 * i] = Math.min(lo[2 * i] ?? Infinity, c.x);
            hi[2 * i] = Math.max(hi[2 * i] ?? -Infinity, c.x);
            lo[2 * i + 1] = Math.min(lo[2 * i + 1] ?? Infinity, c.y);
            hi[2 * i + 1] = Math.max(hi[2 * i + 1] ?? -Infinity, c.y);
          }
          const out = smoother.update(step.quad, t);
          for (let i = 0; i < 4; i++) {
            expect(out[i].x).toBeGreaterThanOrEqual(lo[2 * i]);
            expect(out[i].x).toBeLessThanOrEqual(hi[2 * i]);
            expect(out[i].y).toBeGreaterThanOrEqual(lo[2 * i + 1]);
            expect(out[i].y).toBeLessThanOrEqual(hi[2 * i + 1]);
          }
        }
      }),
      { numRuns: 200 },
    );
  });
});

/** Population standard deviation of a series. */
function stdDev(values: readonly number[]): number {
  let mean = 0;
  for (const v of values) mean += v;
  mean /= values.length;
  let sq = 0;
  for (const v of values) sq += (v - mean) * (v - mean);
  return Math.sqrt(sq / values.length);
}

describe('Property 14: Smoother halves the noise', () => {
  // Feature: portal-gesture, Property 14: Smoother halves the noise
  it('cuts the standard deviation of uniform ±0.005 noise on a fixed point to at most half', () => {
    const UPDATES = 300;
    const SKIP = 30; // Measure updates 31 to 300.
    const DT_MS = 1000 / 30;
    const NOISE = 0.005;
    const unitArb = fc.double({ min: 0.1, max: 0.9, noNaN: true });
    const pointArb: fc.Arbitrary<Vec2> = fc.record({ x: unitArb, y: unitArb });
    const fixedQuadArb: fc.Arbitrary<Quad> = fc.tuple(pointArb, pointArb, pointArb, pointArb);
    const seedArb = fc.integer({ min: 0, max: 0xffffffff });

    fc.assert(
      fc.property(fixedQuadArb, seedArb, (fixed, seed) => {
        const rand = mulberry32(seed);
        const noise = (): number => (rand() * 2 - 1) * NOISE;
        const smoother = new CornerSmoother(PARAMS);
        // Index 2i is corner i's x, 2i + 1 its y.
        const inputs: number[][] = Array.from({ length: 8 }, () => []);
        const outputs: number[][] = Array.from({ length: 8 }, () => []);
        for (let n = 0; n < UPDATES; n++) {
          const quad = fixed.map((p) => ({ x: p.x + noise(), y: p.y + noise() })) as unknown as Quad;
          const out = smoother.update(quad, n * DT_MS);
          if (n < SKIP) continue;
          for (let i = 0; i < 4; i++) {
            inputs[2 * i].push(quad[i].x);
            inputs[2 * i + 1].push(quad[i].y);
            outputs[2 * i].push(out[i].x);
            outputs[2 * i + 1].push(out[i].y);
          }
        }
        for (let k = 0; k < 8; k++) {
          expect(stdDev(outputs[k])).toBeLessThanOrEqual(0.5 * stdDev(inputs[k]));
        }
      }),
      { numRuns: 100 },
    );
  });
});
