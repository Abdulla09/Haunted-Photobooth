import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isLPose } from '../gesture/framePose.ts';
import { poseHand } from '../gesture/handFixtures.ts';
import { quadArea, validateQuad } from '../portal/geometry.ts';
import type { PortalState } from '../portal/PortalController.ts';
import { resolvePortalConfig } from '../portal/portalConfig.ts';
import { artPoint, gestureArt, INDEX_TIP, LEFT_ORIGIN, portalCorners, RIGHT_ORIGIN, THUMB_TIP } from './gestureArt.ts';
import {
  HINT_FIRST_DELAY_MS,
  HINT_FRAME,
  HINT_IDLE_MS,
  HINT_MAX_OPENS,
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
  opens: 0,
  dismissed: false,
  hadActivity: false,
  idleMs: 0,
};

describe('hint delay', () => {
  it('first visit: right after start, then after the longer idle once hands were seen', () => {
    expect(hintDelayMs(0, false)).toBe(HINT_FIRST_DELAY_MS);
    expect(hintDelayMs(0, true)).toBe(HINT_IDLE_MS);
    expect(HINT_IDLE_MS).toBeGreaterThanOrEqual(15000);
  });
  it('after a portal was opened, only after the long idle', () => {
    expect(hintDelayMs(1, false)).toBe(HINT_RETURNING_IDLE_MS);
    expect(hintDelayMs(1, true)).toBe(HINT_RETURNING_IDLE_MS);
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
  it('never again once dismissed or after a couple of portals', () => {
    const idle = { ...base, idleMs: 1e9 };
    expect(hintVisible({ ...idle, dismissed: true })).toBe(false);
    expect(hintVisible({ ...idle, opens: HINT_MAX_OPENS - 1 })).toBe(true);
    expect(hintVisible({ ...idle, opens: HINT_MAX_OPENS })).toBe(false);
    expect(HINT_MAX_OPENS).toBe(2);
  });
  it('hides while hands are tracked, the portal is active, a screen is up, or the UI is busy', () => {
    const idle = { ...base, idleMs: 1e9 };
    expect(hintVisible({ ...idle, handsVisible: true })).toBe(false);
    for (const portal of ['opening', 'open', 'closing'] as PortalState[]) expect(hintVisible({ ...idle, portal })).toBe(false);
    expect(hintVisible({ ...idle, screenVisible: true })).toBe(false);
    expect(hintVisible({ ...idle, busy: true })).toBe(false);
    expect(hintVisible({ ...idle, idleMs: Number.NaN })).toBe(false);
    expect(hintVisible({ ...idle, opens: Number.NaN })).toBe(false);
  });
  it('never shows unless every blocking condition is clear and the delay passed', () => {
    fc.assert(
      fc.property(
        fc.record({
          portal: fc.constantFrom<PortalState>('closed', 'opening', 'open', 'closing'),
          screenVisible: fc.boolean(),
          handsVisible: fc.boolean(),
          busy: fc.boolean(),
          opens: fc.integer({ min: 0, max: 5 }),
          dismissed: fc.boolean(),
          hadActivity: fc.boolean(),
          idleMs: fc.integer({ min: 0, max: 120_000 }),
        }),
        (i) => {
          const clear = i.portal === 'closed' && !i.screenVisible && !i.handsVisible && !i.busy && !i.dismissed && i.opens < HINT_MAX_OPENS;
          expect(hintVisible(i)).toBe(clear && i.idleMs >= hintDelayMs(i.opens, i.hadActivity));
        },
      ),
    );
  });
});

describe('gesture illustration', () => {
  it('is a decorative SVG animation with no visible text', () => {
    expect(HINT_SVG).toContain('class="gesture-art hint-anim"');
    expect(HINT_SVG).toContain('aria-hidden="true"');
    expect(HINT_SVG).not.toMatch(/<text/);
    // Two hands, four fingertip markers and the portal border.
    expect(HINT_SVG.match(/class="ga-hand /g)).toHaveLength(2);
    expect(HINT_SVG.match(/class="ga-tip"/g)).toHaveLength(4);
    expect(HINT_SVG).toContain('ga-core');
  });

  it('copies get their own glow filter id', () => {
    expect(gestureArt('a', 'one')).toContain('id="ga-glow-one"');
    expect(gestureArt('a', 'two')).toContain('url(#ga-glow-two)');
  });

  it('draws the portal exactly between the four fingertips, like the app', () => {
    const q = portalCorners();
    expect(q[0]).toEqual(artPoint(INDEX_TIP, LEFT_ORIGIN, false));
    expect(q[1]).toEqual(artPoint(INDEX_TIP, RIGHT_ORIGIN, true));
    expect(q[2]).toEqual(artPoint(THUMB_TIP, RIGHT_ORIGIN, true));
    expect(q[3]).toEqual(artPoint(THUMB_TIP, LEFT_ORIGIN, false));
    // Index tips on top, thumbs pointing in toward each other below.
    expect(q[0].y).toBeLessThan(q[3].y);
    expect(q[3].x).toBeGreaterThan(LEFT_ORIGIN.x);
    expect(q[2].x).toBeLessThan(RIGHT_ORIGIN.x);
    // On a 240 x 142 view the shape passes the app's quad checks.
    const norm = q.map((p) => ({ x: p.x / 240, y: (p.y - 28) / 142 })) as unknown as Parameters<typeof quadArea>[0];
    const cfg = resolvePortalConfig();
    expect(validateQuad(norm, cfg.minArea, cfg.minAspect).ok).toBe(true);
    // Every corner of the polygon in the markup is a fingertip.
    for (const p of q) expect(HINT_SVG).toContain(`cx="${Math.round(p.x * 10) / 10}" cy="${Math.round(p.y * 10) / 10}"`);
  });

  it('the pose drawn (index up, thumb out, three fingers curled) is an L for the classifier', () => {
    expect(isLPose(poseHand({ cx: 0.3, cy: 0.7 }), undefined, 16 / 9)).toBe(true);
  });

  it('has a non-empty screen-reader label', () => {
    expect(HINT_FRAME.length).toBeGreaterThan(0);
  });
});
