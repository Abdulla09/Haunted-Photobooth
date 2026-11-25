import { describe, expect, it } from 'vitest';
import { GestureDetector } from '../gesture/GestureDetector.ts';
import { frameHands } from '../gesture/handFixtures.ts';
import type { Landmark } from '../inference/HandTracker.ts';
import { PortalController } from './PortalController.ts';
import { resolvePortalConfig, type PortalParams } from './portalConfig.ts';

/**
 * End-to-end fixture sequences through GestureDetector + PortalController at
 * a 30 fps camera / render rate: how many frames until the portal starts
 * opening, now and with the previous settings (hold 300 ms, no drop
 * tolerance). Frame k is at k * 33.3 ms; the first frame showing the gesture is 1.
 */
const FRAME_MS = 1000 / 30;
const ASPECT = 16 / 9;

type Frame = readonly (readonly Landmark[])[];

function framesToOpen(seq: readonly Frame[], holdMs: number, dropMs: number, params: PortalParams = resolvePortalConfig()): number | null {
  const g = new GestureDetector(holdMs, dropMs);
  const p = new PortalController(params);
  for (let k = 0; k < seq.length; k++) {
    const nowMs = 1000 + k * FRAME_MS;
    const gesture = g.update(seq[k], nowMs, ASPECT);
    const view = p.update({ gestureActive: gesture.active, hands: seq[k], nowMs });
    if (view.state !== 'closed') return k + 1;
  }
  return null;
}

const cfg = resolvePortalConfig();
const NOW = { hold: cfg.frameHoldMs, drop: cfg.frameDropMs };
const BEFORE = { hold: 300, drop: 0 };
const hands = frameHands({ aspect: ASPECT });
const repeat = (f: Frame, n: number): Frame[] => Array.from({ length: n }, () => f);

describe('portal reactivity (fixture sequences, 30 fps)', () => {
  it('the fixture frame forms a portal: two L hands, a valid quad', () => {
    expect(framesToOpen(repeat(hands, 30), NOW.hold, NOW.drop)).not.toBeNull();
  });

  it('quick open: a steady frame opens on frame 6 (was 10)', () => {
    expect(framesToOpen(repeat(hands, 30), NOW.hold, NOW.drop)).toBe(6);
    expect(framesToOpen(repeat(hands, 30), BEFORE.hold, BEFORE.drop)).toBe(10);
  });

  it('one dropped frame (a hand missing at frame 3) does not restart the hold (was 13)', () => {
    const seq = repeat(hands, 30);
    seq[2] = [hands[0]];
    expect(framesToOpen(seq, NOW.hold, NOW.drop)).toBe(6);
    expect(framesToOpen(seq, BEFORE.hold, BEFORE.drop)).toBe(13);
  });

  it('two dropped frames in a row are still tolerated; a long gap is not', () => {
    const seq = repeat(hands, 30);
    seq[2] = [];
    seq[3] = [hands[1]];
    expect(framesToOpen(seq, NOW.hold, NOW.drop)).toBe(6);
    const gap = repeat(hands, 30);
    for (let k = 2; k < 8; k++) gap[k] = [];
    expect(framesToOpen(gap, NOW.hold, NOW.drop)).toBe(8 + 6);
  });

  it('tilted hands (25 degrees) open as fast as upright ones', () => {
    expect(framesToOpen(repeat(frameHands({ aspect: ASPECT, angleDeg: 25 }), 30), NOW.hold, NOW.drop)).toBe(6);
    expect(framesToOpen(repeat(frameHands({ aspect: ASPECT, angleDeg: -25 }), 30), NOW.hold, NOW.drop)).toBe(6);
  });

  it('a loosely bent pinky opens now; it never opened before', () => {
    const loose = frameHands({ aspect: ASPECT, fingers: ['curled', 'curled', 'straight'] });
    expect(framesToOpen(repeat(loose, 30), NOW.hold, NOW.drop)).toBe(6);
  });

  it('open hands, or a single L, never open the portal', () => {
    const open = frameHands({ aspect: ASPECT, fingers: ['straight', 'straight', 'straight'] });
    expect(framesToOpen(repeat(open, 60), NOW.hold, NOW.drop)).toBeNull();
    expect(framesToOpen(repeat([hands[0]], 60), NOW.hold, NOW.drop)).toBeNull();
  });

  it('a brief flash of the gesture (shorter than the hold) does not open', () => {
    const seq: Frame[] = [...repeat(hands, 4), ...repeat([], 26)];
    expect(framesToOpen(seq, NOW.hold, NOW.drop)).toBeNull();
  });
});
