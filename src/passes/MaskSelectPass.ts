import { MASK_IDS, type MaskId } from '../app/sceneOptions.ts';
import type { GlContext } from '../gl/GlContext.ts';
import type { FrameState, RenderPass } from './Pass.ts';

/**
 * One head mask of the comic scene (e.g. SkullPass: skull + cervical spine).
 * A mask pass draws only its own mesh over the figure in the target it was
 * given; the head zone / hair hiding stays shared in ComicFigurePass.
 */
export type MaskPass = RenderPass;

/** The mask passes by id; missing ids fall back to `fallback` (see maskFor). */
export type MaskRegistry = Partial<Record<MaskId, MaskPass>>;

/** The pass that draws `id`: its own pass if registered, else the fallback mask's. */
export function maskFor(registry: MaskRegistry, id: MaskId, fallback: MaskId): MaskPass | undefined {
  return registry[id] ?? registry[fallback];
}

/**
 * The Pipeline's mask slot: runs the pass of frame.mask. Every distinct
 * registered pass is initialised, resized and disposed once, so assets of all
 * masks load up front and switching is instant.
 */
export class MaskSelectPass implements RenderPass {
  readonly name = 'mask';
  private readonly registry: MaskRegistry;
  private readonly fallback: MaskId;
  private readonly unique: MaskPass[];

  constructor(registry: MaskRegistry, fallback: MaskId) {
    if (!registry[fallback]) throw new Error(`mask: fallback '${fallback}' is not registered`);
    this.registry = registry;
    this.fallback = fallback;
    this.unique = [...new Set(MASK_IDS.map((id) => registry[id]).filter((p): p is MaskPass => !!p))];
  }

  /** The pass that draws id (its own, or the fallback mask's). */
  passFor(id: MaskId): MaskPass {
    return maskFor(this.registry, id, this.fallback)!;
  }

  private current(frame: FrameState): MaskPass {
    return this.passFor(frame.mask);
  }

  init(ctx: GlContext): void {
    for (const p of this.unique) p.init(ctx);
  }

  enabled(frame: FrameState): boolean {
    return this.current(frame).enabled(frame);
  }

  render(frame: FrameState): void {
    this.current(frame).render(frame);
  }

  resize(w: number, h: number): void {
    for (const p of this.unique) p.resize(w, h);
  }

  dispose(): void {
    for (const p of this.unique) p.dispose();
  }
}
