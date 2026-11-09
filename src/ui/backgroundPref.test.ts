import { describe, expect, it } from 'vitest';
import { BG_EFFECT_KEY, loadBackgroundEffect, saveBackgroundEffect } from './backgroundPref';

function memoryStore(): Pick<Storage, 'getItem' | 'setItem'> {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)) };
}

describe('background effect preference', () => {
  it('is off by default (nothing stored, no storage, unknown value)', () => {
    expect(loadBackgroundEffect(memoryStore())).toBe(false);
    expect(loadBackgroundEffect(null)).toBe(false);
    const s = memoryStore();
    s.setItem(BG_EFFECT_KEY, 'yes');
    expect(loadBackgroundEffect(s)).toBe(false);
  });

  it('round-trips on and off', () => {
    const s = memoryStore();
    saveBackgroundEffect(s, true);
    expect(loadBackgroundEffect(s)).toBe(true);
    saveBackgroundEffect(s, false);
    expect(loadBackgroundEffect(s)).toBe(false);
  });

  it('treats throwing storage as off and ignores write errors', () => {
    const bad = {
      getItem: (): string | null => {
        throw new Error('blocked');
      },
      setItem: (): void => {
        throw new Error('quota');
      },
    };
    expect(loadBackgroundEffect(bad)).toBe(false);
    expect(() => saveBackgroundEffect(bad, true)).not.toThrow();
  });
});
