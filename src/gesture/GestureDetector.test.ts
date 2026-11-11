import { describe, it, expect } from 'vitest';
import { GestureDetector, NO_HANDS } from './GestureDetector';
import { isLPose } from './framePose';
import type { Landmark } from '../inference/HandTracker';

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

/** The same hand with the index curled (not an L pose). */
function fistLike(): Landmark[] {
  const hand = lHand();
  hand[8] = { x: 0.5, y: 0.7, z: 0 };
  return hand;
}

describe('GestureDetector (Frame_Gesture smoke)', () => {
  const two = [lHand(), lHand()];

  it('uses hands that really are L poses', () => {
    expect(isLPose(lHand())).toBe(true);
    expect(isLPose(fistLike())).toBe(false);
  });

  it('activates after the hold and stays active while both L poses are held', () => {
    const d = new GestureDetector(300);
    expect(d.update(two, 1000)).toEqual({ active: false, lPoseCount: 2 });
    expect(d.update(two, 1299).active).toBe(false);
    expect(d.update(two, 1300).active).toBe(true);
    expect(d.update(two, 2000).active).toBe(true);
  });

  it('a failing update clears the run', () => {
    const d = new GestureDetector(300);
    d.update(two, 0);
    expect(d.update([lHand(), fistLike()], 100)).toEqual({ active: false, lPoseCount: 1 });
    expect(d.update(two, 200).active).toBe(false);
    expect(d.update(two, 499).active).toBe(false);
    expect(d.update(two, 500).active).toBe(true);
    expect(d.update(NO_HANDS, 600)).toEqual({ active: false, lPoseCount: 0 });
    expect(d.update([lHand()], 700).active).toBe(false);
  });

  it('backwards time with two L poses starts a new run, inactive', () => {
    const d = new GestureDetector(300);
    d.update(two, 1000);
    expect(d.update(two, 1400).active).toBe(true);
    expect(d.update(two, 500).active).toBe(false);
    expect(d.update(two, 799).active).toBe(false);
    expect(d.update(two, 800).active).toBe(true);
  });
});
