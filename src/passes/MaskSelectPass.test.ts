import { describe, expect, it } from 'vitest';
import { MASK_IDS, type MaskId } from '../app/sceneOptions.ts';
import type { GlContext } from '../gl/GlContext.ts';
import { maskFor, MaskSelectPass, type MaskPass } from './MaskSelectPass.ts';
import type { FrameState } from './Pass.ts';

function spy(name: string, log: string[], enabled = true): MaskPass {
  return {
    name,
    init: () => void log.push(`init:${name}`),
    enabled: () => enabled,
    render: () => void log.push(`render:${name}`),
    resize: (w, h) => void log.push(`resize:${name}:${w}x${h}`),
    dispose: () => void log.push(`dispose:${name}`),
  };
}

const frame = (mask: MaskId): FrameState => ({ mask }) as unknown as FrameState;

describe('MaskSelectPass', () => {
  it('renders the selected mask, falling back to the skull for unregistered masks', () => {
    const log: string[] = [];
    const pass = new MaskSelectPass({ skull: spy('skull', log), mummy: spy('mummy', log) }, 'skull');
    for (const id of MASK_IDS) pass.render(frame(id));
    expect(log).toEqual(['render:skull', 'render:skull', 'render:skull', 'render:mummy']);
  });

  it('enabled() is the selected pass enabled()', () => {
    const log: string[] = [];
    const pass = new MaskSelectPass({ skull: spy('skull', log, true), pumpkin: spy('pumpkin', log, false) }, 'skull');
    expect(pass.enabled(frame('skull'))).toBe(true);
    expect(pass.enabled(frame('pumpkin'))).toBe(false);
    expect(pass.enabled(frame('plague'))).toBe(true);
  });

  it('inits, resizes and disposes each distinct registered pass once', () => {
    const log: string[] = [];
    const skull = spy('skull', log);
    const pass = new MaskSelectPass({ skull, plague: skull, pumpkin: spy('pumpkin', log) }, 'skull');
    pass.init({} as GlContext);
    pass.resize(640, 360);
    pass.dispose();
    expect(log).toEqual([
      'init:skull',
      'init:pumpkin',
      'resize:skull:640x360',
      'resize:pumpkin:640x360',
      'dispose:skull',
      'dispose:pumpkin',
    ]);
  });

  it('requires the fallback mask to be registered', () => {
    expect(() => new MaskSelectPass({ pumpkin: spy('pumpkin', []) }, 'skull')).toThrow();
    expect(maskFor({}, 'skull', 'skull')).toBeUndefined();
  });
});
