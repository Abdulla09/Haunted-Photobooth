import type { PortalState } from '../portal/PortalController.ts';
import { gestureArt } from './gestureArt.ts';

/** Screen-reader-only label for the portal-gesture hint (14.6). */
export const HINT_FRAME =
  'Make an L with each hand, index fingers up and thumbs pointing at each other, and hold still to open the portal between your fingertips. Tap to dismiss.';

/** First visit: shown this soon after start (lets the camera image settle first). */
export const HINT_FIRST_DELAY_MS = 1200;
/** Before the first portal: shown again after this long without hands. */
export const HINT_IDLE_MS = 15000;
/** After one portal: only after this long idle. */
export const HINT_RETURNING_IDLE_MS = 45000;
/** After this many portal opens (persisted) the hint never shows again. */
export const HINT_MAX_OPENS = 2;

export interface HintInput {
  readonly portal: PortalState;
  /** A full-screen screen (permission, WebGL missing, context lost) is up. */
  readonly screenVisible: boolean;
  /** At least one hand is tracked this frame. */
  readonly handsVisible: boolean;
  /** Countdown / recording running, or a picker strip / preview / help open. */
  readonly busy: boolean;
  /** Portals opened so far (persisted across visits). */
  readonly opens: number;
  /** The user tapped the hint away (or opened the help), persisted. */
  readonly dismissed: boolean;
  /** Hands or a portal were seen since the app started. */
  readonly hadActivity: boolean;
  /** Time since hands or a portal were last seen (or since start). */
  readonly idleMs: number;
}

/** How long the app must be idle before the hint shows. */
export function hintDelayMs(opens: number, hadActivity: boolean): number {
  if (opens > 0) return HINT_RETURNING_IDLE_MS;
  return hadActivity ? HINT_IDLE_MS : HINT_FIRST_DELAY_MS;
}

/**
 * 14.6: the animated portal-gesture hint shows only while it is still
 * wanted (not dismissed, fewer than HINT_MAX_OPENS portals so far), the
 * portal is closed, no hand is tracked, nothing else is going on, and the
 * app has been idle for hintDelayMs. It fades out as soon as a hand appears.
 */
export function hintVisible(i: HintInput): boolean {
  if (i.dismissed || !(i.opens < HINT_MAX_OPENS)) return false;
  if (i.screenVisible || i.portal !== 'closed' || i.handsVisible || i.busy) return false;
  return Number.isFinite(i.idleMs) && i.idleMs >= hintDelayMs(i.opens, i.hadActivity);
}

/** The hint's illustration (same art as the help overlay). */
export const HINT_SVG = gestureArt('hint-anim', 'hint');

export interface HintFrame {
  readonly nowMs: number;
  readonly portal: PortalState;
  readonly handsVisible: boolean;
  readonly busy: boolean;
}

export interface HintStore {
  /** A portal opened; `count` is the new total. */
  onOpen(count: number): void;
  /** The user dismissed the hint. */
  onDismiss(): void;
}

/**
 * Centre-low animated gesture hint (HTML, outside the Output_Canvas so it is
 * never recorded). Counts portal opens (closed -> opening transitions) and
 * persists them and a dismissal through `store`; toggles a CSS class so the
 * hint fades in and out. Tap the hint to dismiss it for good.
 */
export class Hints {
  private readonly el: HTMLElement;
  private readonly store: HintStore;
  private opens: number;
  private dismissed: boolean;
  private screenVisible = false;
  private hadActivity = false;
  private lastActiveMs: number | null = null;
  private lastPortal: PortalState = 'closed';
  private shown = false;
  private last: HintFrame = { nowMs: 0, portal: 'closed', handsVisible: false, busy: false };
  /** Called when the hint appears or hides. */
  onShowChange: ((shown: boolean) => void) | null = null;

  constructor(el: HTMLElement, opens: number, dismissed: boolean, store: HintStore) {
    this.el = el;
    this.opens = opens;
    this.dismissed = dismissed;
    this.store = store;
    el.classList.add('hint');
    el.innerHTML = `${HINT_SVG}<span class="sr-only"></span>`;
    el.addEventListener('click', () => {
      if (this.shown) this.dismiss();
    });
  }

  get visible(): boolean {
    return this.shown;
  }

  /** Called once per display frame. */
  update(f: HintFrame): void {
    this.last = f;
    if (this.lastActiveMs === null) this.lastActiveMs = f.nowMs;
    if (f.portal !== 'closed' && this.lastPortal === 'closed') {
      this.opens++;
      this.store.onOpen(this.opens);
    }
    this.lastPortal = f.portal;
    if (f.handsVisible || f.portal !== 'closed') {
      this.hadActivity = true;
      this.lastActiveMs = f.nowMs;
    }
    this.render();
  }

  /** Hides the hint for good (persisted). */
  dismiss(): void {
    if (this.dismissed) return;
    this.dismissed = true;
    this.store.onDismiss();
    this.render();
  }

  /** Wire to the full-screen screens' visibility callbacks. */
  setScreenVisible(visible: boolean): void {
    this.screenVisible = visible;
    this.render();
  }

  private render(): void {
    const f = this.last;
    const show = hintVisible({
      portal: f.portal,
      screenVisible: this.screenVisible,
      handsVisible: f.handsVisible,
      busy: f.busy,
      opens: this.opens,
      dismissed: this.dismissed,
      hadActivity: this.hadActivity,
      idleMs: f.nowMs - (this.lastActiveMs ?? f.nowMs),
    });
    if (show === this.shown) return;
    this.shown = show;
    this.el.classList.toggle('show', show);
    // Live region: announce once per appearance.
    const sr = this.el.querySelector('.sr-only');
    if (sr) sr.textContent = show ? HINT_FRAME : '';
    this.onShowChange?.(show);
  }
}
