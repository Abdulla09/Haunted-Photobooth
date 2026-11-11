import type { PortalState } from '../portal/PortalController.ts';

const SVG_ATTR = 'class="hint-icon" viewBox="0 0 64 64" aria-hidden="true" focusable="false"';

/** Screen-reader-only label for the frame-gesture hint (14.6). */
export const HINT_FRAME = 'Make a frame with both hands to open the portal';

/**
 * Frame-gesture icon: two L shapes (index bar + thumb bar) at opposite
 * corners, together outlining a rectangle.
 */
export const FRAME_SVG = `<svg ${SVG_ATTR}><rect x="6" y="10" width="30" height="7" rx="3.5"/><rect x="6" y="10" width="7" height="24" rx="3.5"/><rect x="28" y="47" width="30" height="7" rx="3.5"/><rect x="51" y="30" width="7" height="24" rx="3.5"/></svg>`;

export type HintKind = 'frame' | 'none';

/** 14.6: frame icon only while closed and no full-screen screen is visible. */
export function hintKind(portal: PortalState, screenVisible: boolean): HintKind {
  return portal === 'closed' && !screenVisible ? 'frame' : 'none';
}

/**
 * Bottom-center instructional hint (HTML, outside the Output_Canvas so it is
 * never recorded). The element is an aria-live region; it re-renders only when
 * the hint kind changes (portal state or screen visibility).
 */
export class Hints {
  private portal: PortalState = 'closed';
  private screenVisible = false;
  private kind: HintKind | null = null;

  private readonly el: HTMLElement;

  constructor(el: HTMLElement) {
    this.el = el;
    el.classList.add('hint');
    this.render();
  }

  /** Called once per frame with the Portal_Controller state. */
  setPortalState(state: PortalState): void {
    this.portal = state;
    this.render();
  }

  /** Wire to PermissionScreen's visibility callback. */
  setScreenVisible(visible: boolean): void {
    this.screenVisible = visible;
    this.render();
  }

  private render(): void {
    const kind = hintKind(this.portal, this.screenVisible);
    if (kind === this.kind) return;
    this.kind = kind;
    if (kind === 'none') {
      this.el.replaceChildren();
      return;
    }
    this.el.innerHTML = `${FRAME_SVG}<span class="sr-only">${HINT_FRAME}</span>`;
  }
}
