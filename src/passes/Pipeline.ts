import type { GlContext } from '../gl/GlContext.ts';
import { FeedPass } from './FeedPass.ts';
import type { FrameState, Mode, RenderPass } from './Pass.ts';
import { PersonPass } from './PersonPass.ts';
import { SkullPass } from './SkullPass.ts';
import { PresentPass } from './PresentPass.ts';
import { BackgroundPass } from './BackgroundPass.ts';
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
    // Monster: opaque misty background, person, skull into the monster
    // target, then present it.
    const background = new BackgroundPass((f) => f.targets.monster);
    const monsterPerson = new PersonPass((f) => f.targets.monster);
    const skull = new SkullPass((f) => f.targets.monster);
    const present = new PresentPass();
    // Transitioning: Monster passes (no present) render into targets.monster,
    // the feed renders into targets.normal, and the shatter pass composites both.
    const transFeed = new FeedPass((f) => f.targets.normal);
    const shatter = new ShatterPass();
    this.shatter = shatter;

    this.normal = [normalFeed];
    this.monster = [background, monsterPerson, skull, present];
    this.transitioning = [background, monsterPerson, skull, transFeed, shatter];
    this.all = [shatter, normalFeed, background, monsterPerson, skull, present, transFeed];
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
