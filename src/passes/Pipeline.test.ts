import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BACKGROUND_IDS, MASK_IDS, type BackgroundId, type MaskId } from '../app/sceneOptions.ts';
import type { PortalState } from '../portal/PortalController.ts';
import type { FrameState, RenderPass } from './Pass.ts';
import { Pipeline, type PipelinePasses } from './Pipeline.ts';
import { twosIndex } from './twos.ts';

type PassKey = keyof PipelinePasses;

const COMIC_ORDER: readonly PassKey[] = ['background', 'figure', 'mask', 'grade'];

/** Spy passes sharing one call log. The mask spy is gated on head.valid like the real one. */
function makeSpies(): { passes: PipelinePasses; log: PassKey[]; resizes: Array<[PassKey, number, number]> } {
  const log: PassKey[] = [];
  const resizes: Array<[PassKey, number, number]> = [];
  const spy = (name: PassKey, enabled: (f: FrameState) => boolean = () => true): RenderPass => ({
    name,
    init: () => {},
    enabled,
    render: () => {
      log.push(name);
    },
    resize: (w, h) => {
      resizes.push([name, w, h]);
    },
    dispose: () => {},
  });
  const passes: PipelinePasses = {
    feed: spy('feed'),
    background: spy('background'),
    figure: spy('figure'),
    mask: spy('mask', (f) => f.head.valid),
    grade: spy('grade'),
    composite: spy('composite'),
  };
  return { passes, log, resizes };
}

/** Minimal FrameState: only the fields the Pipeline and the spies read. */
function frameStub(
  nowMs: number,
  state: PortalState,
  background: BackgroundId,
  faceValid = true,
  mask: MaskId = 'skull',
): FrameState {
  return {
    nowMs,
    twos: twosIndex(nowMs),
    background,
    mask,
    portal: { state, scale: state === 'open' ? 1 : 0.5, quad: null },
    head: { valid: faceValid, x: 0, y: 0, size: 0, roll: 0, yaw: 0, jaw: 0 },
  } as unknown as FrameState;
}

/** The controller's legal transitions (plus holds, generated separately). */
const NEXT_STATES: Record<PortalState, readonly PortalState[]> = {
  closed: ['opening'],
  opening: ['open', 'closing'],
  open: ['closing'],
  closing: ['closed'],
};

interface Step {
  dt: number;
  advance: number; // 0 = hold; otherwise pick NEXT_STATES[(advance - 1) % n]
  /** A background / mask pick this frame (may equal the current one = no change). */
  bgPick: BackgroundId | null;
  maskPick: MaskId | null;
  resize: { w: number; h: number } | null;
  faceValid: boolean;
}

const stepArb: fc.Arbitrary<Step> = fc.record({
  dt: fc.double({ min: 6, max: 40, noNaN: true }),
  // Mostly holds so that active runs last several seconds.
  advance: fc.oneof({ weight: 30, arbitrary: fc.constant(0) }, { weight: 1, arbitrary: fc.integer({ min: 1, max: 2 }) }),
  bgPick: fc.option(fc.constantFrom(...BACKGROUND_IDS), { freq: 60 }),
  maskPick: fc.option(fc.constantFrom(...MASK_IDS), { freq: 60 }),
  resize: fc.option(fc.record({ w: fc.integer({ min: 1, max: 4096 }), h: fc.integer({ min: 1, max: 4096 }) }), {
    freq: 60,
  }),
  faceValid: fc.integer({ min: 0, max: 9 }).map((n) => n !== 0),
});

describe('Pipeline', () => {
  // Feature: portal-gesture, Property 30: Pipeline schedule
  it('Property 30: closed runs only the feed; active runs the comic scene on twos, then the composite once', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1e6, noNaN: true }),
        fc.constantFrom(...BACKGROUND_IDS),
        fc.array(stepArb, { minLength: 1, maxLength: 400 }),
        (startMs, startBg, steps) => {
          const { passes, log, resizes } = makeSpies();
          const pipeline = new Pipeline(passes);

          let now = startMs;
          let state: PortalState = 'closed';
          let bg = startBg;
          let mask: MaskId = 'skull';
          // Reference model.
          let prevBg: BackgroundId | null = null;
          let prevMask: MaskId | null = null;
          let prevActive = false;
          let lastComicTwos: number | null = null;
          // Per active frame: time, whether the comic scene ran, whether it was steady (no open / resize / background or mask change).
          const active: Array<{ t: number; comic: boolean; steady: boolean; run: number }> = [];
          let run = 0; // id of the current contiguous active run

          for (const s of steps) {
            now += s.dt;
            if (s.advance > 0) {
              const options: readonly PortalState[] = NEXT_STATES[state];
              state = options[(s.advance - 1) % options.length];
            }
            if (s.bgPick) bg = s.bgPick;
            if (s.maskPick) mask = s.maskPick;
            let resized = false;
            if (s.resize) {
              const before = resizes.length;
              pipeline.resize(s.resize.w, s.resize.h);
              resized = true;
              // Every pass is told the new size exactly once.
              expect(resizes.slice(before).map((r) => r[0]).sort()).toEqual(
                (['feed', 'background', 'figure', 'mask', 'grade', 'composite'] as PassKey[]).sort(),
              );
              for (const r of resizes.slice(before)) expect([r[1], r[2]]).toEqual([s.resize.w, s.resize.h]);
            }

            const picked = bg !== prevBg || mask !== prevMask;
            prevBg = bg;
            prevMask = mask;
            const isActive = state !== 'closed';
            const justOpened = isActive && !prevActive;
            const twos = twosIndex(now);

            log.length = 0;
            pipeline.render(frameStub(now, state, bg, s.faceValid, mask));

            if (!isActive) {
              expect(log).toEqual(['feed']);
              lastComicTwos = null;
            } else {
              const comic = justOpened || resized || picked || lastComicTwos === null || twos !== lastComicTwos;
              const expected: PassKey[] = comic
                ? COMIC_ORDER.filter((k) => k !== 'mask' || s.faceValid)
                : [];
              expected.push('composite');
              expect(log).toEqual(expected);
              if (comic) lastComicTwos = twos;
              if (justOpened) run++;
              active.push({ t: now, comic, steady: !justOpened && !resized && !picked, run });
            }
            prevActive = isActive;
          }

          // Steady state: every 1 s window [t, t + 1000) of one active run, fully covered by
          // frames and free of opens, resizes and background / mask changes, has 11 to 13 comic renders.
          for (let i = 0; i < active.length; i++) {
            const end = active[i].t + 1000;
            const covered = active.some((a, k) => k > i && a.run === active[i].run && a.t >= end);
            if (!covered) continue;
            const win = active.filter((a, k) => k >= i && a.run === active[i].run && a.t < end);
            if (!win.every((a) => a.steady)) continue;
            const renders = win.filter((a) => a.comic).length;
            expect(renders).toBeGreaterThanOrEqual(11);
            expect(renders).toBeLessThanOrEqual(13);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('renders the comic scene 12 times per second while open at 60 Hz', () => {
    const { passes, log } = makeSpies();
    const pipeline = new Pipeline(passes);
    let grades = 0;
    let composites = 0;
    for (let i = 0; i < 360; i++) {
      const now = 10_000 + i * (1000 / 60);
      log.length = 0;
      pipeline.render(frameStub(now, i === 0 ? 'opening' : 'open', 'sunburst'));
      grades += log.filter((k) => k === 'grade').length;
      composites += log.filter((k) => k === 'composite').length;
    }
    // 6 s at 12 fps, plus at most one for the opening frame landing mid twos frame.
    expect(grades).toBeGreaterThanOrEqual(72);
    expect(grades).toBeLessThanOrEqual(73);
    expect(composites).toBe(360);
  });

  it('runs only the feed while closed, for any background and mask, across changes and a resize', () => {
    const { passes, log } = makeSpies();
    const pipeline = new Pipeline(passes);
    // Backgrounds and masks changing (or not) every frame, with a resize midway.
    const bgSequence: BackgroundId[] = [...BACKGROUND_IDS, 'plainRoom', 'sunburst', 'sunburst', 'hellfire', 'plainRoom', 'moonlit'];
    const perFrame: PassKey[][] = [];
    for (let i = 0; i < bgSequence.length; i++) {
      if (i === 6) pipeline.resize(1280, 720);
      log.length = 0;
      // Steps of 50 ms so the twos index changes every frame or two.
      pipeline.render(frameStub(5_000 + i * 50, 'closed', bgSequence[i], i % 3 !== 0, MASK_IDS[i % MASK_IDS.length]));
      perFrame.push([...log]);
    }
    for (const calls of perFrame) expect(calls).toEqual(['feed']);
    const all = perFrame.flat();
    for (const k of [...COMIC_ORDER, 'composite'] as PassKey[]) expect(all).not.toContain(k);
  });
});
