import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { trapIndex } from './HelpOverlay';

describe('help dialog focus trap', () => {
  it('Tab wraps forward, Shift+Tab backward', () => {
    expect(trapIndex(0, 3, false)).toBe(1);
    expect(trapIndex(2, 3, false)).toBe(0);
    expect(trapIndex(0, 3, true)).toBe(2);
    expect(trapIndex(0, 1, false)).toBe(0);
  });
  it('focus outside the dialog enters at the first (or last) element; nothing focusable gives -1', () => {
    expect(trapIndex(-1, 3, false)).toBe(0);
    expect(trapIndex(-1, 3, true)).toBe(2);
    expect(trapIndex(0, 0, false)).toBe(-1);
  });
  it('property: the next index is always inside the list', () => {
    fc.assert(
      fc.property(fc.integer({ min: -2, max: 12 }), fc.integer({ min: 1, max: 10 }), fc.boolean(), (cur, n, back) => {
        const i = trapIndex(cur, n, back);
        expect(i).toBeGreaterThanOrEqual(0);
        expect(i).toBeLessThan(n);
      }),
    );
  });
});
