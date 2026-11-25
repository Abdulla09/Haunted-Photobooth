import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { PortalState } from '../portal/PortalController.ts';
import {
  HINT_FIRST_DELAY_MS,
  HINT_FRAME,
  HINT_IDLE_MS,
  HINT_RETURNING_IDLE_MS,
  HINT_SVG,
  hintDelayMs,
  hintVisible,
  type HintInput,
} from './Hints.ts';

const base: HintInput = {
  portal: 'closed',
  screenVisible: false,
  handsVisible: false,
  busy: false,
  everOpened: false,
  hadActivity: false,
  idleMs: 0,
};

describe('hint delay', () => {
  it('first visit: right after start, then after the short idle once hands were seen', () => {
    expect(hintDelayMs(false, false)).toBe(HINT_FIRST_DELAY_MS);
    expect(hintDelayMs(false, true)).toBe(HINT_IDLE_MS);
  });
  it('returning users (a portal was opened before) only after the long idle', () => {
    expect(hintDelayMs(true, false)).toBe(HINT_RETURNING_IDLE_MS);
    expect(hintDelayMs(true, true)).toBe(HINT_RETURNING_IDLE_MS);
    expect(HINT_RETURNING_IDLE_MS).toBeGreaterThan(HINT_IDLE_MS);
  });
});

describe('hintVisible (14.6)', () => {
  it('shows on a first visit once the start delay has passed', () => {
    expect(hintVisible({ ...base, idleMs: HINT_FIRST_DELAY_MS - 1 })).toBe(false);
    expect(hintVisible({ ...base, idleMs: HINT_FIRST_DELAY_MS })).toBe(true);
  });
  it('shows again after the idle delay once hands were seen', () => {
    const seen = { ...base, hadActivity: true };
    expect(hintVisible({ ...seen, idleMs: HINT_IDLE_MS - 1 })).toBe(false);
    expect(hintVisible({ ...seen, idleMs: HINT_IDLE_MS })).toBe(true);
  });
  it('hides while hands are tracked, the portal is active, a screen is up, or the UI is busy', () => {
    const idle = { ...base, idleMs: 1e9 };
    expect(hintVisible({ ...idle, handsVisible: true })).toBe(false);
    for (const portal of ['opening', 'open', 'closing'] as PortalState[]) expect(hintVisible({ ...idle, portal })).toBe(false);
    expect(hintVisible({ ...idle, screenVisible: true })).toBe(false);
    expect(hintVisible({ ...idle, busy: true })).toBe(false);
    expect(hintVisible({ ...idle, idleMs: Number.NaN })).toBe(false);
  });
  it('never shows unless every blocking condition is clear and the delay passed', () => {
    fc.assert(
      fc.property(
        fc.record({
          portal: fc.constantFrom<PortalState>('closed', 'opening', 'open', 'closing'),
          screenVisible: fc.boolean(),
          handsVisible: fc.boolean(),
          busy: fc.boolean(),
          everOpened: fc.boolean(),
          hadActivity: fc.boolean(),
          idleMs: fc.integer({ min: 0, max: 60_000 }),
        }),
        (i) => {
          const clear = i.portal === 'closed' && !i.screenVisible && !i.handsVisible && !i.busy;
          expect(hintVisible(i)).toBe(clear && i.idleMs >= hintDelayMs(i.everOpened, i.hadActivity));
        },
      ),
    );
  });
});

describe('hint assets', () => {
  it('is a decorative SVG animation with no visible text', () => {
    expect(HINT_SVG).toContain('class="hint-anim"');
    expect(HINT_SVG).toContain('aria-hidden="true"');
    expect(HINT_SVG).not.toMatch(/<text/);
    // Two hands and the portal border.
    expect(HINT_SVG.match(/class="hint-hand"/g)).toHaveLength(2);
    expect(HINT_SVG).toContain('hp-core');
  });
  it('has a non-empty screen-reader label', () => {
    expect(HINT_FRAME.length).toBeGreaterThan(0);
  });
});
