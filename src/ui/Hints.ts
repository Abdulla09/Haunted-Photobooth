import type { PortalState } from '../portal/PortalController.ts';

/** Screen-reader-only label for the portal-gesture hint (14.6). */
export const HINT_FRAME = 'Make a frame with the thumbs and index fingers of both hands to open the portal';

/** First visit: shown this soon after start (lets the camera image settle first). */
export const HINT_FIRST_DELAY_MS = 1200;
/** Shown again after this long without hands or a portal. */
export const HINT_IDLE_MS = 8000;
/** Once the user has opened a portal (ever, persisted), only after this long idle. */
export const HINT_RETURNING_IDLE_MS = 25000;

export interface HintInput {
  readonly portal: PortalState;
  /** A full-screen screen (permission, WebGL missing, context lost) is up. */
  readonly screenVisible: boolean;
  /** At least one hand is tracked this frame. */
  readonly handsVisible: boolean;
  /** Countdown / recording running, or a picker strip / preview open. */
  readonly busy: boolean;
  /** The user has opened a portal at least once (localStorage). */
  readonly everOpened: boolean;
  /** Hands or a portal were seen since the app started. */
  readonly hadActivity: boolean;
  /** Time since hands or a portal were last seen (or since start). */
  readonly idleMs: number;
}

/** How long the app must be idle before the hint shows. */
export function hintDelayMs(everOpened: boolean, hadActivity: boolean): number {
  if (everOpened) return HINT_RETURNING_IDLE_MS;
  return hadActivity ? HINT_IDLE_MS : HINT_FIRST_DELAY_MS;
}

/**
 * 14.6: the animated portal-gesture hint shows only while the portal is
 * closed, no hand is tracked, nothing else is going on, and the app has been
 * idle for hintDelayMs. It fades out as soon as a hand appears.
 */
export function hintVisible(i: HintInput): boolean {
  if (i.screenVisible || i.portal !== 'closed' || i.handsVisible || i.busy) return false;
  return Number.isFinite(i.idleMs) && i.idleMs >= hintDelayMs(i.everOpened, i.hadActivity);
}

/**
 * One hand (back view) around its thumb / index crotch at (0, 0): the index
 * finger runs up the portal's left edge, the thumb along its bottom edge,
 * the curled fingers and palm sit outside the corner (down-left).
 */
const HAND_SHAPES =
  '<rect class="hh-palm" x="-31" y="-10" width="27" height="33" rx="10"/>' +
  '<line x1="-6" y1="-6" x2="-6" y2="-46"/>' +
  '<line x1="-8" y1="15" x2="30" y2="6"/>' +
  '<line class="hh-curl" x1="-28" y1="-6" x2="-34" y2="-6"/>' +
  '<line class="hh-curl" x1="-28" y1="3" x2="-35" y2="3"/>' +
  '<line class="hh-curl" x1="-28" y1="12" x2="-34" y2="12"/>';
const HAND =
  `<g class="hh-ink">${HAND_SHAPES}</g>` +
  `<g class="hh-skin">${HAND_SHAPES}<path class="hh-crease" d="M-25 -4 H-12 M-25 4 H-12 M-25 12 H-13"/></g>`;

/**
 * Animated hint (no text): two hands, each an L of thumb and index finger,
 * start close together and pull apart to opposite corners while the glowing
 * portal border (white core, red / cyan plates) grows between them.
 */
export const HINT_SVG =
  '<svg class="hint-anim" viewBox="0 0 240 170" aria-hidden="true" focusable="false">' +
  '<defs><filter id="hint-glow" x="-30%" y="-30%" width="160%" height="160%">' +
  '<feGaussianBlur stdDeviation="3.5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>' +
  '<g class="hint-portal">' +
  '<rect class="hp-fill" x="45" y="35" width="150" height="100" rx="3"/>' +
  '<rect class="hp-red" x="43.5" y="35" width="150" height="100" rx="3" vector-effect="non-scaling-stroke"/>' +
  '<rect class="hp-cyan" x="46.5" y="35" width="150" height="100" rx="3" vector-effect="non-scaling-stroke"/>' +
  '<rect class="hp-core" x="45" y="35" width="150" height="100" rx="3" filter="url(#hint-glow)" vector-effect="non-scaling-stroke"/>' +
  '</g>' +
  `<g transform="translate(45 135)"><g class="hint-hand">${HAND}</g></g>` +
  `<g transform="translate(195 35) rotate(180)"><g class="hint-hand">${HAND}</g></g>` +
  '</svg>';

export interface HintFrame {
  readonly nowMs: number;
  readonly portal: PortalState;
  readonly handsVisible: boolean;
  readonly busy: boolean;
}

/**
 * Centre-low animated gesture hint (HTML, outside the Output_Canvas so it is
 * never recorded). Tracks idle time and whether the user has ever opened a
 * portal (persisted through the callbacks); toggles a CSS class so the hint
 * fades in and out.
 */
export class Hints {
  private readonly el: HTMLElement;
  private readonly onFirstOpen: () => void;
  private everOpened: boolean;
  private screenVisible = false;
  private hadActivity = false;
  private lastActiveMs: number | null = null;
  private shown = false;
  private last: HintFrame = { nowMs: 0, portal: 'closed', handsVisible: false, busy: false };

  constructor(el: HTMLElement, everOpened: boolean, onFirstOpen: () => void) {
    this.el = el;
    this.everOpened = everOpened;
    this.onFirstOpen = onFirstOpen;
    el.classList.add('hint');
    el.innerHTML = `${HINT_SVG}<span class="sr-only"></span>`;
  }

  /** Called once per display frame. */
  update(f: HintFrame): void {
    this.last = f;
    if (this.lastActiveMs === null) this.lastActiveMs = f.nowMs;
    if (f.portal !== 'closed' && !this.everOpened) {
      this.everOpened = true;
      this.onFirstOpen();
    }
    if (f.handsVisible || f.portal !== 'closed') {
      this.hadActivity = true;
      this.lastActiveMs = f.nowMs;
    }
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
      everOpened: this.everOpened,
      hadActivity: this.hadActivity,
      idleMs: f.nowMs - (this.lastActiveMs ?? f.nowMs),
    });
    if (show === this.shown) return;
    this.shown = show;
    this.el.classList.toggle('show', show);
    // Live region: announce once per appearance.
    const sr = this.el.querySelector('.sr-only');
    if (sr) sr.textContent = show ? HINT_FRAME : '';
  }
}
