import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CLIP_LENGTHS } from '../recorder/clipLength';
import { CLIP_OPTIONS, clipFromId, clipId } from './clipPicker';
import { pickerKey, stripLeft } from './pickerNav';
import { BACKGROUND_OPTIONS, MASK_OPTIONS } from './scenePickers';

describe('picker keyboard navigation', () => {
  it('arrows move focus with wrap-around on both axes', () => {
    expect(pickerKey('ArrowRight', 0, 6)).toEqual({ kind: 'focus', index: 1 });
    expect(pickerKey('ArrowDown', 5, 6)).toEqual({ kind: 'focus', index: 0 });
    expect(pickerKey('ArrowLeft', 0, 6)).toEqual({ kind: 'focus', index: 5 });
    expect(pickerKey('ArrowUp', 3, 6)).toEqual({ kind: 'focus', index: 2 });
  });

  it('Home / End jump to the ends; Escape and Tab close; other keys are ignored', () => {
    expect(pickerKey('Home', 3, 4)).toEqual({ kind: 'focus', index: 0 });
    expect(pickerKey('End', 0, 4)).toEqual({ kind: 'focus', index: 3 });
    expect(pickerKey('Escape', 2, 4)).toEqual({ kind: 'close' });
    expect(pickerKey('Tab', 2, 4)).toEqual({ kind: 'close' });
    expect(pickerKey('Enter', 2, 4)).toBeNull();
    expect(pickerKey('b', 2, 4)).toBeNull();
  });

  it('focus from outside the strip (index -1) starts at an end', () => {
    expect(pickerKey('ArrowRight', -1, 4)).toEqual({ kind: 'focus', index: 0 });
    expect(pickerKey('ArrowLeft', -1, 4)).toEqual({ kind: 'focus', index: 3 });
  });

  it('works for the three-option timer strip', () => {
    expect(pickerKey('ArrowRight', 2, CLIP_OPTIONS.length)).toEqual({ kind: 'focus', index: 0 });
    expect(pickerKey('End', 0, CLIP_OPTIONS.length)).toEqual({ kind: 'focus', index: 2 });
  });
});

describe('option strip placement', () => {
  it('centres the strip on its button when there is room', () => {
    expect(stripLeft(500, 200, 1180, 12)).toBe(400);
  });
  it('clamps a strip near either edge inside the padding (timer on the left, mask on the right)', () => {
    expect(stripLeft(40, 260, 820, 12)).toBe(12);
    expect(stripLeft(800, 540, 820, 12)).toBe(820 - 12 - 540);
  });
  it('a strip wider than the room starts at the padding; bad input never throws', () => {
    expect(stripLeft(300, 900, 820, 12)).toBe(12);
    expect(stripLeft(Number.NaN, 200, 820, 12)).toBe(12);
  });
  it('property: a strip that fits always stays fully inside the host', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -500, max: 2500, noNaN: true }),
        fc.integer({ min: 40, max: 700 }),
        fc.integer({ min: 320, max: 2000 }),
        (anchor, w, hostW) => {
          fc.pre(w <= hostW - 24);
          const x = stripLeft(anchor, w, hostW, 12);
          expect(x).toBeGreaterThanOrEqual(12);
          expect(x + w).toBeLessThanOrEqual(hostW - 12 + 1e-9);
        },
      ),
    );
  });
});

describe('picker options', () => {
  it('one labelled icon option per background and mask, in cycle order', () => {
    expect(BACKGROUND_OPTIONS.map((o) => o.id)).toEqual([
      'sunburst',
      'moonlit',
      'graveyard',
      'hellfire',
      'cursedTv',
      'plainRoom',
    ]);
    expect(MASK_OPTIONS.map((o) => o.id)).toEqual(['skull', 'pumpkin', 'plague', 'mummy']);
    for (const o of [...BACKGROUND_OPTIONS, ...MASK_OPTIONS]) {
      expect(o.label.length).toBeGreaterThan(0);
      expect(o.icon).toMatch(/^<svg [^>]*aria-hidden="true"/);
      // Icons are pure shapes: no text elements.
      expect(o.icon).not.toMatch(/<text/);
    }
  });

  it('timer options are 5 / 10 / 15 s stopwatches with the numeral, ids round-trip', () => {
    expect(CLIP_OPTIONS.map((o) => o.id)).toEqual(['5', '10', '15']);
    for (const [i, o] of CLIP_OPTIONS.entries()) {
      const s = CLIP_LENGTHS[i];
      expect(o.label).toBe(`${s} seconds`);
      expect(o.icon).toMatch(/^<svg [^>]*aria-hidden="true"/);
      expect(o.icon).toContain(`>${s}</text>`);
      expect(o.thumb).toBeUndefined();
      expect(clipFromId(clipId(s))).toBe(s);
    }
    expect(clipFromId('7')).toBe(10);
  });
});
