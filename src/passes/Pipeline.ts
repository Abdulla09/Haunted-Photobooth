import type { GlContext } from '../gl/GlContext.ts';
import { FeedPass } from './FeedPass.ts';
import { NoirBackgroundPass } from './NoirBackgroundPass.ts';
import { NoirCollarPass } from './NoirCollarPass.ts';
import { NoirFigurePass } from './NoirFigurePass.ts';
import { NoirGradePass } from './NoirGradePass.ts';
import { NoirHatPass } from './NoirHatPass.ts';
import { NoirLensPass } from './NoirLensPass.ts';
import { NoirMaskPass } from './NoirMaskPass.ts';
import type { FrameState, Mode, RenderPass } from './Pass.ts';
import { PresentPass } from './PresentPass.ts';
import { ShatterPass } from './ShatterPass.ts';
import { shouldRenderTwos, twosIndex } from './twos.ts';
import { generateWedges } from '../shatter/wedges.ts';

/**
 * Holds fixed ordered pass lists. The noir scene (background, figure, collar, mask, lenses, hat into
 * targets.monster, then the film grade into targets.grade) runs "on twos":
 * only when the 12 fps frame index changes, or right after a mode change or
 * resize. The per-frame lists run every frame: PresentPass shows the held
 * graded image in Monster; in Transitioning the feed and the shatter
 * composite render at the display rate over the held noir frame.
 */
export class Pipeline {
  readonly normal: RenderPass[];
  /** Noir scene, rendered on twos (Monster and Transitioning). */
  readonly noirScene: RenderPass[];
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
    // Noir scene: opaque room (noir look, or the plain mirrored camera image when the
    // background effect is off), then the figure, into the monster target; grade into the grade target.
    const background = new NoirBackgroundPass((f) => f.targets.monster);
    const figure = new NoirFigurePass((f) => f.targets.monster);
    // 3D popped collar behind the head (needs a tracked face; anchored to the shoulders when posed).
    const collar = new NoirCollarPass((f) => f.targets.monster);
    // 3D fabric mask on the tracked face mesh, over the figure's hood (needs a tracked face).
    const mask = new NoirMaskPass((f) => f.targets.monster);
    // Goggle lenses over the mask (needs a tracked face).
    const lens = new NoirLensPass((f) => f.targets.monster);
    // 3D fedora after the lenses, so the brim covers their tops.
    const hat = new NoirHatPass((f) => f.targets.monster);
    const grade = new NoirGradePass();
    // Monster: present the graded target.
    const present = new PresentPass();
    // Transitioning: the feed renders into targets.normal and the shatter composites it over targets.grade.
    const transFeed = new FeedPass((f) => f.targets.normal);
    const shatter = new ShatterPass();
    this.shatter = shatter;

    this.normal = [normalFeed];
    this.noirScene = [background, figure, collar, mask, lens, hat, grade];
    this.monster = [present];
    this.transitioning = [transFeed, shatter];
    this.all = [shatter, normalFeed, background, figure, collar, mask, lens, hat, grade, present, transFeed];
  }

  init(ctx: GlContext): void {
    for (const p of this.all) p.init(ctx);
  }

  /** Passes that run every frame in `mode` (the noir scene is handled separately). */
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
      for (const p of this.noirScene) {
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
