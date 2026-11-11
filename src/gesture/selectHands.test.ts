import { describe, expect, it } from 'vitest';
import type { HandResult, Landmark } from '../inference/HandTracker.ts';
import { NO_HANDS, selectHands } from './GestureDetector.ts';

const STALE_MS = 500;

function hand(x: number): Landmark[] {
  return Array.from({ length: 21 }, (_v, i) => ({ x, y: i / 20, z: 0 }));
}

function sample(timestampMs: number): HandResult {
  const hands = [hand(0.3), hand(0.7)];
  return { landmarks: hands[0], hands, timestampMs };
}

describe('selectHands', () => {
  it('returns NO_HANDS when there is no sample', () => {
    expect(selectHands(undefined, 1000, true, STALE_MS)).toBe(NO_HANDS);
  });

  it('keeps a sample exactly 500 ms old', () => {
    const s = sample(1000);
    expect(selectHands(s, 1500, true, STALE_MS)).toBe(s.hands);
  });

  it('drops a sample 501 ms old', () => {
    expect(selectHands(sample(1000), 1501, true, STALE_MS)).toBe(NO_HANDS);
  });

  it('returns NO_HANDS when the hand model is unavailable', () => {
    expect(selectHands(sample(1000), 1000, false, STALE_MS)).toBe(NO_HANDS);
  });

  it('returns the hands of a fresh sample', () => {
    const s = sample(1000);
    const out = selectHands(s, 1010, true, STALE_MS);
    expect(out).toBe(s.hands);
    expect(out).toHaveLength(2);
  });

  it('NO_HANDS is empty and frozen', () => {
    expect(NO_HANDS).toHaveLength(0);
    expect(Object.isFrozen(NO_HANDS)).toBe(true);
  });
});
