import type { GlContext } from '../gl/GlContext.ts';
import { FeedPass } from './FeedPass.ts';
import { NoirBackgroundPass } from './NoirBackgroundPass.ts';
import { NoirFigurePass } from './NoirFigurePass.ts';
import type { FrameState, Mode, RenderPass } from './Pass.ts';
import { PresentPass } from './PresentPass.ts';
import { ShatterPass } from './ShatterPass.ts';
import { generateWedges } from '../shatter/wedges.ts';

/**
 * Holds three fixed ordered pass lists. Passes in the Monster list that
 * write into targets.monster are followed by PresentPass.
 */
export class Pipeline {
  readonly normal: RenderPass[];
  readonly monster: RenderPass[];
  readonly transitioning: RenderPass[];
  private readonly all: RenderPass[];
  private readonly shatter: ShatterPass;

  /** Generates a fresh wedge layout for a new transition. */
  beginShatter(seed: number): void {
    this.shatter.setWedges(generateWedges(seed));
  }

  constructor() {
    // Normal: feed straight to the default framebuffer.
    const normalFeed = new FeedPass(() => null);
    // Monster: opaque noir room, then the figure, into the monster target; present it.
    const background = new NoirBackgroundPass((f) => f.targets.monster);
    const figure = new NoirFigurePass((f) => f.targets.monster);
    const present = new PresentPass();
    // Transitioning: Monster passes (no present) render into targets.monster,
    // the feed renders into targets.normal, and the shatter pass composites both.
    const transFeed = new FeedPass((f) => f.targets.normal);
    const shatter = new ShatterPass();
    this.shatter = shatter;

    this.normal = [normalFeed];
    this.monster = [background, figure, present];
    this.transitioning = [background, figure, transFeed, shatter];
    this.all = [shatter, normalFeed, background, figure, present, transFeed];
  }

  init(ctx: GlContext): void {
    for (const p of this.all) p.init(ctx);
  }

  listFor(mode: Mode): RenderPass[] {
    if (mode === 'monster') return this.monster;
    if (mode === 'transitioning') return this.transitioning;
    return this.normal;
  }

  render(frame: FrameState): void {
    for (const p of this.listFor(frame.mode)) {
      if (p.enabled(frame)) p.render(frame);
    }
  }

  resize(w: number, h: number): void {
    for (const p of this.all) p.resize(w, h);
  }

  dispose(): void {
    for (const p of this.all) p.dispose();
  }
}
