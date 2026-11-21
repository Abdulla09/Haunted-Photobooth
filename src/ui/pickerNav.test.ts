import { describe, expect, it } from 'vitest';
import { pickerKey } from './pickerNav';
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
});

describe('picker options', () => {
  it('one labelled icon option per background and mask, in cycle order', () => {
    expect(BACKGROUND_OPTIONS.map((o) => o.id)).toEqual([
      'sunburst',
      'moonlit',
      'graveyard',
      'hellfire',
      'cursedTv',
      'bloodRed',
      'plainRoom',
    ]);
    expect(MASK_OPTIONS.map((o) => o.id)).toEqual(['skull', 'pumpkin', 'plague', 'mummy', 'stalker']);
    for (const o of [...BACKGROUND_OPTIONS, ...MASK_OPTIONS]) {
      expect(o.label.length).toBeGreaterThan(0);
      expect(o.icon).toMatch(/^<svg [^>]*aria-hidden="true"/);
      // Icons are pure shapes: no text elements.
      expect(o.icon).not.toMatch(/<text/);
    }
  });
});
