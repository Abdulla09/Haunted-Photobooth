export const BG_ON_LABEL = 'Background effect on';
export const BG_OFF_LABEL = 'Background effect off';

/** Landscape glyph (frame, mountains, sun) plus a slash shown only when off. */
const ICON_SVG =
  '<svg class="bg-toggle-icon" viewBox="0 0 64 64" aria-hidden="true" focusable="false">' +
  '<rect class="bg-glyph" x="13" y="17" width="38" height="30" rx="3"/>' +
  '<circle class="bg-glyph-fill" cx="41" cy="26" r="3.5"/>' +
  '<path class="bg-glyph" d="M15 44 L26 31 L33 39 L38 34 L49 44"/>' +
  '<line class="bg-slash-under" x1="14" y1="14" x2="50" y2="50"/>' +
  '<line class="bg-slash" x1="14" y1="14" x2="50" y2="50"/>' +
  '</svg>';

/**
 * Icon-only round button that turns the Monster_Mode background effect on or
 * off (HTML outside the Output_Canvas, so it is never recorded).
 */
export class BackgroundToggle {
  readonly button: HTMLButtonElement;

  constructor(initial: boolean, onToggle: () => void) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'bg-toggle';
    b.innerHTML = ICON_SVG;
    b.addEventListener('click', onToggle);
    this.button = b;
    this.set(initial);
  }

  set(on: boolean): void {
    const b = this.button;
    b.classList.toggle('off', !on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.setAttribute('aria-label', on ? BG_ON_LABEL : BG_OFF_LABEL);
  }
}
