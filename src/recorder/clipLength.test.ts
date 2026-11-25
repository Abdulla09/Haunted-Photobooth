import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../app/config';
import {
  CLIP_LENGTHS,
  clipArcFraction,
  clipDurationMs,
  DEFAULT_CLIP_SECONDS,
  isClipSeconds,
  nextClipLength,
  parseClipLength,
} from './clipLength';
import { remainingSeconds } from './format';

describe('clip length', () => {
  it('cycles 5 -> 10 -> 15 -> 5 and restarts unknown values at 5', () => {
    expect(nextClipLength(5)).toBe(10);
    expect(nextClipLength(10)).toBe(15);
    expect(nextClipLength(15)).toBe(5);
    expect(nextClipLength(7)).toBe(5);
  });

  it('defaults to 10 s and parses only the offered lengths', () => {
    expect(DEFAULT_CLIP_SECONDS).toBe(10);
    expect(parseClipLength('5')).toBe(5);
    expect(parseClipLength('15')).toBe(15);
    for (const bad of [null, undefined, '', '7', '5.0', '1e1', 'ten', '-5', '150', ' ']) {
      expect(parseClipLength(bad)).toBe(DEFAULT_CLIP_SECONDS);
    }
  });

  it('gives the recorder the chosen length in ms, within the 15 s maximum', () => {
    expect(clipDurationMs(5)).toBe(5000);
    expect(clipDurationMs(10)).toBe(10000);
    expect(clipDurationMs(15)).toBe(15000);
    expect(clipDurationMs(60)).toBe(CONFIG.RECORD_DURATION_MS);
    expect(clipDurationMs(Number.NaN)).toBe(DEFAULT_CLIP_SECONDS * 1000);
    expect(remainingSeconds(0, clipDurationMs(5))).toBe(5);
    expect(remainingSeconds(4100, clipDurationMs(5))).toBe(1);
    expect(remainingSeconds(5000, clipDurationMs(5))).toBe(0);
  });

  it('fills the icon arc 1/3, 2/3, full', () => {
    expect(CLIP_LENGTHS.map(clipArcFraction)).toEqual([1 / 3, 2 / 3, 1]);
  });

  it('property: cycling three times returns to the start; every step is a valid length', () => {
    fc.assert(
      fc.property(fc.constantFrom(...CLIP_LENGTHS), (s) => {
        const a = nextClipLength(s);
        const b = nextClipLength(a);
        expect([a, b].every(isClipSeconds)).toBe(true);
        expect(new Set([s, a, b]).size).toBe(3);
        expect(nextClipLength(b)).toBe(s);
      }),
    );
  });

  it('property: any stored string parses to a valid length, and saved lengths round-trip', () => {
    fc.assert(
      fc.property(fc.string(), (v) => {
        const p = parseClipLength(v);
        expect(isClipSeconds(p)).toBe(true);
        expect(parseClipLength(String(p))).toBe(p);
      }),
    );
  });

  it('property: remaining seconds never exceed the clip length and reach 0 at its end', () => {
    fc.assert(
      fc.property(fc.constantFrom(...CLIP_LENGTHS), fc.double({ min: -1e6, max: 1e6, noNaN: true }), (s, t) => {
        const total = clipDurationMs(s);
        const r = remainingSeconds(t, total);
        expect(r).toBeGreaterThanOrEqual(0);
        expect(r).toBeLessThanOrEqual(s);
        if (t >= total) expect(r).toBe(0);
      }),
    );
  });
});
