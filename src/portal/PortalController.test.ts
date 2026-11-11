import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Landmark } from '../inference/HandTracker.ts';
import {
  INDEX_TIP, THUMB_TIP, alignCycle, extractCorners, mirror, orderCorners, validateQuad, type Quad, type Vec2,
} from './geometry.ts';
import { CornerSmoother } from './oneEuro.ts';
import { PortalController, type PortalInput, type PortalState, type PortalView } from './PortalController.ts';
import { resolvePortalConfig, type PortalParams } from './portalConfig.ts';

// ---------------------------------------------------------------------------
// Shared hand builders, input generator and reference helpers
// ---------------------------------------------------------------------------

const RUNS = { numRuns: 200 };
/** Per-test timeout for the heaviest property blocks, which can pass Vitest's 5 s default under load. */
const HEAVY_TIMEOUT_MS = 20_000;

/** Default params (CONFIG); timing fields are overridden per run. minArea 0.02, minAspect 0.25. */
const BASE: PortalParams = resolvePortalConfig();

/** Kind of hand input on one update. Only `good` passes the Quad_Validator. */
export type HandsKind = 'good' | 'tiny' | 'bowtie' | 'nan' | 'none';

export interface Step {
  readonly gestureActive: boolean;
  readonly kind: HandsKind;
  /** Hand list handed to the controller (unmirrored landmark space). */
  readonly hands: readonly (readonly Landmark[])[];
  /** Time step from the previous update in ms (≥ 0). */
  readonly dt: number;
}

export interface Scenario {
  readonly params: PortalParams;
  readonly startMs: number;
  readonly steps: readonly Step[];
}

/** A 21-landmark hand with filler landmarks and the given index and thumb tips. */
function hand(indexTip: Vec2, thumbTip: Vec2): Landmark[] {
  const lm: Landmark[] = [];
  for (let i = 0; i < 21; i++) lm.push({ x: 0.5, y: 0.5, z: 0 });
  lm[INDEX_TIP] = { x: indexTip.x, y: indexTip.y, z: 0.1 };
  lm[THUMB_TIP] = { x: thumbTip.x, y: thumbTip.y, z: -0.1 };
  return lm;
}

/**
 * Two hands whose index / thumb tips form `screenQuad` (Screen_Space) after the Mirror_Transform.
 * `perm[i]` is the screen corner placed in slot i of [hand0 index, hand0 thumb, hand1 index, hand1 thumb].
 */
export function handsForQuad(screenQuad: readonly Vec2[], perm: readonly number[] = [0, 1, 2, 3]): Landmark[][] {
  const unmirror = (p: Vec2): Vec2 => ({ x: 1 - p.x, y: p.y });
  const s = perm.map((i) => unmirror(screenQuad[i]));
  return [hand(s[0], s[1]), hand(s[2], s[3])];
}

function rect(x: number, y: number, w: number, h: number): Quad {
  return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
}

const perm4 = fc.shuffledSubarray([0, 1, 2, 3], { minLength: 4, maxLength: 4 });

/** Valid rectangle: area ≥ 0.04 > minArea, aspect ≥ 1/3 > minAspect. */
const goodQuad = fc.record({
  x: fc.double({ min: 0.05, max: 0.3, noNaN: true }),
  y: fc.double({ min: 0.05, max: 0.3, noNaN: true }),
  w: fc.double({ min: 0.2, max: 0.6, noNaN: true }),
  h: fc.double({ min: 0.2, max: 0.6, noNaN: true }),
}).map(({ x, y, w, h }) => rect(x, y, w, h));

/** Rectangle with area ≤ 0.01 < minArea. */
const tinyQuad = fc.record({
  x: fc.double({ min: 0.1, max: 0.8, noNaN: true }),
  y: fc.double({ min: 0.1, max: 0.8, noNaN: true }),
  w: fc.double({ min: 0.01, max: 0.1, noNaN: true }),
  h: fc.double({ min: 0.01, max: 0.1, noNaN: true }),
}).map(({ x, y, w, h }) => rect(x, y, w, h));

/**
 * Crossed frame: a triangle plus a point inside it. No ordering of these points is convex,
 * so the validator always rejects it (a reflex corner after Convex_Order).
 */
const bowtieQuad = fc.record({
  x: fc.double({ min: 0.05, max: 0.3, noNaN: true }),
  y: fc.double({ min: 0.05, max: 0.3, noNaN: true }),
  s: fc.double({ min: 0.3, max: 0.6, noNaN: true }),
}).map(({ x, y, s }): Vec2[] => [
  { x, y }, { x: x + s, y }, { x: x + 0.5 * s, y: y + s }, { x: x + 0.5 * s, y: y + 0.3 * s },
]);

/** A valid rectangle with one coordinate replaced by NaN or ±Infinity. */
const nanQuad = fc.tuple(goodQuad, fc.integer({ min: 0, max: 7 }), fc.constantFrom(NaN, Infinity, -Infinity))
  .map(([q, k, bad]): Vec2[] => q.map((p, i) => (i === k >> 1 ? (k & 1 ? { x: p.x, y: bad } : { x: bad, y: p.y }) : p)));

/** No usable pair of hands: none, one hand, or one hand too short. */
const noHands: fc.Arbitrary<Landmark[][]> = fc.constantFrom<Landmark[][]>(
  [],
  [hand({ x: 0.3, y: 0.3 }, { x: 0.4, y: 0.4 })],
  [hand({ x: 0.3, y: 0.3 }, { x: 0.4, y: 0.4 }), hand({ x: 0.6, y: 0.6 }, { x: 0.7, y: 0.7 }).slice(0, 20)],
);

const handsFor = (q: fc.Arbitrary<readonly Vec2[]>): fc.Arbitrary<Landmark[][]> =>
  fc.tuple(q, perm4).map(([quad, perm]) => handsForQuad(quad, perm));

const handsByKind: { readonly [K in HandsKind]: fc.Arbitrary<Landmark[][]> } = {
  good: handsFor(goodQuad),
  tiny: handsFor(tinyQuad),
  bowtie: handsFor(bowtieQuad),
  nan: handsFor(nanQuad),
  none: noHands,
};

/** Time steps that hit 0, 1, grace ± 1, anim ± 1 and cooldown ± 1 often, plus random values. */
function dtArb(p: PortalParams): fc.Arbitrary<number> {
  const edges = [0, 1, p.graceMs - 1, p.graceMs, p.graceMs + 1, p.animMs - 1, p.animMs, p.animMs + 1,
    p.closeCooldownMs - 1, p.closeCooldownMs, p.closeCooldownMs + 1].map((v) => Math.max(0, v));
  return fc.oneof(
    { weight: 3, arbitrary: fc.constantFrom(...edges) },
    { weight: 2, arbitrary: fc.integer({ min: 0, max: 400 }) },
  );
}

const kindArb: fc.Arbitrary<HandsKind> = fc.oneof(
  { weight: 4, arbitrary: fc.constant<HandsKind>('good') },
  { weight: 1, arbitrary: fc.constantFrom<HandsKind>('tiny', 'bowtie', 'nan', 'none') },
);

function stepArb(p: PortalParams, gestureActive: boolean, kind: HandsKind): fc.Arbitrary<Step> {
  return fc.tuple(dtArb(p), handsByKind[kind]).map(([dt, hands]): Step => ({ gestureActive, kind, hands, dt }));
}

/**
 * Steps come in runs of 1 to 8 updates with the same gesture flag and hands kind, so failing runs
 * outlast the grace, close animations complete and reopen attempts meet the cooldown.
 */
function stepsArb(p: PortalParams): fc.Arbitrary<Step[]> {
  const run = fc.record({
    gestureActive: fc.oneof({ weight: 3, arbitrary: fc.constant(true) }, { weight: 1, arbitrary: fc.constant(false) }),
    kind: kindArb,
    length: fc.integer({ min: 1, max: 8 }),
  }).chain(({ gestureActive, kind, length }) =>
    fc.array(stepArb(p, gestureActive, kind), { minLength: length, maxLength: length }));
  return fc.array(run, { minLength: 1, maxLength: 16 }).map((runs) => runs.flat());
}

/** Timing overrides on top of BASE; each field in its accepted range. */
export interface TimingRanges {
  readonly cooldown?: fc.Arbitrary<number>;
  readonly grace?: fc.Arbitrary<number>;
  readonly anim?: fc.Arbitrary<number>;
}

export function scenarioArb(r: TimingRanges = {}): fc.Arbitrary<Scenario> {
  return fc.record({
    closeCooldownMs: r.cooldown ?? fc.integer({ min: 0, max: 2000 }),
    graceMs: r.grace ?? fc.integer({ min: 0, max: 1000 }),
    animMs: r.anim ?? fc.integer({ min: 1, max: 1000 }),
  }).chain((t) => {
    const params: PortalParams = { ...BASE, ...t };
    return fc.record({
      params: fc.constant(params),
      startMs: fc.integer({ min: 0, max: 100_000 }),
      steps: stepsArb(params),
    });
  });
}

/** Absolute controller inputs for a scenario (non-decreasing nowMs). */
export function inputsOf(s: Scenario): PortalInput[] {
  let now = s.startMs;
  return s.steps.map((st) => {
    now += st.dt;
    return { gestureActive: st.gestureActive, hands: st.hands, nowMs: now };
  });
}

/** Reference: does this update pass the gesture and Quad_Validator conditions (4.1, 8.5)? */
export function isGoodUpdate(step: Step): boolean {
  return step.gestureActive && step.kind === 'good';
}

/** Reference: may a closed portal open on this update (4.1 to 4.3, 4.6)? */
export function refMayOpen(step: Step, nowMs: number, closeTimeMs: number | null, cooldownMs: number): boolean {
  return isGoodUpdate(step) && (closeTimeMs === null || nowMs - closeTimeMs >= cooldownMs);
}

export interface Trace {
  readonly before: PortalState;
  readonly closeTimeBefore: number | null;
  readonly input: PortalInput;
  readonly step: Step;
  readonly view: PortalView;
}

/** Runs a scenario through a fresh controller and records each update. */
export function runScenario(s: Scenario): Trace[] {
  const c = new PortalController(s.params);
  const inputs = inputsOf(s);
  return inputs.map((input, i) => {
    const before = c.view.state;
    const closeTimeBefore = c.closeTimeMs;
    const view = c.update(input);
    return { before, closeTimeBefore, input, step: s.steps[i], view };
  });
}

// ---------------------------------------------------------------------------
// Property 18
// ---------------------------------------------------------------------------

describe('PortalController open conditions', () => {
  // Feature: portal-gesture, Property 18: Portal opens only on a good update after the cooldown
  it('opens from closed exactly on good updates after the cooldown; otherwise stays closed at scale 0', () => {
    fc.assert(
      fc.property(scenarioArb(), (s) => {
        for (const t of runScenario(s)) {
          if (t.before !== 'closed') continue;
          const mayOpen = refMayOpen(t.step, t.input.nowMs, t.closeTimeBefore, s.params.closeCooldownMs);
          if (mayOpen) {
            expect(t.view.state).toBe('opening');
          } else {
            expect(t.view.state).toBe('closed');
            expect(t.view.scale).toBe(0);
          }
        }
      }),
      RUNS,
    );
  }, HEAVY_TIMEOUT_MS);
});

// ---------------------------------------------------------------------------
// Property 19
// ---------------------------------------------------------------------------

/**
 * Reference corner pipeline (design decision 3): extract → mirror → order → align → smooth →
 * validate, with the smoother reset on every update that starts closed (7.6). Returns the
 * validator-accepted smoothed quad of each update, or null when the update fails.
 */
function acceptedQuads(s: Scenario, traces: readonly Trace[]): (Quad | null)[] {
  const smoother = new CornerSmoother(s.params.smooth);
  return traces.map((t) => {
    if (!t.input.gestureActive) return null;
    const raw = extractCorners(t.input.hands);
    if (raw === null) return null;
    const ordered = orderCorners(raw.map(mirror));
    if (t.before === 'closed') smoother.reset();
    const smoothed = smoother.update(alignCycle(smoother.last, ordered), t.input.nowMs);
    const check = validateQuad(smoothed, s.params.minArea, s.params.minAspect);
    return check.ok ? check.quad : null;
  });
}

describe('PortalController displayed quad provenance', () => {
  // Feature: portal-gesture, Property 19: The displayed quad always comes from an accepted update
  it('view.quad is null until the first opening, then is the accepted smoothed quad of the latest good opening/open update', () => {
    fc.assert(
      fc.property(scenarioArb(), (s) => {
        const traces = runScenario(s);
        const accepted = acceptedQuads(s, traces);
        let prevQuad: Quad | null = null;
        let everOpened = false;
        traces.forEach((t, i) => {
          const q = t.view.quad;
          const openedNow = t.before === 'closed' && t.view.state === 'opening';
          if (openedNow) everOpened = true;

          if (!everOpened) {
            // Null until the first opening (4.6).
            expect(q).toBeNull();
          } else if (openedNow || t.before === 'opening' || t.before === 'open') {
            // 9.2: replaced by the accepted smoothed quad on a good update.
            // 8.6, 8.9, 9.3: unchanged on a failing update.
            const a = accepted[i];
            if (a !== null) expect(q).toEqual(a);
            else expect(q).toBe(prevQuad);
          } else {
            // Closing (9.7) and staying closed keep the last accepted quad.
            expect(q).toBe(prevQuad);
          }

          // Updates that can never be accepted (gesture off, no usable hands, non-finite corners)
          // never change the quad, and the opening update is a good update in the reference sense.
          if (q !== prevQuad) {
            expect(t.step.gestureActive).toBe(true);
            expect(t.step.kind === 'none' || t.step.kind === 'nan').toBe(false);
          }
          if (openedNow) expect(isGoodUpdate(t.step)).toBe(true);

          // Every displayed quad passes the Quad_Validator (8.6).
          if (q !== null) expect(validateQuad(q, s.params.minArea, s.params.minAspect).ok).toBe(true);
          prevQuad = q;
        });
      }),
      RUNS,
    );
  }, HEAVY_TIMEOUT_MS);
});

// ---------------------------------------------------------------------------
// Property 20
// ---------------------------------------------------------------------------

describe('PortalController scale invariant', () => {
  // Feature: portal-gesture, Property 20: Portal_Scale invariant and exact animation ends
  it('scale stays in [0, 1], matches closed/open, is monotone per animation and hits 0 and 1 exactly at the animation end', () => {
    fc.assert(
      fc.property(scenarioArb({ anim: fc.integer({ min: 1, max: 1000 }) }), (s) => {
        const animMs = s.params.animMs;
        let prevScale = 0;
        let openStart: number | null = null;
        let closeStart: number | null = null;
        for (const t of runScenario(s)) {
          const { scale, state } = t.view;
          const now = t.input.nowMs;

          // Range and end-state values (9.10).
          expect(scale).toBeGreaterThanOrEqual(0);
          expect(scale).toBeLessThanOrEqual(1);
          if (state === 'closed') expect(scale).toBe(0);
          if (state === 'open') expect(scale).toBe(1);

          if (t.before === 'closed' && state === 'opening') {
            // The opening update starts at scale 0 (4.1, 9.1).
            openStart = now;
            expect(scale).toBe(0);
          } else if (t.before === 'opening') {
            expect(openStart).not.toBeNull();
            const ended = now >= (openStart as number) + animMs;
            if (state === 'closing') {
              // Grace expired on this update: the close starts from the current scale (9.5).
              expect(scale).toBe(prevScale);
            } else {
              // Opening scale never decreases and ends exactly at 1 on the first update past the end (9.1).
              expect(scale).toBeGreaterThanOrEqual(prevScale);
              expect(state).toBe(ended ? 'open' : 'opening');
              if (ended) expect(scale).toBe(1);
            }
          } else if (t.before === 'closing') {
            expect(closeStart).not.toBeNull();
            const ended = now >= (closeStart as number) + animMs;
            // Closing scale never increases and ends exactly at 0, closed, on the first update past the end (9.6).
            expect(scale).toBeLessThanOrEqual(prevScale);
            expect(state).toBe(ended ? 'closed' : 'closing');
            if (ended) expect(scale).toBe(0);
          }

          if ((t.before === 'opening' || t.before === 'open') && state === 'closing') {
            closeStart = now;
            expect(scale).toBe(prevScale);
          }
          prevScale = scale;
        }
      }),
      RUNS,
    );
  }, HEAVY_TIMEOUT_MS);
});

// ---------------------------------------------------------------------------
// Property 21
// ---------------------------------------------------------------------------

/** Replacement inputs for one update: any gesture flag and hands kind, biased towards good. */
const altInputArb: fc.Arbitrary<{ gestureActive: boolean; hands: Landmark[][] }> = fc.record({
  gestureActive: fc.oneof({ weight: 3, arbitrary: fc.constant(true) }, { weight: 1, arbitrary: fc.constant(false) }),
  kind: kindArb,
}).chain(({ gestureActive, kind }) => handsByKind[kind].map((hands) => ({ gestureActive, hands })));

describe('PortalController grace period and closing', () => {
  // Feature: portal-gesture, Property 21: Grace timing and closing are input-independent
  it('enters closing exactly on the first failing update more than grace after the run start; good updates clear the run', () => {
    fc.assert(
      fc.property(scenarioArb({ grace: fc.integer({ min: 0, max: 1000 }) }), (s) => {
        const traces = runScenario(s);
        const accepted = acceptedQuads(s, traces);
        let failStart: number | null = null;
        let prevScale = 0;
        traces.forEach((t, i) => {
          const now = t.input.nowMs;
          const { state, scale } = t.view;
          if (t.before === 'opening' || t.before === 'open') {
            if (accepted[i] !== null) {
              // 9.4: a good update keeps opening/open, never lowers the scale, and clears the run.
              expect(state === 'opening' || state === 'open').toBe(true);
              expect(scale).toBeGreaterThanOrEqual(prevScale);
              failStart = null;
            } else {
              // 9.3, 8.6: the run starts at its first failing update; 9.5: close strictly after grace.
              if (failStart === null) failStart = now;
              const expired = now - failStart > s.params.graceMs;
              if (expired) {
                expect(state).toBe('closing');
                failStart = null;
              } else {
                expect(state === 'opening' || state === 'open').toBe(true);
                expect(scale).toBeGreaterThanOrEqual(prevScale);
              }
            }
          } else {
            // Closed and closing never enter closing from a grace run; a fresh open starts with no run.
            expect(t.before === 'closed' && state === 'closing').toBe(false);
            failStart = null;
          }
          prevScale = scale;
        });
      }),
      RUNS,
    );
  });

  // Feature: portal-gesture, Property 21: Grace timing and closing are input-independent
  it('inputs during closing change no later state, scale or quad', () => {
    const arb = scenarioArb({ grace: fc.integer({ min: 0, max: 1000 }) }).chain((s) =>
      fc.tuple(fc.constant(s), fc.array(altInputArb, { minLength: s.steps.length, maxLength: s.steps.length })));
    fc.assert(
      fc.property(arb, ([s, alts]) => {
        const base = runScenario(s);
        // Same time steps; every update that starts in closing gets different inputs (9.7).
        const altSteps: Step[] = s.steps.map((st, i) =>
          base[i].before === 'closing'
            ? { ...st, gestureActive: alts[i].gestureActive, hands: alts[i].hands, kind: 'none' }
            : st);
        const alt = runScenario({ ...s, steps: altSteps });
        expect(alt.map((t) => t.view.state)).toEqual(base.map((t) => t.view.state));
        expect(alt.map((t) => t.view.scale)).toEqual(base.map((t) => t.view.scale));
        expect(alt.map((t) => t.view.quad)).toEqual(base.map((t) => t.view.quad));
      }),
      RUNS,
    );
  });
});

// ---------------------------------------------------------------------------
// Property 22
// ---------------------------------------------------------------------------

/** A bad-time update: non-finite nowMs, or nowMs strictly below the previous update's. */
type BadTime = { readonly kind: 'nonFinite'; readonly value: number } | { readonly kind: 'backwards'; readonly backMs: number };

const badTimeArb: fc.Arbitrary<BadTime> = fc.oneof(
  fc.constantFrom(NaN, Infinity, -Infinity).map((value): BadTime => ({ kind: 'nonFinite', value })),
  fc.integer({ min: 1, max: 5000 }).map((backMs): BadTime => ({ kind: 'backwards', backMs })),
);

/** Inserted after the update at `after` (−1 = before the first update), with arbitrary hands. */
interface BadInsert {
  readonly after: number;
  readonly time: BadTime;
  readonly gestureActive: boolean;
  readonly hands: Landmark[][];
}

function badInsertArb(stepCount: number): fc.Arbitrary<BadInsert> {
  return fc.record({
    after: fc.integer({ min: -1, max: stepCount - 1 }),
    time: badTimeArb,
    alt: altInputArb,
  }).map(({ after, time, alt }) => ({ after, time, ...alt }));
}

/** Snapshot of a view for value comparison (state, scale, quad). */
function snap(v: PortalView): { state: PortalState; scale: number; quad: Quad | null } {
  return { state: v.state, scale: v.scale, quad: v.quad };
}

describe('PortalController determinism and bad time', () => {
  // Feature: portal-gesture, Property 22: Controller determinism and bad time
  it('two controllers fed the same inputs produce identical view sequences', () => {
    fc.assert(
      fc.property(scenarioArb(), (s) => {
        const inputs = inputsOf(s);
        const a = new PortalController(s.params);
        const b = new PortalController(s.params);
        const va = inputs.map((input) => snap(a.update(input)));
        const vb = inputs.map((input) => snap(b.update(input)));
        expect(va).toEqual(vb);
        expect(snap(a.view)).toEqual(snap(b.view));
        expect(a.closeTimeMs).toBe(b.closeTimeMs);
      }),
      RUNS,
    );
  });

  // Feature: portal-gesture, Property 22: Controller determinism and bad time
  it('NaN, ±Infinity or backwards nowMs returns the previous view unchanged and leaves later views identical', () => {
    const arb = scenarioArb().chain((s) =>
      fc.tuple(fc.constant(s), fc.array(badInsertArb(s.steps.length), { minLength: 1, maxLength: 6 })));
    fc.assert(
      fc.property(arb, ([s, inserts]) => {
        const inputs = inputsOf(s);
        const base = runScenario(s).map((t) => snap(t.view));

        const c = new PortalController(s.params);
        const insertsAfter = (i: number): BadInsert[] => inserts.filter((ins) => ins.after === i);
        const applyBad = (i: number): void => {
          for (const ins of insertsAfter(i)) {
            const prevNow = i >= 0 ? inputs[i].nowMs : s.startMs;
            const nowMs = ins.time.kind === 'nonFinite' ? ins.time.value : prevNow - ins.time.backMs;
            // Before the first update there is no previous nowMs; only non-finite times count as bad there.
            if (i < 0 && ins.time.kind === 'backwards') continue;
            const before = c.view;
            const closeBefore = c.closeTimeMs;
            const v = c.update({ gestureActive: ins.gestureActive, hands: ins.hands, nowMs });
            // 9.9: the previous view is returned unchanged.
            expect(v).toBe(before);
            expect(c.view).toBe(before);
            expect(c.closeTimeMs).toBe(closeBefore);
          }
        };

        applyBad(-1);
        const withBad = inputs.map((input, i) => {
          const v = snap(c.update(input));
          applyBad(i);
          return v;
        });
        // 9.8, 9.9: the later sequence matches the run without the bad updates.
        expect(withBad).toEqual(base);
      }),
      RUNS,
    );
  });
});

// ---------------------------------------------------------------------------
// Example tests: scripted lifecycle cases (4.5, 4.6, 4.7, 7.1, 7.6)
// ---------------------------------------------------------------------------

const FRAME_A: Quad = rect(0.2, 0.2, 0.5, 0.4);
const FRAME_B: Quad = rect(0.3, 0.25, 0.4, 0.5);
const TIMING: PortalParams = { ...BASE, closeCooldownMs: 300, graceMs: 200, animMs: 150 };

/** The Convex_Order of the mirrored corners of `hands`, i.e. the raw quad before smoothing. */
function rawOrdered(hands: readonly (readonly Landmark[])[]): Quad {
  const raw = extractCorners(hands);
  if (raw === null) throw new Error('hands have no corners');
  return orderCorners(raw.map(mirror));
}

function expectQuadNear(actual: Quad | null, expected: readonly Vec2[], tol: number): void {
  expect(actual).not.toBeNull();
  (actual as Quad).forEach((p, i) => {
    expect(Math.abs(p.x - expected[i].x)).toBeLessThanOrEqual(tol);
    expect(Math.abs(p.y - expected[i].y)).toBeLessThanOrEqual(tol);
  });
}

/**
 * Drives a controller from closed to open with good FRAME_A updates, then fails until the close
 * animation completes. Returns the nowMs of the last update (the close time).
 */
function openThenClose(c: PortalController, p: PortalParams, startMs: number, dt: number): number {
  const good = handsForQuad(FRAME_A);
  let now = startMs;
  c.update({ gestureActive: true, hands: good, nowMs: now });
  while (c.view.state !== 'open') {
    now += dt;
    c.update({ gestureActive: true, hands: good, nowMs: now });
  }
  let guard = 0;
  // Cast: TS narrows the getter to 'open' after the loop above.
  while ((c.view.state as PortalState) !== 'closed') {
    now += dt;
    c.update({ gestureActive: false, hands: [], nowMs: now });
    if (++guard > 1000) throw new Error('portal never closed');
  }
  expect(p.closeCooldownMs).toBeGreaterThan(0);
  return now;
}

describe('PortalController scripted lifecycle examples', () => {
  it('the first good update after start opens with no cooldown (4.6)', () => {
    const c = new PortalController({ ...TIMING, closeCooldownMs: 2000 });
    expect(c.view).toEqual({ state: 'closed', scale: 0, quad: null });
    expect(c.closeTimeMs).toBeNull();
    const v = c.update({ gestureActive: true, hands: handsForQuad(FRAME_A), nowMs: 0 });
    expect(v.state).toBe('opening');
    expect(v.scale).toBe(0);
    expectQuadNear(v.quad, FRAME_A, 1e-9);
  });

  it('continuous good input after a close reopens exactly closeCooldownMs after the close (4.5)', () => {
    const c = new PortalController(TIMING);
    const closeMs = openThenClose(c, TIMING, 1000, 25);
    expect(c.closeTimeMs).toBe(closeMs);

    // Good gesture and valid quad on every update from the close on; the flag never drops (no new hold).
    const good = handsForQuad(FRAME_B);
    let opened: number | null = null;
    for (let now = closeMs + 10; now <= closeMs + 600 && opened === null; now += 10) {
      const v = c.update({ gestureActive: true, hands: good, nowMs: now });
      if (now - closeMs < TIMING.closeCooldownMs) {
        expect(v.state).toBe('closed');
        expect(v.scale).toBe(0);
      } else if (v.state === 'opening') {
        opened = now;
      }
    }
    expect(opened).toBe(closeMs + TIMING.closeCooldownMs);
  });

  it('the first quad after a close and reopen equals the raw ordered corners (7.6)', () => {
    const c = new PortalController(TIMING);
    const closeMs = openThenClose(c, TIMING, 0, 33);
    const hands = handsForQuad(FRAME_B, [2, 0, 3, 1]);
    const v = c.update({ gestureActive: true, hands, nowMs: closeMs + TIMING.closeCooldownMs });
    expect(v.state).toBe('opening');
    // The smoother was reset at the close, so nothing of FRAME_A is blended in.
    expectQuadNear(v.quad, rawOrdered(hands), 1e-9);
  });

  it('empty hands from the open state close the portal after grace plus animation (4.7)', () => {
    const c = new PortalController(TIMING);
    const good = handsForQuad(FRAME_A);
    let now = 0;
    c.update({ gestureActive: true, hands: good, nowMs: now });
    while (c.view.state !== 'open') {
      now += 10;
      c.update({ gestureActive: true, hands: good, nowMs: now });
    }
    const openQuad = c.view.quad;

    // Hand model unavailable: an empty hand list (and so no active gesture) on every update.
    const failStart = now + 10;
    let closingAt: number | null = null;
    let closedAt: number | null = null;
    for (now = failStart; now <= failStart + 1000 && closedAt === null; now += 10) {
      const v = c.update({ gestureActive: false, hands: [], nowMs: now });
      expect(v.quad).toBe(openQuad);
      if (closingAt === null) {
        if (now - failStart > TIMING.graceMs) {
          expect(v.state).toBe('closing');
          closingAt = now;
        } else {
          expect(v.state).toBe('open');
          expect(v.scale).toBe(1);
        }
      } else if (now - closingAt >= TIMING.animMs) {
        expect(v.state).toBe('closed');
        expect(v.scale).toBe(0);
        closedAt = now;
      } else {
        expect(v.state).toBe('closing');
      }
    }
    expect(closingAt).toBe(failStart + TIMING.graceMs + 10);
    expect(closedAt).toBe((closingAt as number) + TIMING.animMs);
    expect(c.closeTimeMs).toBe(closedAt);

    // It stays closed at scale 0 while the hand list stays empty.
    for (let i = 0; i < 20; i++) {
      now += 50;
      const v = c.update({ gestureActive: false, hands: [], nowMs: now });
      expect(v.state).toBe('closed');
      expect(v.scale).toBe(0);
    }
  });

  it('a one-step rotation of the ordered cycle does not pull smoothed corners toward their neighbours (7.1)', () => {
    // A nearly level frame: the two top corners differ in y by ±1e-4, so tiny noise swaps
    // which top corner the Corner_Orderer puts first.
    const TL = { x: 0.2, y: 0.3 };
    const TR = { x: 0.7, y: 0.3 };
    const BR = { x: 0.7, y: 0.7 };
    const BL = { x: 0.2, y: 0.7 };
    const frame = (k: number): Vec2[] => {
      const d = k % 2 === 0 ? 1e-4 : -1e-4;
      return [{ x: TL.x, y: TL.y - d }, { x: TR.x, y: TR.y + d }, BR, BL];
    };
    const physical = [TL, TR, BR, BL];

    // Sanity check: the orderer output really rotates by one between consecutive frames.
    const o0 = rawOrdered(handsForQuad(frame(0)));
    const o1 = rawOrdered(handsForQuad(frame(1)));
    expect(o0[0].x).toBeCloseTo(TL.x, 9);
    expect(o1[0].x).toBeCloseTo(TR.x, 9);

    const c = new PortalController(TIMING);
    const first = c.update({ gestureActive: true, hands: handsForQuad(frame(0)), nowMs: 0 });
    // Positions as first seen: each physical corner keeps its slot from here on.
    const slots = (first.quad as Quad).map((p) =>
      physical.reduce((best, q) => (Math.hypot(q.x - p.x, q.y - p.y) < Math.hypot(best.x - p.x, best.y - p.y) ? q : best)));
    for (let k = 1; k <= 60; k++) {
      const v = c.update({ gestureActive: true, hands: handsForQuad(frame(k)), nowMs: k * 33 });
      expect(v.state === 'opening' || v.state === 'open').toBe(true);
      // Every smoothed corner stays within 1e-3 of its own physical corner (neighbours are ≥ 0.4 away).
      expectQuadNear(v.quad, slots, 1e-3);
    }
  });
});
