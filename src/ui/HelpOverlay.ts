import { gestureArt } from './gestureArt';
import { CLOSE_ICON, HELP_ICON, LOCK_ICON, MASK_FACE_ICON, RECORD_ICON } from './uiIcons';

export const HELP_BUTTON_LABEL = 'How it works';

/**
 * Tab focus trap: the next focus index when Tab (or Shift+Tab with `back`)
 * is pressed on element `current` of `count`; wraps at both ends. `current`
 * -1 (focus outside the list) goes to the first, or with `back` the last.
 */
export function trapIndex(current: number, count: number, back: boolean): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return back ? count - 1 : 0;
  return back ? (current - 1 + count) % count : (current + 1) % count;
}

/** The help text (UI chrome outside the recorded canvas). Kept short. */
const CONTENT =
  '<h2 id="help-title" class="help-title">How it works</h2>' +
  '<section class="help-portal" aria-labelledby="help-portal-h">' +
  `<div class="help-art">${gestureArt('help-anim', 'help')}</div>` +
  '<div class="help-steps">' +
  '<h3 id="help-portal-h">Open the portal</h3>' +
  '<ol>' +
  '<li>Raise both hands so the camera sees them, palms facing the screen.</li>' +
  '<li>Make an <b>L</b> with each hand: index finger up, thumb pointing at the other hand, the other fingers curled.</li>' +
  '<li>Hold the L’s apart, like framing a photo, and keep still for a moment.</li>' +
  '<li>The portal opens between your four fingertips and follows them. Drop or relax your hands to close it.</li>' +
  '</ol>' +
  '<p class="help-tips">Tips: keep your whole hands in view, about an arm’s length away, in good light. Tilted hands are fine. Spread your fingertips wide: a tiny frame will not open.</p>' +
  '</div>' +
  '</section>' +
  '<div class="help-cards">' +
  `<section class="help-card"><span class="help-card-icon">${MASK_FACE_ICON}</span><h3>Inside the portal</h3>` +
  '<p>Your head becomes a mask that follows your face. Open your mouth to move the jaw. Pick a background and a mask with the buttons on the right.</p></section>' +
  `<section class="help-card"><span class="help-card-icon">${RECORD_ICON}</span><h3>Record</h3>` +
  '<p>Choose 5, 10 or 15 seconds with the timer on the left, then tap record. After a 3-2-1 countdown it records; then share or save. On iPad and iPhone pick <b>Save Video</b> to keep it in Photos.</p></section>' +
  `<section class="help-card"><span class="help-card-icon">${LOCK_ICON}</span><h3>Private</h3>` +
  '<p>Everything runs on this device. Your camera image never leaves the browser.</p></section>' +
  '</div>' +
  '<p class="help-keys">Keyboard: R record · T timer · B background · M mask · Esc close</p>';

/**
 * Round "?" button at the top right and the help dialog it opens
 * (aria-modal, focus kept inside, Esc / X / tap outside closes, focus
 * returns to the button). Only opens on a tap. HTML outside the
 * Output_Canvas, never recorded.
 */
export class HelpOverlay {
  readonly button: HTMLButtonElement;
  private readonly backdrop: HTMLDivElement;
  private readonly panel: HTMLDivElement;
  private readonly closeButton: HTMLButtonElement;
  /** Called after the help opens / closes. */
  onToggle: ((open: boolean) => void) | null = null;
  private readonly onKey = (e: KeyboardEvent): void => this.handleKey(e);

  constructor(container: HTMLElement) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'help-button';
    b.setAttribute('aria-label', HELP_BUTTON_LABEL);
    b.title = HELP_BUTTON_LABEL;
    b.setAttribute('aria-haspopup', 'dialog');
    b.setAttribute('aria-expanded', 'false');
    b.innerHTML = HELP_ICON;
    b.addEventListener('click', () => (this.isOpen ? this.close() : this.open()));

    const backdrop = document.createElement('div');
    backdrop.className = 'help-backdrop';
    backdrop.hidden = true;
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) this.close();
    });

    const panel = document.createElement('div');
    panel.className = 'help-panel';
    panel.id = 'help-dialog';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', 'help-title');
    panel.tabIndex = -1;
    b.setAttribute('aria-controls', panel.id);

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'help-close';
    close.setAttribute('aria-label', 'Close help');
    close.title = 'Close';
    close.innerHTML = CLOSE_ICON;
    close.addEventListener('click', () => this.close());

    const body = document.createElement('div');
    body.className = 'help-body';
    body.innerHTML = CONTENT;
    panel.append(close, body);
    backdrop.appendChild(panel);
    container.append(b, backdrop);

    this.button = b;
    this.backdrop = backdrop;
    this.panel = panel;
    this.closeButton = close;
  }

  get isOpen(): boolean {
    return !this.backdrop.hidden;
  }

  /** A soft pulse on the "?" button (while the first-run gesture hint shows). */
  setPulse(on: boolean): void {
    this.button.classList.toggle('pulse', on && !this.isOpen);
  }

  open(): void {
    if (this.isOpen) return;
    this.backdrop.hidden = false;
    this.panel.scrollTop = 0;
    this.button.setAttribute('aria-expanded', 'true');
    this.button.classList.remove('pulse');
    // Capture phase on window: runs before the App's shortcut handler.
    window.addEventListener('keydown', this.onKey, true);
    this.closeButton.focus({ preventScroll: true });
    this.onToggle?.(true);
  }

  close(): void {
    if (!this.isOpen) return;
    this.backdrop.hidden = true;
    this.button.setAttribute('aria-expanded', 'false');
    window.removeEventListener('keydown', this.onKey, true);
    this.button.focus({ preventScroll: true });
    this.onToggle?.(false);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKey, true);
    this.button.remove();
    this.backdrop.remove();
  }

  private focusables(): HTMLElement[] {
    return [...this.panel.querySelectorAll<HTMLElement>('button, [href], [tabindex]:not([tabindex="-1"])')].filter((el) => !el.hasAttribute('disabled'));
  }

  private handleKey(e: KeyboardEvent): void {
    if (!this.isOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.close();
      return;
    }
    if (e.key === 'Tab') {
      const list = this.focusables();
      const next = trapIndex(list.indexOf(document.activeElement as HTMLElement), list.length, e.shiftKey);
      e.preventDefault();
      list[next]?.focus();
      return;
    }
    // Everything else stays inside the dialog: no app shortcuts while it is open.
    e.stopPropagation();
  }
}
