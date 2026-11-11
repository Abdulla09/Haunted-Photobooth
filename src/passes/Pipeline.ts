import type { GlContext } from '../gl/GlContext.ts';
import { ComicBackgroundPass } from './ComicBackgroundPass.ts';
import { ComicFigurePass } from './ComicFigurePass.ts';
import { ComicGradePass } from './ComicGradePass.ts';
import { FeedPass } from './FeedPass.ts';
import type { FrameState, Mode, RenderPass } from './Pass.ts';
import { PresentPass } from './PresentPass.ts';
import { ShatterPass } from './ShatterPass.ts';
import { SpiderMaskPass } from './SpiderMaskPass.ts';
import { shouldRenderTwos, twosIndex } from './twos.ts';
import { generateWedges } from '../shatter/wedges.ts';

/**
 * Holds fixed ordered pass lists. The comic scene (background, figure,
 * Spider-Man mask into targets.monster, then the print grade into
 * targets.grade) runs "on twos": only when the 12 fps frame index changes,
 * or right after a mode change or resize. The per-frame lists run every
 * frame: PresentPass shows the held graded image in Monster; in
 * Transitioning the feed and the shatter composite render at the display
 * rate over the held comic frame.
 */
export class Pipeline {
  readonly normal: RenderPass[];
  /** Comic scene, rendered on twos (Monster and Transitioning). */
  readonly comicScene: RenderPass[];
  readonly monster: RenderPass[];
  readonly transitioning: RenderPass[];
  private readonly all: RenderPass[];
  private readonly shatter: ShatterPass;
  private lastTwos: number | null = null;
  private lastMode: Mode | null = null;
  private lastBackgroundEffect: boolean | null = null;

  /** Generates a fresh wedge layout for a new transition. */
  beginShatter(seed: number): void {
    this.shatter.setWedges(generateWedges(seed));
  }

  constructor() {
    // Normal: feed straight to the default framebuffer.
    const normalFeed = new FeedPass(() => null);
    // Comic scene: opaque room (comic look, or the plain mirrored camera image when the
    // background effect is off), then the figure, into the monster target; grade into the grade target.
    const background = new ComicBackgroundPass((f) => f.targets.monster);
    const figure = new ComicFigurePass((f) => f.targets.monster);
    // 3D Spider-Man mask with its lenses on the tracked face (needs a tracked face).
    const mask = new SpiderMaskPass((f) => f.targets.monster);
    const grade = new ComicGradePass();
    // Monster: present the graded target.
    const present = new PresentPass();
    // Transitioning: the feed renders into targets.normal and the shatter composites it over targets.grade.
    const transFeed = new FeedPass((f) => f.targets.normal);
    const shatter = new ShatterPass();
    this.shatter = shatter;

    this.normal = [normalFeed];
    this.comicScene = [background, figure, mask, grade];
    this.monster = [present];
    this.transitioning = [transFeed, shatter];
    this.all = [shatter, normalFeed, background, figure, mask, grade, present, transFeed];
  }

  init(ctx: GlContext): void {
    for (const p of this.all) p.init(ctx);
  }

  /** Passes that run every frame in `mode` (the comic scene is handled separately). */
  listFor(mode: Mode): RenderPass[] {
    if (mode === 'monster') return this.monster;
    if (mode === 'transitioning') return this.transitioning;
    return this.normal;
  }

  render(frame: FrameState): void {
    if (frame.mode !== this.lastMode) {
      this.lastMode = frame.mode;
      this.lastTwos = null; // re-render immediately on entering a mode
    }
    if (frame.backgroundEffect !== this.lastBackgroundEffect) {
      this.lastBackgroundEffect = frame.backgroundEffect;
      this.lastTwos = null; // show the toggled background right away
    }
    if (frame.mode !== 'normal' && shouldRenderTwos(this.lastTwos, frame.nowMs)) {
      this.lastTwos = twosIndex(frame.nowMs);
      for (const p of this.comicScene) {
        if (p.enabled(frame)) p.render(frame);
      }
    }
    for (const p of this.listFor(frame.mode)) {
      if (p.enabled(frame)) p.render(frame);
    }
  }

  resize(w: number, h: number): void {
    this.lastTwos = null; // targets were reallocated; nothing is held
    for (const p of this.all) p.resize(w, h);
  }

  dispose(): void {
    for (const p of this.all) p.dispose();
  }
}
