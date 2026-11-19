import { describe, expect, it } from 'vitest';
import { createFaceState } from '../inference/poseMath.ts';
import { ComicBackgroundPass } from './ComicBackgroundPass.ts';
import { ComicFigurePass } from './ComicFigurePass.ts';
import { ComicGradePass } from './ComicGradePass.ts';
import type { FrameState } from './Pass.ts';
import { PlaguePass } from './PlaguePass.ts';
import { PumpkinPass } from './PumpkinPass.ts';
import { SkullPass } from './SkullPass.ts';

// Requirements 12.8, 12.9: comic scene enabled() rules, passes constructed without init().

function stubFrame(faceValid: boolean): FrameState {
  const face = createFaceState();
  face.valid = faceValid;
  return {
    face,
    portal: { state: 'open', scale: 1, quad: null },
    background: 'sunburst',
    mask: 'skull',
    hasSegmenter: true,
  } as unknown as FrameState;
}

/** Sets a mask pass's private asset-ready flag (normally set after the asset uploads). */
function setReady(pass: SkullPass | PumpkinPass | PlaguePass, ready: boolean): void {
  (pass as unknown as { ready: boolean }).ready = ready;
}

describe('comic pass enabled()', () => {
  it('ComicBackgroundPass, ComicFigurePass and ComicGradePass are always enabled', () => {
    for (const faceValid of [true, false]) {
      const frame = stubFrame(faceValid);
      expect(new ComicBackgroundPass().enabled(frame)).toBe(true);
      expect(new ComicFigurePass().enabled(frame)).toBe(true);
      expect(new ComicGradePass().enabled(frame)).toBe(true);
    }
  });

  it('SkullPass is disabled before its asset is ready, even with a valid face', () => {
    const pass = new SkullPass();
    expect(pass.enabled(stubFrame(true))).toBe(false);
    expect(pass.enabled(stubFrame(false))).toBe(false);
  });

  it('SkullPass is disabled when ready but face.valid is false', () => {
    const pass = new SkullPass();
    setReady(pass, true);
    expect(pass.enabled(stubFrame(false))).toBe(false);
  });

  it('SkullPass is enabled when ready and face.valid is true', () => {
    const pass = new SkullPass();
    setReady(pass, true);
    expect(pass.enabled(stubFrame(true))).toBe(true);
  });
  it('PumpkinPass needs its asset and a valid face', () => {
    const pass = new PumpkinPass();
    expect(pass.enabled(stubFrame(true))).toBe(false);
    setReady(pass, true);
    expect(pass.enabled(stubFrame(false))).toBe(false);
    expect(pass.enabled(stubFrame(true))).toBe(true);
  });
  it('PlaguePass needs its asset and a valid face', () => {
    const pass = new PlaguePass();
    expect(pass.enabled(stubFrame(true))).toBe(false);
    setReady(pass, true);
    expect(pass.enabled(stubFrame(false))).toBe(false);
    expect(pass.enabled(stubFrame(true))).toBe(true);
  });
});
