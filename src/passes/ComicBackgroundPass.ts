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
import moonlitFrag from '../shaders/bg_moonlit.frag.glsl?raw';
import graveyardFrag from '../shaders/bg_graveyard.frag.glsl?raw';
import hellfireFrag from '../shaders/bg_hellfire.frag.glsl?raw';
import cursedTvFrag from '../shaders/bg_cursedtv.frag.glsl?raw';
import bloodRedFrag from '../shaders/bg_bloodred.frag.glsl?raw';
import noiseSrc from '../shaders/scene_noise.glsl?raw';
import treeSrc from '../shaders/dead_tree.glsl?raw';
import { BLOOD_CENTRE, BLOOD_EDGE, GRAIN_BOTTOM, GRAIN_TOP, grainSeed } from './bloodRedScene.ts';
import { burstCenterUv, halftoneCellPx, SUNBURST_RAYS } from './comicMath.ts';
import { glitchStripes, MAX_GLITCH_STRIPES, tvFrameFh } from './cursedTvScene.ts';
import { emberUniforms, MAX_EMBERS } from './hellfireScene.ts';
import { treeLayout, watcherUniform } from './deadForestScene.ts';
import { CEMETERY_TREE, gravestoneLayout } from './fogCemeteryScene.ts';
import { moonRadiusFh, portalBoxUv } from './nightScene.ts';
import type { FrameState, RenderPass } from './Pass.ts';

/** Background halftone period relative to the figure's (bolder dots). */
const BG_CELL_SCALE = 2.4;
/** Per-render easing of the burst centre toward the head. */
const CENTER_EASE = 0.35;
/** Radial core, edge and halftone dot colours of the sunburst panel. */
type BurstTint = readonly [core: Vec3, edge: Vec3, dot: Vec3];
const SUNBURST_TINT: BurstTint = [PALETTE_VEC3.yellow, PALETTE_VEC3.orange, PALETTE_VEC3.dotOrange];
/** Procedural backgrounds: halftone period relative to the figure's. */
const NIGHT_CELL_SCALE = 2.0;
/** Fixed Fog cemetery gravestone layout seed. */
const STONE_SEED = 5;
/** Fixed Dead forest tree layout seed. */
const TREE_SEED = 11;

/**
 * Comic backgrounds, dispatched on frame.background:
 * - 'plainRoom' only copies the mirrored camera image (the shared colour
 *   grade still runs over it);
 * - 'sunburst': the mirrored camera colour at 1/4 res (only for faint room
 *   shapes; none where the person mask is), then comic_bg.frag.glsl (yellow
 *   radial field, sunburst centred behind the head, bold orange halftone);
 * - 'moonlit' / 'graveyard' / 'hellfire' / 'cursedTv' / 'bloodRed': bg_moonlit /
 *   bg_graveyard / bg_hellfire / bg_cursedtv / bg_bloodred.frag.glsl, fully
 *   procedural (no room), the scenery framed by the portal box (nightScene.ts).
 *   'moonlit' is the Dead forest, a photographic night still with film noise
 *   (scene_noise.glsl, deadForestScene.ts); Hellfire keeps the comic look
 *   (hellfireScene.ts); Blood red is a flat grainy red field (bloodRedScene.ts).
 * Opaque output.
 */
export class ComicBackgroundPass implements RenderPass {
  readonly name = 'comic-background';
  private ctx!: GlContext;
  private bg!: Program;
  private procedural!: Record<ProceduralBg, Program>;
  private feed!: Program;
  private quad!: Quad;
  private q: Target | null = null;
  private center: [number, number] | null = null;
  private box: [number, number, number, number] | null = null;
  private moonR: number | null = null;
  /** Eased TV set frame (cursedTvScene.tvFrameFh). */
  private tv: number[] | null = null;
  private readonly trees = treeLayout(TREE_SEED);
  private readonly embers = new Float32Array(MAX_EMBERS * 4);
  private readonly glitch = new Float32Array(MAX_GLITCH_STRIPES * 4);
  private readonly stones = gravestoneLayout(STONE_SEED);
  private readonly pickTarget: (frame: FrameState) => Target | null;

  constructor(pickTarget: (frame: FrameState) => Target | null = () => null) {
    this.pickTarget = pickTarget;
  }

  init(ctx: GlContext): void {
    this.ctx = ctx;
    const gl = ctx.gl;
    this.bg = new Program(gl, vert, withIncludes(bgFrag, halftoneSrc), 'comic_bg');
    const make = (src: string, label: string) => new Program(gl, vert, withIncludes(src, halftoneSrc), label);
    // Photographic scenes: film noise instead of the halftone screen.
    const film = (src: string, label: string) => new Program(gl, vert, withIncludes(src, noiseSrc, treeSrc), label);
    this.procedural = {
      moonlit: film(moonlitFrag, 'bg_moonlit'),
      graveyard: film(graveyardFrag, 'bg_graveyard'),
      hellfire: make(hellfireFrag, 'bg_hellfire'),
      cursedTv: make(cursedTvFrag, 'bg_cursedtv'),
      bloodRed: make(bloodRedFrag, 'bg_bloodred'),
    };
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
      case 'bloodRed':
        this.drawNight(frame, target, frame.background);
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
    this.easeCenter(frame);
    if (!this.center) return;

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

  private easeCenter(frame: FrameState): void {
    const [tx, ty] = burstCenterUv(frame.head);
    if (!this.center) this.center = [tx, ty];
    this.center[0] += (tx - this.center[0]) * CENTER_EASE;
    this.center[1] += (ty - this.center[1]) * CENTER_EASE;
  }

  /** Moonlit night / Graveyard fog / Hellfire / Cursed TV / Blood red: one procedural full-screen draw. */
  private drawNight(frame: FrameState, target: Target | null, id: ProceduralBg): void {
    const gl = this.ctx.gl;
    const { w, h } = frame.size;
    this.easeCenter(frame);
    const tb = portalBoxUv(frame.portal);
    if (!this.box) this.box = [tb[0], tb[1], tb[2], tb[3]];
    for (let i = 0; i < 4; i++) this.box[i] += (tb[i] - this.box[i]) * CENTER_EASE;
    if (!this.center) return;
    const tr = moonRadiusFh(frame.head);
    this.moonR = this.moonR === null ? tr : this.moonR + (tr - this.moonR) * CENTER_EASE;

    const res: [number, number] = target ? [target.w, target.h] : [w, h];
    GlState.begin(gl, target, 'off', frame.size);
    const p = this.procedural[id];
    p.use();
    p.setFloat('uRes', res);
    p.setFloat('uCenter', this.center);
    p.setFloat('uCell', halftoneCellPx(res[1]) * NIGHT_CELL_SCALE);
    p.setFloat('uBox', this.box);
    p.setFloat('uTwos', frame.twos);
    p.setFloat('uMoonR', this.moonR);
    switch (id) {
      case 'moonlit':
        gl.uniform4fv(p.loc('uTrees'), this.trees);
        p.setFloat('uWatcher', watcherUniform(frame.twos));
        break;
      case 'graveyard':
        gl.uniform4fv(p.loc('uStonesA'), this.stones.a);
        gl.uniform4fv(p.loc('uStonesB'), this.stones.b);
        p.setFloat('uTree', CEMETERY_TREE);
        break;
      case 'hellfire':
        gl.uniform4fv(p.loc('uEmbers'), emberUniforms(frame.twos, this.embers));
        break;
      case 'cursedTv': {
        const tf = tvFrameFh(frame.portal, res[0] / res[1]);
        if (!this.tv) this.tv = tf;
        for (let i = 0; i < 6; i++) this.tv[i] += (tf[i] - this.tv[i]) * CENTER_EASE;
        const len = Math.hypot(this.tv[4], this.tv[5]) || 1;
        p.setFloat('uFrame', [this.tv[0], this.tv[1], this.tv[2], this.tv[3]]);
        p.setFloat('uAxis', [this.tv[4] / len, this.tv[5] / len]);
        gl.uniform4fv(p.loc('uGlitch'), glitchStripes(frame.twos, this.glitch));
        break;
      }
      case 'bloodRed':
        p.setFloat('uCentre', BLOOD_CENTRE);
        p.setFloat('uEdge', BLOOD_EDGE);
        p.setFloat('uGrain', [GRAIN_TOP, GRAIN_BOTTOM]);
        p.setFloat('uGrainSeed', grainSeed(frame.twos));
        break;
      default:
        assertNever(id);
    }
    this.quad.draw();
  }

  resize(_w: number, _h: number): void {}

  dispose(): void {
    if (!this.ctx) return;
    const gl = this.ctx.gl;
    if (this.q) disposeTarget(gl, this.q);
    this.q = null;
    this.bg.dispose();
    for (const p of Object.values(this.procedural)) p.dispose();
    this.feed.dispose();
    this.quad.dispose();
  }
}
/** Backgrounds drawn by one procedural full-screen shader. */
type ProceduralBg = 'moonlit' | 'graveyard' | 'hellfire' | 'cursedTv' | 'bloodRed';

function assertNever(x: never): never {
  throw new Error(`comic-background: unknown background ${String(x)}`);
}
