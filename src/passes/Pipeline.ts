import type { GlContext } from '../gl/GlContext.ts';
import { ComicBackgroundPass } from './ComicBackgroundPass.ts';
import { ComicFigurePass } from './ComicFigurePass.ts';
import { ComicGradePass } from './ComicGradePass.ts';
import { FeedPass } from './FeedPass.ts';
import type { FrameState, RenderPass } from './Pass.ts';
import { PortalCompositePass } from './PortalCompositePass.ts';
import { SpiderMaskPass } from './SpiderMaskPass.ts';
import { shouldRenderTwos, twosIndex } from './twos.ts';

/** Injectable for tests (spy passes); defaults to the real pass instances. */
export interface PipelinePasses {
  feed: RenderPass;
  background: RenderPass;
  figure: RenderPass;
  mask: RenderPass;
  grade: RenderPass;
  composite: RenderPass;
}

/** The real passes: feed to the default framebuffer, comic scene into the targets, portal composite. */
export function defaultPasses(): PipelinePasses {
  return {
    feed: new FeedPass(() => null),
    // Opaque room (comic look, or the plain mirrored camera image when the
    // background effect is off), then the figure, into the monster target.
    background: new ComicBackgroundPass((f) => f.targets.monster),
    figure: new ComicFigurePass((f) => f.targets.monster),
    // 3D Spider-Man mask with its lenses on the tracked face (needs a tracked face).
    mask: new SpiderMaskPass((f) => f.targets.monster),
    // Print grade of the monster target into the grade target.
    grade: new ComicGradePass(),
    composite: new PortalCompositePass(),
  };
}

/**
 * Holds fixed ordered pass lists. While the portal is closed only the feed
 * runs, straight to the default framebuffer. While it is active (opening,
 * open, closing) the comic scene (background, figure, Spider-Man mask into
 * targets.monster, then the print grade into targets.grade) runs "on twos":
 * only when the 12 fps frame index changes, on the frame the portal opens,
 * after a resize or after a background toggle; otherwise targets.grade is
 * held. PortalCompositePass then runs every display frame and writes the
 * feed outside the portal, the held comic image inside it, and the border.
 */
export class Pipeline {
  /** Portal closed: the feed to the default framebuffer. */
  readonly normal: RenderPass[];
  /** Comic scene, rendered on twos while the portal is active. */
  readonly comicScene: RenderPass[];
  /** Portal active: the composite to the default framebuffer, every frame. */
  readonly portal: RenderPass[];
  private readonly all: RenderPass[];
  private lastTwos: number | null = null;
  private wasActive = false;
  private lastBackgroundEffect: boolean | null = null;

  constructor(passes: PipelinePasses = defaultPasses()) {
    this.normal = [passes.feed];
    this.comicScene = [passes.background, passes.figure, passes.mask, passes.grade];
    this.portal = [passes.composite];
    this.all = [passes.feed, passes.background, passes.figure, passes.mask, passes.grade, passes.composite];
  }

  init(ctx: GlContext): void {
    for (const p of this.all) p.init(ctx);
  }

  render(frame: FrameState): void {
    if (frame.backgroundEffect !== this.lastBackgroundEffect) {
      this.lastBackgroundEffect = frame.backgroundEffect;
      this.lastTwos = null; // show the toggled background right away
    }
    const active = frame.portal.state !== 'closed';
    if (!active) {
      this.wasActive = false;
      this.lastTwos = null; // nothing is held across portal sessions
      runList(this.normal, frame);
      return;
    }
    if (!this.wasActive) {
      this.wasActive = true;
      this.lastTwos = null; // fresh comic frame on the frame the portal opens
    }
    if (shouldRenderTwos(this.lastTwos, frame.nowMs)) {
      this.lastTwos = twosIndex(frame.nowMs);
      runList(this.comicScene, frame); // each pass gated by its own enabled()
    }
    runList(this.portal, frame);
  }

  resize(w: number, h: number): void {
    this.lastTwos = null; // targets were reallocated; nothing is held
    for (const p of this.all) p.resize(w, h);
  }

  dispose(): void {
    for (const p of this.all) p.dispose();
  }
}

function runList(list: readonly RenderPass[], frame: FrameState): void {
  for (const p of list) {
    if (p.enabled(frame)) p.render(frame);
  }
}
