import {
  DEFAULT_BACKGROUND,
  DEFAULT_MASK,
  isBackgroundId,
  isMaskId,
  type BackgroundId,
  type MaskId,
} from '../app/sceneOptions';
import { parseClipLength, type ClipSeconds } from '../recorder/clipLength';

/** localStorage keys for the picker choices. */
export const BACKGROUND_KEY = 'haunted-photobooth.background';
export const MASK_KEY = 'haunted-photobooth.mask';
/** Legacy on/off background effect key ('1' = on), migrated on load. */
export const LEGACY_BG_EFFECT_KEY = 'haunted-photobooth.backgroundEffect';

type ReadStore = Pick<Storage, 'getItem'>;
type WriteStore = Pick<Storage, 'setItem'>;

function read(store: ReadStore | null | undefined, key: string): string | null {
  try {
    return store?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(store: WriteStore | null | undefined, key: string, value: string): void {
  try {
    store?.setItem(key, value);
  } catch {
    // Not persisted; the choice still applies for this session.
  }
}

/**
 * The stored background. Falls back to the legacy on/off pref
 * (on = sunburst, off = plain room), then to the default.
 */
export function loadBackground(store: ReadStore | null | undefined): BackgroundId {
  const v = read(store, BACKGROUND_KEY);
  if (isBackgroundId(v)) return v;
  const legacy = read(store, LEGACY_BG_EFFECT_KEY);
  if (legacy === '1') return 'sunburst';
  if (legacy === '0') return 'plainRoom';
  return DEFAULT_BACKGROUND;
}

export function saveBackground(store: WriteStore | null | undefined, id: BackgroundId): void {
  write(store, BACKGROUND_KEY, id);
}

export function loadMask(store: ReadStore | null | undefined): MaskId {
  const v = read(store, MASK_KEY);
  return isMaskId(v) ? v : DEFAULT_MASK;
}

export function saveMask(store: WriteStore | null | undefined, id: MaskId): void {
  write(store, MASK_KEY, id);
}

/** '1' once the user has opened a portal (the gesture hint then waits longer). */
export const PORTAL_OPENED_KEY = 'haunted-photobooth.portalOpened';

export function loadPortalOpened(store: ReadStore | null | undefined): boolean {
  return read(store, PORTAL_OPENED_KEY) === '1';
}

export function savePortalOpened(store: WriteStore | null | undefined): void {
  write(store, PORTAL_OPENED_KEY, '1');
}

/** Recording length in seconds ('5' | '10' | '15'). */
export const CLIP_LENGTH_KEY = 'haunted-photobooth.clipLength';

export function loadClipLength(store: ReadStore | null | undefined): ClipSeconds {
  return parseClipLength(read(store, CLIP_LENGTH_KEY));
}

export function saveClipLength(store: WriteStore | null | undefined, s: ClipSeconds): void {
  write(store, CLIP_LENGTH_KEY, String(s));
}

/** window.localStorage, or null where accessing it throws (sandboxed iframes, blocked cookies). */
export function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
