import { describe, expect, it } from 'vitest';
import { lumRangeFromSamples, MIN_LUM_SPAN, MIN_PERSON_SAMPLES, smoothRange } from './lumStats.ts';

function samples(values: Array<[lum: number, mask: number]>): Uint8Array {
  const px = new Uint8Array(values.length * 4);
  values.forEach(([l, m], i) => {
    px[i * 4] = l;
    px[i * 4 + 1] = m;
    px[i * 4 + 3] = 255;
  });
  return px;
}

describe('lumRangeFromSamples', () => {
  it('returns null with too few person samples', () => {
    const v: Array<[number, number]> = [];
    for (let i = 0; i < MIN_PERSON_SAMPLES - 1; i++) v.push([100, 255]);
    for (let i = 0; i < 100; i++) v.push([100, 0]);
    expect(lumRangeFromSamples(samples(v))).toBeNull();
  });

  it('uses only masked pixels and ignores outliers via percentiles', () => {
    const v: Array<[number, number]> = [];
    for (let i = 0; i <= 100; i++) v.push([20 + i, 255]); // person: 20..120
    for (let i = 0; i < 200; i++) v.push([250, 0]); // bright background, unmasked
    const r = lumRangeFromSamples(samples(v))!;
    expect(r.lo).toBeCloseTo((20 + 5) / 255, 3);
    expect(r.hi).toBeCloseTo((20 + 95) / 255, 3);
  });

  it('enforces a minimum span on flat input', () => {
    const v: Array<[number, number]> = [];
    for (let i = 0; i < 64; i++) v.push([60, 255]);
    const r = lumRangeFromSamples(samples(v))!;
    expect(r.hi - r.lo).toBeCloseTo(MIN_LUM_SPAN, 6);
    expect(r.lo).toBeGreaterThanOrEqual(0);
    expect(r.hi).toBeLessThanOrEqual(1);
  });

  it('smoothRange interpolates', () => {
    expect(smoothRange({ lo: 0, hi: 1 }, { lo: 0.2, hi: 0.6 }, 0.5)).toEqual({ lo: 0.1, hi: 0.8 });
  });
});
