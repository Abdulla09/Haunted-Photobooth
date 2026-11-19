import type { GlContext } from '../gl/GlContext.ts';
import { ensureTarget } from '../gl/blur.ts';
import { withIncludes } from '../gl/glslInclude.ts';
import { GlState } from '../gl/GlState.ts';
import { Program } from '../gl/Program.ts';
import { Quad } from '../gl/Quad.ts';
import { disposeTarget, type Target } from '../gl/Targets.ts';
import { PALETTE_VEC3, type Vec3 } from '../app/palette.ts';
import vert from '../shaders/fullscreen.vert.glsl?raw';
import halftoneSrc from '../shaders/halftone.glsl?raw';
import bgFrag from '../shaders/comic_bg.frag.glsl?raw';
import feedFrag from '../shaders/feed.frag.glsl?raw';
import { burstCenterUv, halftoneCellPx, SUNBURST_RAYS } from './comicMath.ts';
import type { FrameState, RenderPass } from './Pass.ts';

/** Background halftone period relative to the figure's (bolder dots). */
const BG_CELL_SCALE = 2.4;
/** Per-render easing of the burst centre toward the head. */
const CENTER_EASE = 0.35;
/** Radial core, edge and halftone dot colours of the sunburst panel. */
type BurstTint = readonly [core: Vec3, edge: Vec3, dot: Vec3];
const SUNBURST_TINT: BurstTint = [PALETTE_VEC3.yellow, PALETTE_VEC3.orange, PALETTE_VEC3.dotOrange];
/**
 * TODO(backgrounds step): moonlit, graveyard, hellfire and cursedTv get their
 * own shaders in the backgrounds step. Until then they reuse the sunburst
 * shader with a placeholder tint so the picker is visibly wired.
 */
const PLACEHOLDER_TINTS: Record<'moonlit' | 'graveyard' | 'hellfire' | 'cursedTv', BurstTint> = {
  moonlit: [PALETTE_VEC3.blue, PALETTE_VEC3.navy, PALETTE_VEC3.cyan],
  graveyard: [PALETTE_VEC3.paper, PALETTE_VEC3.blue, PALETTE_VEC3.navy],
  hellfire: [PALETTE_VEC3.orange, PALETTE_VEC3.printRed, PALETTE_VEC3.ink],
  cursedTv: [PALETTE_VEC3.cyan, PALETTE_VEC3.blue, PALETTE_VEC3.navy],
};

/**
 * Bright comic background: the mirrored camera colour at 1/4 res (only for
 * faint room shapes; none where the person mask is), then comic_bg.frag.glsl (yellow radial field, sunburst
 * centred behind the head, bold orange halftone). Opaque output. Dispatches
 * on frame.background: 'plainRoom' only copies the mirrored camera image (the
 * shared colour grade still runs over it); 'sunburst' is the panel above; the
 * others are placeholders for now (PLACEHOLDER_TINTS).
 */
export class ComicBackgroundPass implements RenderPass {
  readonly name = 'comic-background';
  private ctx!: GlContext;
  private bg!: Program;
  private feed!: Program;
  private quad!: Quad;
  private q: Target | null = null;
  private center: [number, number] | null = null;
  private readonly pickTarget: (frame: FrameState) => Target | null;

  constructor(pickTarget: (frame: FrameState) => Target | null = () => null) {
    this.pickTarget = pickTarget;
  }

  init(ctx: GlContext): void {
    this.ctx = ctx;
    const gl = ctx.gl;
    this.bg = new Program(gl, vert, withIncludes(bgFrag, halftoneSrc), 'comic_bg');
    this.feed = new Program(gl, vert, feedFrag, 'feed');
    this.quad = new Quad(gl);
  }

  enabled(_frame: FrameState): boolean {
    return true;
  }

  private drawFeed(frame: FrameState, target: Target | null): void {
    const gl = this.ctx.gl;
    GlState.begin(gl, target, 'off', frame.size);
    this.feed.use();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, frame.textures.video);
    this.feed.setInt('uVideo', 0);
    this.quad.draw();
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  render(frame: FrameState): void {
    const target = this.pickTarget(frame);
    switch (frame.background) {
      case 'plainRoom':
        this.drawFeed(frame, target);
        return;
      case 'sunburst':
        this.drawSunburst(frame, target, SUNBURST_TINT);
        return;
      case 'moonlit':
      case 'graveyard':
      case 'hellfire':
      case 'cursedTv':
        this.drawSunburst(frame, target, PLACEHOLDER_TINTS[frame.background]);
        return;
      default:
        assertNever(frame.background);
    }
  }
  private drawSunburst(frame: FrameState, target: Target | null, tint: BurstTint): void {
    const gl = this.ctx.gl;
    const { w, h } = frame.size;
    this.q = ensureTarget(gl, this.q, w / 4, h / 4);
    // 1. Mirrored colour -> 1/4 res.
    this.drawFeed(frame, this.q);

    // 2. Burst centre eases toward the head (no jump when tracking drops).
    const [tx, ty] = burstCenterUv(frame.head);
    if (!this.center) this.center = [tx, ty];
    this.center[0] += (tx - this.center[0]) * CENTER_EASE;
    this.center[1] += (ty - this.center[1]) * CENTER_EASE;

    // 3. Bright comic background into the destination.
    const res: [number, number] = target ? [target.w, target.h] : [w, h];
    GlState.begin(gl, target, 'off', frame.size);
    const p = this.bg;
    p.use();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.q.tex);
    p.setInt('uColor', 0);
    p.setFloat('uQTexel', [1 / this.q.w, 1 / this.q.h]);
    p.setFloat('uRes', res);
    p.setFloat('uCenter', this.center);
    p.setFloat('uCell', halftoneCellPx(res[1]) * BG_CELL_SCALE);
    p.setFloat('uRays', SUNBURST_RAYS);
    p.setFloat('uCore', tint[0]);
    p.setFloat('uEdge', tint[1]);
    p.setFloat('uDot', tint[2]);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, frame.textures.mask);
    p.setInt('uMask', 1);
    p.setInt('uHasMask', frame.hasSegmenter ? 1 : 0);
    this.quad.draw();
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  resize(_w: number, _h: number): void {}

  dispose(): void {
    if (!this.ctx) return;
    const gl = this.ctx.gl;
    if (this.q) disposeTarget(gl, this.q);
    this.q = null;
    this.bg.dispose();
    this.feed.dispose();
    this.quad.dispose();
  }
}
function assertNever(x: never): never {
  throw new Error(`comic-background: unknown background ${String(x)}`);
}
