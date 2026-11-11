import { describe, expect, it } from 'vitest';
import { createFaceState } from '../inference/poseMath.ts';
import { ComicBackgroundPass } from './ComicBackgroundPass.ts';
import { ComicFigurePass } from './ComicFigurePass.ts';
import { ComicGradePass } from './ComicGradePass.ts';
import type { FrameState } from './Pass.ts';
import { SpiderMaskPass } from './SpiderMaskPass.ts';

// Requirements 12.8, 12.9: comic scene enabled() rules, passes constructed without init().

function stubFrame(faceValid: boolean): FrameState {
  const face = createFaceState();
  face.valid = faceValid;
  return {
    face,
    portal: { state: 'open', scale: 1, quad: null },
    backgroundEffect: true,
    hasSegmenter: true,
  } as unknown as FrameState;
}

/** Sets SpiderMaskPass's private asset-ready flag (normally set after the asset uploads). */
function setReady(pass: SpiderMaskPass, ready: boolean): void {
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

  it('SpiderMaskPass is disabled before its asset is ready, even with a valid face', () => {
    const pass = new SpiderMaskPass();
    expect(pass.enabled(stubFrame(true))).toBe(false);
    expect(pass.enabled(stubFrame(false))).toBe(false);
  });

  it('SpiderMaskPass is disabled when ready but face.valid is false', () => {
    const pass = new SpiderMaskPass();
    setReady(pass, true);
    expect(pass.enabled(stubFrame(false))).toBe(false);
  });

  it('SpiderMaskPass is enabled when ready and face.valid is true', () => {
    const pass = new SpiderMaskPass();
    setReady(pass, true);
    expect(pass.enabled(stubFrame(true))).toBe(true);
  });
});
