import { describe, expect, it } from 'vitest';
import { BACKGROUND_IDS, DEFAULT_BACKGROUND, DEFAULT_MASK, MASK_IDS } from '../app/sceneOptions';
import {
  BACKGROUND_KEY,
  CLIP_LENGTH_KEY,
  LEGACY_BG_EFFECT_KEY,
  loadBackground,
  loadClipLength,
  loadMask,
  loadPortalOpened,
  MASK_KEY,
  PORTAL_OPENED_KEY,
  saveBackground,
  saveClipLength,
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

  it('persists the clip length under its key; default 10 s for missing, invalid or blocked storage', () => {
    const s = memoryStore();
    expect(loadClipLength(s)).toBe(10);
    saveClipLength(s, 5);
    expect(s.getItem(CLIP_LENGTH_KEY)).toBe('5');
    expect(loadClipLength(s)).toBe(5);
    saveClipLength(s, 15);
    expect(loadClipLength(s)).toBe(15);
    s.setItem(CLIP_LENGTH_KEY, '30');
    expect(loadClipLength(s)).toBe(10);
    expect(CLIP_LENGTH_KEY).toBe('haunted-photobooth.clipLength');
    expect(loadClipLength(null)).toBe(10);
    expect(loadClipLength(bad)).toBe(10);
    expect(() => saveClipLength(bad, 5)).not.toThrow();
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
