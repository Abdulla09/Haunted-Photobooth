import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { CLOTH_REFS, CLOTH_TONE, clothDistance, clothMatch, clothRefValid, clothSamplePoints, neckHideScore, type Rgb } from './clothTone.ts';
import { HEAD_ZONE, headZone } from './headZone.ts';
import { skinScore } from './skinTone.ts';

const rgb = (hex: string): Rgb => [0, 2, 4].map((i) => parseInt(hex.slice(i + 1, i + 3), 16) / 255) as unknown as Rgb;
const refs = (...hex: string[]): Rgb[] => hex.map(rgb);
/** The shader hides at smoothstep(0.15, 0.45, score). */
const HIDDEN = 0.45, KEPT = 0.15;

// Shirt references as sampled below the neck: lit and shaded parts.
const WHITE = refs('#F4F3EF', '#D9D8D3', '#B9B8B4');
const NAVY = refs('#1B2A4E', '#0F1A33');
const RED = refs('#C4202C', '#9A1520');

describe('neckHideScore (neck region, no shadow rule)', () => {
  const hide = (hex: string, r: readonly Rgb[]): number => neckHideScore(rgb(hex), r, 0, 1);

  it('hides dark, low-saturation neck skin in shadow above a white crew neck', () => {
    // Greyish shadowed skin: the skin box alone misses these (the reason for the clothing test).
    const grey = ['#3B3632', '#463E36', '#2E2620'];
    for (const hex of grey) expect(skinScore(...rgb(hex))).toBeLessThan(0.45);
    for (const hex of [...grey, '#3A2C22', '#4A3B2E', '#4A4038']) expect(hide(hex, WHITE)).toBeGreaterThan(HIDDEN);
  });

  it('hides the dark inside of a white collar opening', () => {
    for (const hex of ['#241E1A', '#1A1714', '#2F2B28']) expect(hide(hex, WHITE)).toBeGreaterThan(HIDDEN);
  });

  it('keeps white, navy and red shirts, lit and in their own shade', () => {
    for (const hex of ['#FFFFFF', '#E8E7E2', '#A9A8A4', '#8E8D8A']) expect(hide(hex, WHITE)).toBeLessThan(KEPT);
    for (const hex of ['#1B2A4E', '#22335C', '#0A1226']) expect(hide(hex, NAVY)).toBeLessThan(KEPT);
    for (const hex of ['#C4202C', '#D8303A', '#7A1018']) expect(hide(hex, RED)).toBeLessThan(KEPT);
  });

  it('hides dark shadowed skin above a navy shirt (chroma differs)', () => {
    expect(hide('#3A2C22', NAVY)).toBeGreaterThan(HIDDEN);
  });

  it('hides everything that is not skin-free clothing when there are no references', () => {
    expect(hide('#FFFFFF', [])).toBe(1);
  });

  it('still hides skin (skin box) whatever the clothing', () => {
    expect(neckHideScore(rgb('#C68863'), refs('#C68863'), 0, 0)).toBeGreaterThan(HIDDEN);
    expect(neckHideScore(rgb('#C68863'), WHITE, 0, 1)).toBeGreaterThan(HIDDEN);
  });

  it('keeps a white T-shirt in deep fold shade against its lit part only', () => {
    const lit = refs('#F4F3EF');
    for (const hex of ['#9A9995', '#7D7C79']) expect(hide(hex, lit)).toBeLessThan(KEPT);
  });

  it('keeps warm-lit white fabric although it falls in the skin box, and uses it as a reference', () => {
    const warm = ['#F2E6D8', '#E0D2C2'];
    for (const hex of warm) expect(skinScore(...rgb(hex))).toBeGreaterThan(HIDDEN);
    expect(clothRefValid(rgb(warm[0]), 0.9)).toBe(true);
    for (const hex of warm) expect(hide(hex, refs(warm[0]))).toBeLessThan(KEPT);
    // Pale skin is not neutral: still hidden above that shirt.
    expect(hide('#F0C8B4', refs(warm[0]))).toBeGreaterThan(HIDDEN);
  });

  it('keeps darker shirt pixels connected to the shirt below (coherence), but not the dark inside of the collar', () => {
    const lit = refs('#F4F3EF');
    const shade = rgb('#5E5D5A');
    expect(neckHideScore(shade, lit, 0, 1, 0)).toBeGreaterThan(KEPT);
    expect(neckHideScore(shade, lit, 0, 1, 1)).toBeLessThan(KEPT);
    for (const hex of ['#241E1A', '#1A1714']) expect(neckHideScore(rgb(hex), WHITE, 0, 1, 1)).toBeGreaterThan(HIDDEN);
    // Coherence never hides more.
    fc.assert(
      fc.property(fc.tuple(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true })), fc.double({ min: 0, max: 1, noNaN: true }), (c, below) => {
        expect(neckHideScore(c, WHITE, 0, 1, below)).toBeLessThanOrEqual(neckHideScore(c, WHITE, 0, 1, 0) + 1e-12);
      }),
    );
  });
});

describe('clothDistance / clothMatch', () => {
  it('is zero on itself, penalizes darker more than lighter, and tolerates uniform shading of a coloured shirt', () => {
    const col = fc.tuple(fc.double({ min: 0.05, max: 1, noNaN: true }), fc.double({ min: 0.05, max: 1, noNaN: true }), fc.double({ min: 0.05, max: 1, noNaN: true }));
    fc.assert(
      fc.property(col, (a) => {
        expect(clothDistance(a, a)).toBeCloseTo(0, 12);
      }),
    );
    // A pixel darker than the reference counts more than one lighter by the same ratio.
    const dark: Rgb = [0.25, 0.25, 0.25], grey: Rgb = [0.5, 0.5, 0.5];
    expect(clothDistance(dark, grey)).toBeGreaterThan(clothDistance(grey, dark));
    // A shirt at 70 % of its lit brightness still matches its lit colour (deep saturated colours in deeper shade need a shaded reference).
    fc.assert(
      fc.property(col, (a) => {
        const lit: Rgb = [a[0] * 0.9, a[1] * 0.9, a[2] * 0.9];
        const shade: Rgb = [lit[0] * 0.7, lit[1] * 0.7, lit[2] * 0.7];
        expect(1 - clothMatch(shade, [lit])).toBeLessThan(KEPT); // kept by the shader
      }),
    );
  });
});

describe('clothRefValid', () => {
  it('rejects skin and pixels off the person mask', () => {
    expect(clothRefValid(rgb('#C68863'), 1)).toBe(false);
    expect(clothRefValid(rgb('#FFFFFF'), 0.2)).toBe(false);
    expect(clothRefValid(rgb('#FFFFFF'), 0.9)).toBe(true);
    expect(clothRefValid(rgb('#0B1530'), 0.9)).toBe(true);
  });
});

describe('clothSamplePoints', () => {
  // Frontal face 55 cm away, column-major (mirrored == unmirrored for a frontal pose).
  const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -55, 1];
  const neck = headZone(m)!.neck!;

  it('puts every point below the neck bottom, left / right symmetric, in camera uv', () => {
    const pts = clothSamplePoints(neck, 16 / 9);
    expect(pts.length).toBe(CLOTH_REFS * 2);
    const bottomV = 1 - (neck.b[1] + 1) / 2; // camera uv y of the capsule bottom (top-row-first)
    for (let i = 0; i < CLOTH_REFS; i++) {
      expect(pts[i * 2]).toBeGreaterThan(0);
      expect(pts[i * 2 + 1]).toBeGreaterThanOrEqual(bottomV);
    }
    // Pairs (2, 3), (4, 5), ... mirror about the frontal axis (camera uv x = 0.5).
    for (let i = 2; i < CLOTH_REFS; i += 2) {
      expect(pts[i * 2] + pts[(i + 1) * 2]).toBeCloseTo(1, 6);
      expect(pts[i * 2 + 1]).toBeCloseTo(pts[(i + 1) * 2 + 1], 6);
    }
  });

  it('marks points outside the frame unused', () => {
    // Face near the bottom of the frame: the shirt is out of view.
    const low = [...m];
    low[13] = -24;
    const pts = clothSamplePoints(headZone(low)!.neck!, 16 / 9);
    expect(pts[1]).toBe(-1);
    expect(pts[0]).toBe(-1);
  });
});

describe('skin_cloth.glsl', () => {
  it('uses the same constants as CLOTH_TONE and CLOTH_REFS', () => {
    const src = readFileSync(new URL('../shaders/skin_cloth.glsl', import.meta.url), 'utf8');
    const num = (name: string): number => Number(new RegExp(`${name}\\s*=\\s*([\\d.]+)`).exec(src)?.[1]);
    const vec2 = (name: string): number[] => (new RegExp(`${name}\\s*=\\s*vec2\\(([\\d.]+),\\s*([\\d.]+)\\)`).exec(src) ?? []).slice(1).map(Number);
    expect(num('CLOTH_REFS')).toBe(CLOTH_REFS);
    expect(num('CLOTH_LUMA_W')).toBe(CLOTH_TONE.lumaWeight);
    expect(num('CLOTH_LUMA_W_DARKER')).toBe(CLOTH_TONE.lumaWeightDarker);
    expect(num('CLOTH_OFFSET')).toBe(CLOTH_TONE.offset);
    expect(vec2('CLOTH_MATCH')).toEqual([...CLOTH_TONE.match]);
    expect(num('CLOTH_MASK_MIN')).toBe(CLOTH_TONE.maskMin);
    expect(num('CLOTH_SKIN_MAX')).toBe(CLOTH_TONE.skinMax);
    expect(vec2('CLOTH_LIGHT_REF')).toEqual([...CLOTH_TONE.lightRef]);
    expect(vec2('CLOTH_LIGHT_DARKER')).toEqual([...CLOTH_TONE.lightDarker]);
    expect(num('CLOTH_LIGHT_KNEE')).toBe(CLOTH_TONE.lightKnee);
    expect(vec2('CLOTH_NEUTRAL')).toEqual([...CLOTH_TONE.neutral]);
    expect(num('CLOTH_LOOSE')).toBe(CLOTH_TONE.looseScale);
  });

  it('comic_figure.frag.glsl uses the same neckline and coherence constants', () => {
    const src = readFileSync(new URL('../shaders/comic_figure.frag.glsl', import.meta.url), 'utf8');
    const nums = (name: string): number[] => (new RegExp(`${name}\\s*=\\s*(?:vec\\d\\()?([\\d.,\\s]+)\\)?;`).exec(src)?.[1] ?? '').split(',').map(Number);
    const base = readFileSync(new URL('../shaders/neck_base.glsl', import.meta.url), 'utf8');
    const baseNum = (name: string): number => Number(new RegExp(`${name}\\s*=\\s*([\\d.]+);`).exec(base)?.[1]);
    expect([baseNum('NECK_LINE_SIDE'), baseNum('NECK_LINE_CENTRE')]).toEqual([HEAD_ZONE.neckLineSide, HEAD_ZONE.neckLineCentre]);
    expect(nums('NECK_CORNER_CM')).toEqual([HEAD_ZONE.neckCorner]);
    expect(nums('CLOTH_BELOW_CM')).toEqual([...CLOTH_TONE.belowCm]);
  });
});
