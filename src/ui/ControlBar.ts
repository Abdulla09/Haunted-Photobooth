/**
 * Bottom-centre glass control bar: background picker | record | mask picker,
 * with the picker carousel host just above it. Mounted in #record (outside
 * the Output_Canvas, never recorded).
 */
export class ControlBar {
  readonly root: HTMLDivElement;
  readonly left: HTMLDivElement;
  readonly centre: HTMLDivElement;
  readonly right: HTMLDivElement;
  /** Picker carousels mount here. */
  readonly carousel: HTMLDivElement;

  constructor(container: HTMLElement) {
    const slot = (cls: string): HTMLDivElement => {
      const d = document.createElement('div');
      d.className = `bar-slot ${cls}`;
      return d;
    };
    this.root = document.createElement('div');
    this.root.className = 'control-bar';
    this.root.setAttribute('role', 'toolbar');
    this.root.setAttribute('aria-label', 'Controls');
    this.left = slot('bar-left');
    this.centre = slot('bar-centre');
    this.right = slot('bar-right');
    this.root.append(this.left, this.centre, this.right);
    this.carousel = document.createElement('div');
    this.carousel.className = 'carousel-host';
    container.append(this.carousel, this.root);
  }
}
