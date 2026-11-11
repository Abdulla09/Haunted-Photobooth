import { describe, expect, it } from 'vitest';
import { formatStats, type StatsInput } from './DebugOverlay.ts';

// Requirement 14.7: L-pose, Frame and Portal lines replace the gesture and mode lines.

const base: StatsInput = {
  lPoseCount: 2,
  frameGesture: true,
  portal: 'open',
  handMs: 4.25,
  segMs: 7.5,
  faceMs: 3,
};

describe('formatStats', () => {
  it('shows the L-pose count, Frame_Gesture and Portal state lines', () => {
    const lines = formatStats(30, base).split('\n');
    expect(lines).toContain('L-pose 2');
    expect(lines).toContain('Frame on');
    expect(lines).toContain('Portal open');

    const off = formatStats(30, { ...base, lPoseCount: 0, frameGesture: false, portal: 'closing' }).split('\n');
    expect(off).toContain('L-pose 0');
    expect(off).toContain('Frame off');
    expect(off).toContain('Portal closing');
  });

  it('keeps the FPS and timing lines', () => {
    const lines = formatStats(29.96, base).split('\n');
    expect(lines).toContain('FPS 30.0');
    expect(lines).toContain('Hand 4.3 ms');
    expect(lines).toContain('Seg 7.5 ms');
    expect(lines).toContain('Face 3.0 ms');
  });

  it('has no Gesture or Mode line', () => {
    for (const portal of ['closed', 'opening', 'open', 'closing'] as const) {
      const lines = formatStats(30, { ...base, portal }).split('\n');
      expect(lines.some((l) => /^Gesture\b/.test(l))).toBe(false);
      expect(lines.some((l) => /^Mode\b/.test(l))).toBe(false);
    }
  });
});
