import { pickerKey } from './pickerNav';

export interface PickerOption<T extends string> {
  id: T;
  /** Screen-reader name (aria-label only; nothing visible). */
  label: string;
  /** Inline SVG markup (pickerIcons.ts). */
  icon: string;
}

/** Keeps at most one picker popout open. */
export class PickerGroup {
  private readonly members: Array<{ close(): void }> = [];
  add(p: { close(): void }): void {
    this.members.push(p);
  }
  closeOthers(keep: unknown): void {
    for (const m of this.members) if (m !== keep) m.close();
  }
}

let nextId = 0;

/**
 * Icon-only round button in the right-hand control column that opens a
 * horizontal popout strip to its left with one round icon per option
 * (menu button pattern: role="menu" with menuitemradio options, aria-checked
 * on the selected one). Tap outside or on the button closes; Escape closes
 * and returns focus to the button; arrows / Home / End move focus. HTML
 * outside the Output_Canvas, so it is never recorded.
 */
export class ScenePicker<T extends string> {
  readonly root: HTMLDivElement;
  private readonly button: HTMLButtonElement;
  private readonly pop: HTMLDivElement;
  private readonly items: HTMLButtonElement[] = [];
  private readonly options: readonly PickerOption<T>[];
  private readonly group: PickerGroup;
  private selected: T;
  private readonly onOutside = (e: Event): void => {
    if (!this.isOpen) return;
    if (e.target instanceof Node && this.root.contains(e.target)) return;
    this.close();
  };

  constructor(
    label: string,
    buttonIcon: string,
    options: readonly PickerOption<T>[],
    initial: T,
    onSelect: (id: T) => void,
    group: PickerGroup,
  ) {
    this.options = options;
    this.group = group;
    this.selected = initial;
    const popId = `picker-pop-${nextId++}`;

    const root = document.createElement('div');
    root.className = 'picker';

    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ctl-button picker-button';
    b.innerHTML = buttonIcon;
    b.setAttribute('aria-label', label);
    b.setAttribute('aria-haspopup', 'menu');
    b.setAttribute('aria-expanded', 'false');
    b.setAttribute('aria-controls', popId);
    b.addEventListener('click', () => (this.isOpen ? this.close() : this.open(true)));
    b.addEventListener('keydown', (e) => {
      if (!this.isOpen && (e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowUp')) {
        e.preventDefault();
        this.open(true);
      }
    });

    const pop = document.createElement('div');
    pop.className = 'picker-pop';
    pop.id = popId;
    pop.hidden = true;
    pop.setAttribute('role', 'menu');
    pop.setAttribute('aria-label', label);
    pop.setAttribute('aria-orientation', 'horizontal');
    for (const o of options) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'picker-option';
      item.innerHTML = o.icon;
      item.tabIndex = -1;
      item.setAttribute('role', 'menuitemradio');
      item.setAttribute('aria-label', o.label);
      item.dataset.id = o.id;
      item.addEventListener('click', () => {
        this.set(o.id);
        onSelect(o.id);
      });
      this.items.push(item);
      pop.appendChild(item);
    }

    root.addEventListener('keydown', (e) => this.handleKey(e));
    root.append(b, pop);
    this.root = root;
    this.button = b;
    this.pop = pop;
    group.add(this);
    document.addEventListener('pointerdown', this.onOutside, true);
    this.set(initial);
  }

  get isOpen(): boolean {
    return !this.pop.hidden;
  }

  /** Shows `id` as the selected option (does not call onSelect). */
  set(id: T): void {
    this.selected = id;
    for (const item of this.items) {
      const on = item.dataset.id === id;
      item.setAttribute('aria-checked', on ? 'true' : 'false');
      item.classList.toggle('selected', on);
    }
  }

  open(focusSelected: boolean): void {
    if (this.isOpen) return;
    this.group.closeOthers(this);
    this.pop.hidden = false;
    this.button.setAttribute('aria-expanded', 'true');
    this.button.classList.add('open');
    if (focusSelected) this.focusItem(Math.max(0, this.options.findIndex((o) => o.id === this.selected)));
  }

  close(returnFocus = false): void {
    if (!this.isOpen) return;
    this.pop.hidden = true;
    this.button.setAttribute('aria-expanded', 'false');
    this.button.classList.remove('open');
    if (returnFocus) this.button.focus();
  }

  dispose(): void {
    document.removeEventListener('pointerdown', this.onOutside, true);
    this.root.remove();
  }

  private focusItem(index: number): void {
    this.items.forEach((item, i) => (item.tabIndex = i === index ? 0 : -1));
    this.items[index]?.focus();
  }

  private handleKey(e: KeyboardEvent): void {
    if (!this.isOpen) return;
    const inPop = e.target instanceof Node && this.pop.contains(e.target);
    if (!inPop) {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.close(true);
      }
      return;
    }
    const current = this.items.indexOf(e.target as HTMLButtonElement);
    const action = pickerKey(e.key, current, this.items.length);
    if (!action) return;
    if (action.kind === 'close') {
      // Tab moves on naturally from the button; Escape stays on it.
      if (e.key === 'Escape') e.preventDefault();
      this.close(true);
      return;
    }
    e.preventDefault();
    this.focusItem(action.index);
  }
}
