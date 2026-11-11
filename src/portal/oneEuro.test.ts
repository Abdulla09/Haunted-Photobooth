import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../app/rng.ts';
import type { Quad, Vec2 } from './geometry.ts';
import { CornerSmoother, OneEuroFilter } from './oneEuro.ts';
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

/** A quad with at least one non-finite coordinate (index 2i is corner i's x, 2i + 1 its y). */
const nonFiniteQuadArb: fc.Arbitrary<Quad> = fc
  .record({
    quad: finiteQuadArb,
    bad: fc.uniqueArray(
      fc.record({
        index: fc.integer({ min: 0, max: 7 }),
        value: fc.constantFrom(Number.NaN, Infinity, -Infinity),
      }),
      { minLength: 1, maxLength: 8, selector: (b) => b.index },
    ),
  })
  .map(({ quad, bad }) => {
    const coords = quad.flatMap((p) => [p.x, p.y]);
    for (const b of bad) coords[b.index] = b.value;
    return [0, 1, 2, 3].map((i) => ({ x: coords[2 * i], y: coords[2 * i + 1] })) as unknown as Quad;
  });

/** Updates after the rejected one: positive steps continuing from the last accepted time. */
const suffixArb = fc.array(
  fc.record({ quad: finiteQuadArb, dtMs: fc.double({ min: 1, max: 200, noNaN: true }) }),
  { minLength: 1, maxLength: 10 },
);

/** Feeds the history to a smoother and returns the last accepted time (startMs if the history is empty). */
function play(smoother: CornerSmoother, history: { startMs: number; steps: { quad: Quad; dtMs: number }[] }): number {
  let t = history.startMs;
  let last = t;
  for (const step of history.steps) {
    smoother.update(step.quad, t);
    last = t;
    t += step.dtMs;
  }
  return last;
}

/** Runs the same suffix on the smoother and its twin; every output must be identical. */
function expectSameFuture(
  smoother: CornerSmoother,
  twin: CornerSmoother,
  lastMs: number,
  suffix: { quad: Quad; dtMs: number }[],
): void {
  expect(smoother.last).toEqual(twin.last);
  let t = lastMs;
  for (const step of suffix) {
    t += step.dtMs;
    expect(smoother.update(step.quad, t)).toEqual(twin.update(step.quad, t));
  }
}

describe('Property 15: Rejected smoother updates leave the state unchanged', () => {
  // Feature: portal-gesture, Property 15: Rejected smoother updates leave the state unchanged
  const nonEmptyHistoryArb = historyArb.filter((h) => h.steps.length > 0);

  it('returns the previous output for a non-increasing or non-finite nowMs and leaves the state unchanged', () => {
    const rejectedTimeArb = fc.oneof(
      fc.double({ min: 0, max: 1e6, noNaN: true }).map((back) => ({ back, nonFinite: null as number | null })),
      fc.constantFrom(Number.NaN, Infinity, -Infinity).map((v) => ({ back: 0, nonFinite: v as number | null })),
    );
    fc.assert(
      fc.property(nonEmptyHistoryArb, finiteQuadArb, rejectedTimeArb, suffixArb, (history, quad, rej, suffix) => {
        const smoother = new CornerSmoother(PARAMS);
        const twin = new CornerSmoother(PARAMS);
        const lastMs = play(smoother, history);
        play(twin, history);

        const previous = smoother.last;
        const nowMs = rej.nonFinite ?? lastMs - rej.back;
        expect(smoother.update(quad, nowMs)).toEqual(previous);

        expectSameFuture(smoother, twin, lastMs, suffix);
      }),
      { numRuns: 200 },
    );
  });

  it('returns a non-finite input unfiltered and leaves the state unchanged', () => {
    fc.assert(
      fc.property(historyArb, nonFiniteQuadArb, anyNowMsArb, suffixArb, (history, bad, nowMs, suffix) => {
        const smoother = new CornerSmoother(PARAMS);
        const twin = new CornerSmoother(PARAMS);
        const lastMs = play(smoother, history);
        play(twin, history);

        expect(smoother.update(bad, nowMs)).toBe(bad);

        expectSameFuture(smoother, twin, lastMs, suffix);
      }),
      { numRuns: 200 },
    );
  });
});

/** Flattens a quad to 8 coordinates: index 2i is corner i's x, 2i + 1 its y. */
function flat(q: Quad): number[] {
  return q.flatMap((p) => [p.x, p.y]);
}

describe('Property 16: Smoother coordinates are independent', () => {
  // Feature: portal-gesture, Property 16: Smoother coordinates are independent
  const nonEmptyHistoryArb = historyArb.filter((h) => h.steps.length > 0);
  const variantArb = nonEmptyHistoryArb.chain((history) =>
    fc.record({
      history: fc.constant(history),
      index: fc.integer({ min: 0, max: 7 }),
      alt: fc.array(coordArb, { minLength: history.steps.length, maxLength: history.steps.length }),
    }),
  );

  it('changing one coordinate leaves the other seven outputs identical, and each matches a standalone filter', () => {
    fc.assert(
      fc.property(variantArb, ({ history, index, alt }) => {
        const a = new CornerSmoother(PARAMS);
        const b = new CornerSmoother(PARAMS);
        const solo = Array.from({ length: 8 }, () => new OneEuroFilter(PARAMS));
        const soloAlt = new OneEuroFilter(PARAMS);
        let t = history.startMs;
        let prevT = t;
        history.steps.forEach((step, n) => {
          const coordsA = flat(step.quad);
          const coordsB = coordsA.slice();
          coordsB[index] = alt[n];
          const quadB = [0, 1, 2, 3].map((i) => ({ x: coordsB[2 * i], y: coordsB[2 * i + 1] })) as unknown as Quad;

          const outA = flat(a.update(step.quad, t));
          const outB = flat(b.update(quadB, t));
          // Same dt the smoother uses: 0 on the first update, then the elapsed seconds.
          const dtSec = n === 0 ? 0 : (t - prevT) / 1000;
          for (let k = 0; k < 8; k++) {
            if (k !== index) expect(outB[k]).toBe(outA[k]);
            expect(outA[k]).toBe(solo[k].filter(coordsA[k], dtSec));
          }
          expect(outB[index]).toBe(soloAlt.filter(coordsB[index], dtSec));
          prevT = t;
          t += step.dtMs;
        });
      }),
      { numRuns: 200 },
    );
  });
});
