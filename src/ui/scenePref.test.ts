import { describe, expect, it } from 'vitest';
import { BACKGROUND_IDS, DEFAULT_BACKGROUND, DEFAULT_MASK, MASK_IDS } from '../app/sceneOptions';
import {
  BACKGROUND_KEY,
  LEGACY_BG_EFFECT_KEY,
  loadBackground,
  loadMask,
  loadPortalOpened,
  MASK_KEY,
  PORTAL_OPENED_KEY,
  saveBackground,
  saveMask,
  savePortalOpened,
} from './scenePref';

function memoryStore(): Pick<Storage, 'getItem' | 'setItem'> {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)) };
}

const bad = {
  getItem: (): string | null => {
    throw new Error('blocked');
  },
  setItem: (): void => {
    throw new Error('quota');
  },
};

describe('scene preferences', () => {
  it('defaults to the plain room and the skull (nothing stored, no storage, unknown values)', () => {
    expect(DEFAULT_BACKGROUND).toBe('plainRoom');
    expect(DEFAULT_MASK).toBe('skull');
    expect(loadBackground(memoryStore())).toBe(DEFAULT_BACKGROUND);
    expect(loadBackground(null)).toBe(DEFAULT_BACKGROUND);
    expect(loadMask(null)).toBe(DEFAULT_MASK);
    const s = memoryStore();
    s.setItem(BACKGROUND_KEY, 'disco');
    s.setItem(MASK_KEY, 'clown');
    expect(loadBackground(s)).toBe(DEFAULT_BACKGROUND);
    expect(loadMask(s)).toBe(DEFAULT_MASK);
  });

  it('round-trips every background and mask', () => {
    const s = memoryStore();
    for (const id of BACKGROUND_IDS) {
      saveBackground(s, id);
      expect(loadBackground(s)).toBe(id);
    }
    for (const id of MASK_IDS) {
      saveMask(s, id);
      expect(loadMask(s)).toBe(id);
    }
  });

  it('falls back to the defaults for a saved background / mask that was removed', () => {
    // Ids of the removed red background and black-head mask (spelled in parts).
    const s = memoryStore();
    s.setItem(BACKGROUND_KEY, ['blood', 'Red'].join(''));
    s.setItem(MASK_KEY, ['stal', 'ker'].join(''));
    expect(loadBackground(s)).toBe(DEFAULT_BACKGROUND);
    expect(loadMask(s)).toBe(DEFAULT_MASK);
  });

  it('migrates the old on/off pref: on = sunburst, off = plain room', () => {
    const on = memoryStore();
    on.setItem(LEGACY_BG_EFFECT_KEY, '1');
    expect(loadBackground(on)).toBe('sunburst');
    const off = memoryStore();
    off.setItem(LEGACY_BG_EFFECT_KEY, '0');
    expect(loadBackground(off)).toBe('plainRoom');
  });

  it('prefers a saved background over the old pref', () => {
    const s = memoryStore();
    s.setItem(LEGACY_BG_EFFECT_KEY, '1');
    saveBackground(s, 'hellfire');
    expect(loadBackground(s)).toBe('hellfire');
  });

  it('treats throwing storage as the defaults and ignores write errors', () => {
    expect(loadBackground(bad)).toBe(DEFAULT_BACKGROUND);
    expect(loadMask(bad)).toBe(DEFAULT_MASK);
    expect(() => saveBackground(bad, 'moonlit')).not.toThrow();
    expect(() => saveMask(bad, 'mummy')).not.toThrow();
  });

  it('remembers that a portal was opened; false when unknown or storage is blocked', () => {
    const s = memoryStore();
    expect(loadPortalOpened(s)).toBe(false);
    savePortalOpened(s);
    expect(s.getItem(PORTAL_OPENED_KEY)).toBe('1');
    expect(loadPortalOpened(s)).toBe(true);
    expect(loadPortalOpened(null)).toBe(false);
    expect(loadPortalOpened(bad)).toBe(false);
    expect(() => savePortalOpened(bad)).not.toThrow();
  });
});
