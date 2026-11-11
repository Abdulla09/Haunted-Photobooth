import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { GestureDetector, NO_HANDS } from './GestureDetector.ts';
import { countLPose, isLPose } from './framePose.ts';
import type { Landmark } from '../inference/HandTracker.ts';

const HOLD_MS = 300;

/** A hand-built L pose (index up, other fingers curled, thumb out). */
function lHand(): Landmark[] {
  const hand: Landmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  const set = (i: number, x: number, y: number): void => {
    hand[i] = { x, y, z: 0 };
  };
  set(0, 0.5, 0.9);
  set(6, 0.5, 0.6);
  set(8, 0.5, 0.4);
  for (const [pip, tip] of [[10, 12], [14, 16], [18, 20]]) {
    set(pip, 0.55, 0.7);
    set(tip, 0.55, 0.8);
  }
  set(17, 0.6, 0.85);
  set(3, 0.4, 0.8);
  set(4, 0.25, 0.8);
  return hand;
}

/** The L hand with the index curled down (not an L pose). */
function curledIndexHand(): Landmark[] {
  const hand = lHand();
  hand[8] = { x: 0.5, y: 0.7, z: 0 };
  return hand;
}

/** An L hand cut to 20 landmarks (not an L pose). */
function shortHand(): Landmark[] {
  return lHand().slice(0, 20);
}

const HANDS = { l: lHand(), curled: curledIndexHand(), short: shortHand() } as const;
type HandKind = keyof typeof HANDS;

const handListArb = fc.array(fc.constantFrom<HandKind>('l', 'l', 'curled', 'short'), {
  minLength: 0,
  maxLength: 3,
});
const stepArb = fc.oneof(
  fc.constantFrom(0, HOLD_MS - 1, HOLD_MS),
  fc.integer({ min: 0, max: 2 * HOLD_MS }),
);

describe('GestureDetector', () => {
  const two = [lHand(), lHand()];

  it('uses hands whose L-pose classification is known', () => {
    expect(isLPose(HANDS.l)).toBe(true);
    expect(isLPose(HANDS.curled)).toBe(false);
    expect(isLPose(HANDS.short)).toBe(false);
  });

  // Feature: portal-gesture, Property 3: Frame_Gesture matches the run-length model
  it('Property 3: active matches a reference run-length model', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100_000 }),
        fc.array(fc.tuple(handListArb, stepArb), { minLength: 1, maxLength: 40 }),
        (startMs, steps) => {
          const d = new GestureDetector(HOLD_MS);
          let nowMs = startMs;
          let runStart: number | null = null;
          for (const [kinds, dt] of steps) {
            nowMs += dt;
            const hands = kinds.map((k) => HANDS[k]);
            const twoL = kinds.length === 2 && kinds.every((k) => k === 'l');
            if (!twoL) runStart = null;
            else if (runStart === null) runStart = nowMs;
            const expected = runStart !== null && nowMs - runStart >= HOLD_MS;
            const got = d.update(hands, nowMs);
            expect(got.active).toBe(expected);
            expect(got.lPoseCount).toBe(countLPose(hands));
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('is not active one millisecond before the hold and active at the hold', () => {
    const d = new GestureDetector(HOLD_MS);
    expect(d.update(two, 1000)).toEqual({ active: false, lPoseCount: 2 });
    expect(d.update(two, 1000 + HOLD_MS - 1).active).toBe(false);
    expect(d.update(two, 1000 + HOLD_MS).active).toBe(true);
    expect(d.update(two, 2000).active).toBe(true);
  });

  it('a failing update clears the run and the hold restarts at the next run', () => {
    const d = new GestureDetector(HOLD_MS);
    d.update(two, 0);
    expect(d.update([lHand(), curledIndexHand()], 100)).toEqual({ active: false, lPoseCount: 1 });
    expect(d.update(two, 200).active).toBe(false);
    expect(d.update(two, 200 + HOLD_MS - 1).active).toBe(false);
    expect(d.update(two, 200 + HOLD_MS).active).toBe(true);
    expect(d.update(NO_HANDS, 600)).toEqual({ active: false, lPoseCount: 0 });
    expect(d.update(two, 700).active).toBe(false);
  });

  it('a backwards nowMs update with two L poses starts a new run at its own nowMs, inactive', () => {
    const d = new GestureDetector(HOLD_MS);
    d.update(two, 1000);
    expect(d.update(two, 1400).active).toBe(true);
    expect(d.update(two, 500)).toEqual({ active: false, lPoseCount: 2 });
    expect(d.update(two, 500 + HOLD_MS - 1).active).toBe(false);
    expect(d.update(two, 500 + HOLD_MS).active).toBe(true);
  });
});
