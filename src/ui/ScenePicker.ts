import { pickerKey, stripLeft } from './pickerNav';

/** Gap kept between an option strip and the host's edges (px). */
const STRIP_PAD = 12;

export interface PickerOption<T extends string> {
  id: T;
  /** Screen-reader name (aria-label / title only; nothing visible). */
  label: string;
  /** Inline SVG markup (pickerIcons.ts): the fallback when the thumbnail is missing. */
  icon: string;
  /** Pre-rendered thumbnail URL (public/thumbs/). */
  thumb?: string;
  /** Shows a small live camera frame (painted by PickerEnv.paintLive). */
  live?: boolean;
}

export interface PickerEnv {
  /** Where the option carousel is mounted (above the control bar). */
  host: HTMLElement;
  /** Paints the current camera frame into `c`; false when there is none yet. */
  paintLive?: (c: HTMLCanvasElement) => boolean;
}

/** Keeps at most one picker carousel open. */
export class PickerGroup {
  private readonly members: Array<{ close(): void; readonly isOpen: boolean }> = [];
  add(p: { close(): void; readonly isOpen: boolean }): void {
    this.members.push(p);
  }
  closeOthers(keep: unknown): void {
    for (const m of this.members) if (m !== keep) m.close();
  }
  get anyOpen(): boolean {
    return this.members.some((m) => m.isOpen);
  }
  /** Closes every open carousel; true when one was open. */
  closeAll(): boolean {
    const was = this.anyOpen;
    for (const m of this.members) m.close();
    return was;
  }
}

/** How often live frames refresh: in the open carousel, and on the picker button. */
const LIVE_OPEN_MS = 700;
const LIVE_BUTTON_MS = 2000;

let nextId = 0;

/**
 * The option's picture: the SVG icon underneath, the thumbnail (or live
 * frame) over it. A thumbnail that fails to load removes itself, leaving the icon.
 */
function visual<T extends string>(o: PickerOption<T>, live: HTMLCanvasElement[]): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = 'pk-visual';
  span.innerHTML = o.icon;
  if (o.thumb) {
    const img = document.createElement('img');
    img.className = 'pk-thumb';
    img.alt = '';
    img.decoding = 'async';
    img.draggable = false;
    img.addEventListener('error', () => img.remove(), { once: true });
    img.src = o.thumb;
    span.appendChild(img);
  } else if (o.live) {
    const c = document.createElement('canvas');
    c.className = 'pk-thumb pk-live';
    c.width = 128;
    c.height = 128;
    c.hidden = true;
    live.push(c);
    span.appendChild(c);
  }
  return span;
}

/**
 * Round picker button in the bottom control bar showing the current choice
 * (thumbnail + an optional small kind badge). It opens a horizontal strip of
 * round options above the bar, centred on the button and clamped to the
 * screen (menu button pattern: role="menu" with
 * menuitemradio options, aria-checked on the selected one). Tap outside or on
 * the button closes; Escape closes and returns focus to the button; arrows /
 * Home / End move focus. HTML outside the Output_Canvas, never recorded.
 */
export class ScenePicker<T extends string> {
  readonly root: HTMLDivElement;
  private readonly button: HTMLButtonElement;
  private readonly face: HTMLSpanElement;
  private readonly pop: HTMLDivElement;
  private readonly items: HTMLButtonElement[] = [];
  private readonly options: readonly PickerOption<T>[];
  private readonly group: PickerGroup;
  private readonly env: PickerEnv;
  private readonly popLive: HTMLCanvasElement[] = [];
  private buttonLive: HTMLCanvasElement[] = [];
  private selected: T;
  private liveTimer: ReturnType<typeof setInterval> | null = null;
  private readonly buttonTimer: ReturnType<typeof setInterval> | null = null;
  private readonly onOutside = (e: Event): void => {
    if (!this.isOpen) return;
    if (e.target instanceof Node && (this.root.contains(e.target) || this.pop.contains(e.target))) return;
    this.close();
  };
  private readonly onResize = (): void => this.place();

  /**
   * `badgeIcon` '' shows no badge. `kind` is added as a class to the picker
   * and its strip (styling hook, e.g. 'clip').
   */
  constructor(
    label: string,
    badgeIcon: string,
    options: readonly PickerOption<T>[],
    initial: T,
    onSelect: (id: T) => void,
    group: PickerGroup,
    env: PickerEnv,
    kind = '',
  ) {
    this.options = options;
    this.group = group;
    this.env = env;
    this.selected = initial;
    const popId = `picker-pop-${nextId++}`;

    const root = document.createElement('div');
    root.className = kind ? `picker ${kind}` : 'picker';

    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ctl-button picker-button';
    b.setAttribute('aria-label', label);
    b.title = label;
    b.setAttribute('aria-haspopup', 'menu');
    b.setAttribute('aria-expanded', 'false');
    b.setAttribute('aria-controls', popId);
    b.addEventListener('click', () => (this.isOpen ? this.close() : this.open(false)));
    b.addEventListener('keydown', (e) => {
      if (!this.isOpen && (e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowUp')) {
        e.preventDefault();
        this.open(true);
      } else if (this.isOpen && e.key === 'Escape') {
        e.preventDefault();
        this.close(true);
      }
    });
    const face = document.createElement('span');
    face.className = 'picker-face';
    b.append(face);
    if (badgeIcon) {
      const badge = document.createElement('span');
      badge.className = 'picker-badge';
      badge.innerHTML = badgeIcon;
      b.append(badge);
    }

    const pop = document.createElement('div');
    pop.className = kind ? `picker-pop ${kind}` : 'picker-pop';
    pop.id = popId;
    pop.hidden = true;
    pop.setAttribute('role', 'menu');
    pop.setAttribute('aria-label', label);
    pop.setAttribute('aria-orientation', 'horizontal');
    for (const o of options) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'picker-option';
      item.appendChild(visual(o, this.popLive));
      item.tabIndex = -1;
      item.setAttribute('role', 'menuitemradio');
      item.setAttribute('aria-label', o.label);
      item.title = o.label;
      item.dataset.id = o.id;
      item.addEventListener('click', () => {
        this.set(o.id);
        onSelect(o.id);
      });
      this.items.push(item);
      pop.appendChild(item);
    }
    pop.addEventListener('keydown', (e) => this.handleKey(e));

    root.append(b);
    env.host.appendChild(pop);
    this.root = root;
    this.button = b;
    this.face = face;
    this.pop = pop;
    group.add(this);
    document.addEventListener('pointerdown', this.onOutside, true);
    this.set(initial);
    if (options.some((o) => o.live) && env.paintLive) {
      this.buttonTimer = setInterval(() => this.paint(this.buttonLive), LIVE_BUTTON_MS);
    }
  }

  get isOpen(): boolean {
    return !this.pop.hidden;
  }

  /** Shows `id` as the selected option (does not call onSelect). */
  set(id: T): void {
    const changed = id !== this.selected || this.face.childElementCount === 0;
    this.selected = id;
    for (const item of this.items) {
      const on = item.dataset.id === id;
      item.setAttribute('aria-checked', on ? 'true' : 'false');
      item.classList.toggle('selected', on);
    }
    if (changed) {
      const o = this.options.find((x) => x.id === id) ?? this.options[0];
      this.buttonLive = [];
      if (o) this.face.replaceChildren(visual(o, this.buttonLive));
      this.paint(this.buttonLive);
    }
    if (this.isOpen) this.scrollToSelected('smooth');
  }

  open(focusSelected: boolean): void {
    if (this.isOpen || this.button.disabled) return;
    this.group.closeOthers(this);
    this.pop.hidden = false;
    this.place();
    window.addEventListener('resize', this.onResize);
    this.button.setAttribute('aria-expanded', 'true');
    this.button.classList.add('open');
    this.scrollToSelected('auto');
    if (this.popLive.length && this.env.paintLive) {
      this.paint(this.popLive);
      this.liveTimer = setInterval(() => this.paint(this.popLive), LIVE_OPEN_MS);
    }
    const index = Math.max(0, this.options.findIndex((o) => o.id === this.selected));
    if (focusSelected) this.focusItem(index);
    else this.items.forEach((item, i) => (item.tabIndex = i === index ? 0 : -1));
  }

  close(returnFocus = false): void {
    if (!this.isOpen) return;
    this.pop.hidden = true;
    window.removeEventListener('resize', this.onResize);
    this.button.setAttribute('aria-expanded', 'false');
    this.button.classList.remove('open');
    if (this.liveTimer !== null) clearInterval(this.liveTimer);
    this.liveTimer = null;
    if (returnFocus) this.button.focus();
  }

  /** Locks the picker (closing its strip), e.g. during a countdown or recording. */
  setDisabled(on: boolean): void {
    if (on) this.close();
    this.button.disabled = on;
  }

  dispose(): void {
    this.close();
    if (this.buttonTimer !== null) clearInterval(this.buttonTimer);
    document.removeEventListener('pointerdown', this.onOutside, true);
    this.root.remove();
    this.pop.remove();
  }

  private paint(canvases: readonly HTMLCanvasElement[]): void {
    const fn = this.env.paintLive;
    if (!fn) return;
    for (const c of canvases) c.hidden = !fn(c);
  }

  /** Centres the open strip over its button, clamped inside the host. */
  private place(): void {
    if (!this.isOpen) return;
    const host = this.env.host.getBoundingClientRect();
    const b = this.button.getBoundingClientRect();
    const x = stripLeft(b.left + b.width / 2 - host.left, this.pop.offsetWidth, host.width, STRIP_PAD);
    this.pop.style.left = `${Math.round(x)}px`;
  }

  private scrollToSelected(behavior: ScrollBehavior): void {
    const item = this.items.find((i) => i.dataset.id === this.selected);
    // Horizontal only: never scroll the page.
    if (!item) return;
    const pop = this.pop;
    const left = item.offsetLeft - (pop.clientWidth - item.offsetWidth) / 2;
    if (typeof pop.scrollTo === 'function') pop.scrollTo({ left: Math.max(0, left), behavior });
  }

  private focusItem(index: number): void {
    this.items.forEach((item, i) => (item.tabIndex = i === index ? 0 : -1));
    this.items[index]?.focus({ preventScroll: true });
  }

  private handleKey(e: KeyboardEvent): void {
    if (!this.isOpen) return;
    const current = this.items.indexOf(e.target as HTMLButtonElement);
    const action = pickerKey(e.key, current, this.items.length);
    if (!action) return;
    if (action.kind === 'close') {
      e.preventDefault();
      this.close(true);
      return;
    }
    e.preventDefault();
    this.focusItem(action.index);
    this.items[action.index]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }
}
