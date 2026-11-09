/** localStorage key for the Monster_Mode background effect choice. */
export const BG_EFFECT_KEY = 'haunted-photobooth.backgroundEffect';

type ReadStore = Pick<Storage, 'getItem'>;
type WriteStore = Pick<Storage, 'setItem'>;

/** The stored choice; off unless '1' was saved. Missing or throwing storage = off. */
export function loadBackgroundEffect(store: ReadStore | null | undefined): boolean {
  try {
    return store?.getItem(BG_EFFECT_KEY) === '1';
  } catch {
    return false;
  }
}

/** Saves the choice; storage errors (private mode, quota) are ignored. */
export function saveBackgroundEffect(store: WriteStore | null | undefined, on: boolean): void {
  try {
    store?.setItem(BG_EFFECT_KEY, on ? '1' : '0');
  } catch {
    // Not persisted; the toggle still works for this session.
  }
}

/** window.localStorage, or null where accessing it throws (sandboxed iframes, blocked cookies). */
export function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
