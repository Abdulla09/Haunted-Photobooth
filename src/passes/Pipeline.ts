import type { BackgroundId, MaskId } from '../app/sceneOptions.ts';
import type { GlContext } from '../gl/GlContext.ts';
import { ComicBackgroundPass } from './ComicBackgroundPass.ts';
import { ComicFigurePass } from './ComicFigurePass.ts';
import { ComicGradePass } from './ComicGradePass.ts';
import { FeedPass } from './FeedPass.ts';
import { MaskSelectPass } from './MaskSelectPass.ts';
import { MummyPass } from './MummyPass.ts';
import type { FrameState, RenderPass } from './Pass.ts';
import { PlaguePass } from './PlaguePass.ts';
import { PortalCompositePass } from './PortalCompositePass.ts';
import { PumpkinPass } from './PumpkinPass.ts';
import { SkullPass } from './SkullPass.ts';
import { StalkerPass } from './StalkerPass.ts';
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
    // Opaque room (the selected comic background, or the plain mirrored camera
    // image for 'plainRoom'), then the figure, into the monster target.
    background: new ComicBackgroundPass((f) => f.targets.monster),
    figure: new ComicFigurePass((f) => f.targets.monster),
    // The selected head mask on the tracked face (needs a tracked face). Skull =
    // 3D skull + cervical spine, jaw following the mouth.
    // Pumpkin = carved jack-o'-lantern with a candle inside. Plague = beaked
    // plague doctor mask in a leather hood. Mummy = bandaged head wrap whose
    // front follows the live face landmarks. Stalker = angular black silhouette
    // head with burning eyes and a jagged grin (the body becomes a silhouette).
    mask: new MaskSelectPass(
      {
        skull: new SkullPass((f) => f.targets.monster),
        pumpkin: new PumpkinPass((f) => f.targets.monster),
        plague: new PlaguePass((f) => f.targets.monster),
        mummy: new MummyPass((f) => f.targets.monster),
        stalker: new StalkerPass((f) => f.targets.monster),
      },
      'skull',
    ),
    // Print grade of the monster target into the grade target.
    grade: new ComicGradePass(),
    composite: new PortalCompositePass(),
  };
}

/**
 * Holds fixed ordered pass lists. While the portal is closed only the feed
 * runs, straight to the default framebuffer. While it is active (opening,
 * open, closing) the comic scene (background, figure, skull into
 * targets.monster, then the print grade into targets.grade) runs "on twos":
 * only when the 12 fps frame index changes, on the frame the portal opens,
 * after a resize or after a background / mask change; otherwise targets.grade is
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
  private lastBackground: BackgroundId | null = null;
  private lastMask: MaskId | null = null;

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
    if (frame.background !== this.lastBackground || frame.mask !== this.lastMask) {
      this.lastBackground = frame.background;
      this.lastMask = frame.mask;
      this.lastTwos = null; // show the newly picked background / mask right away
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
