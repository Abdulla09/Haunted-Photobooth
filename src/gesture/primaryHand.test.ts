import { describe, expect, it } from 'vitest';
import { primaryHandIndex } from './primaryHand.ts';

describe('primaryHandIndex', () => {
  it('returns -1 without hands', () => {
    expect(primaryHandIndex(0, [])).toBe(-1);
  });

  it('picks the highest handedness score', () => {
    expect(primaryHandIndex(2, [0.7, 0.95])).toBe(1);
    expect(primaryHandIndex(2, [0.95, 0.7])).toBe(0);
  });

  it('breaks ties and missing scores toward the first result', () => {
    expect(primaryHandIndex(2, [0.9, 0.9])).toBe(0);
    expect(primaryHandIndex(2, [undefined, undefined])).toBe(0);
    expect(primaryHandIndex(2, [NaN, 0.5])).toBe(1);
    expect(primaryHandIndex(1, [undefined])).toBe(0);
  });
});
