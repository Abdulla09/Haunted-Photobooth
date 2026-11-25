import { clipArcFraction, nextClipLength, type ClipSeconds } from '../recorder/clipLength';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function clipLengthLabel(s: ClipSeconds): string {
  return `Clip length ${s} seconds (tap to change)`;
}

/**
 * Small stopwatch button beside the record button (HTML outside the
 * Output_Canvas, never recorded). The ring arc fills 1/3, 2/3 or all of the
 * dial for 5 / 10 / 15 s, and a small numeral inside names the length: the arc
 * alone does not say how many seconds a third is. Tap (or T) cycles.
 */
export class ClipLengthButton {
  readonly button: HTMLButtonElement;
  private readonly arc: SVGCircleElement;
  private readonly num: SVGTextElement;
  private value: ClipSeconds;
  private readonly onChange: (s: ClipSeconds) => void;

  constructor(container: HTMLElement, initial: ClipSeconds, onChange: (s: ClipSeconds) => void) {
    this.value = initial;
    this.onChange = onChange;
    this.button = document.createElement('button');
    this.button.type = 'button';
    this.button.className = 'ctl-button clip-button';
    this.button.addEventListener('click', () => this.cycle());
    const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>): SVGElementTagNameMap[K] => {
      const e = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      return e;
    };
    const svg = el('svg', { viewBox: '0 0 48 48', 'aria-hidden': 'true', focusable: 'false', class: 'clip-icon' });
    // Stopwatch crown and side button, dial track, filled arc, numeral.
    const crown = el('path', { class: 'clip-crown', d: 'M20 4.5h8M24 4.5v4.5M36.5 10.5l2.6 2.6' });
    const track = el('circle', { class: 'clip-track', cx: '24', cy: '27', r: '16' });
    this.arc = el('circle', { class: 'clip-arc', cx: '24', cy: '27', r: '16', pathLength: '100', transform: 'rotate(-90 24 27)' });
    this.num = el('text', { class: 'clip-num', x: '24', y: '27', 'text-anchor': 'middle', 'dominant-baseline': 'central' });
    svg.append(crown, track, this.arc, this.num);
    this.button.appendChild(svg);
    container.appendChild(this.button);
    this.render();
  }

  get seconds(): ClipSeconds {
    return this.value;
  }

  /** 5 -> 10 -> 15 -> 5 (ignored while disabled). */
  cycle(): void {
    if (this.button.disabled) return;
    this.set(nextClipLength(this.value));
    this.onChange(this.value);
  }

  set(s: ClipSeconds): void {
    this.value = s;
    this.render();
  }

  /** Locked during the countdown and the recording. */
  setDisabled(on: boolean): void {
    this.button.disabled = on;
  }

  private render(): void {
    const f = clipArcFraction(this.value);
    this.arc.style.strokeDasharray = `${f * 100} 100`;
    this.num.textContent = String(this.value);
    const label = clipLengthLabel(this.value);
    this.button.setAttribute('aria-label', label);
    this.button.title = label;
    this.button.dataset.seconds = String(this.value);
  }
}
