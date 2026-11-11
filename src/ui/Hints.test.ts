import { describe, expect, it } from 'vitest';
import type { PortalState } from '../portal/PortalController.ts';
import { FRAME_SVG, HINT_FRAME, hintKind, type HintKind } from './Hints.ts';

describe('hintKind (14.6)', () => {
  const cases: Array<[PortalState, boolean, HintKind]> = [
    ['closed', false, 'frame'],
    ['closed', true, 'none'],
    ['opening', false, 'none'],
    ['opening', true, 'none'],
    ['open', false, 'none'],
    ['open', true, 'none'],
    ['closing', false, 'none'],
    ['closing', true, 'none'],
  ];

  it.each(cases)('portal=%s screenVisible=%s -> %s', (portal, screenVisible, expected) => {
    expect(hintKind(portal, screenVisible)).toBe(expected);
  });
});

describe('frame hint assets', () => {
  it('frame icon is a decorative hint-icon SVG with no visible text', () => {
    expect(FRAME_SVG).toContain('class="hint-icon"');
    expect(FRAME_SVG).toContain('aria-hidden="true"');
    expect(FRAME_SVG).not.toMatch(/<text/);
  });

  it('has a non-empty screen-reader label', () => {
    expect(HINT_FRAME.length).toBeGreaterThan(0);
  });
});
