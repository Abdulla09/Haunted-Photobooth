import type { GlContext } from '../gl/GlContext.ts';
import { withIncludes } from '../gl/glslInclude.ts';
import { GlState } from '../gl/GlState.ts';
import { Program } from '../gl/Program.ts';
import { Quad } from '../gl/Quad.ts';
import { PALETTE_VEC3 } from '../app/palette.ts';
import vert from '../shaders/fullscreen.vert.glsl?raw';
import compositeFrag from '../shaders/portal_composite.frag.glsl?raw';
import pointInQuadSrc from '../shaders/point_in_quad.glsl?raw';
import { filmFrame, type FilmFrame } from './filmMath.ts';
import { portalGlCorners } from './portalBorder.ts';
import type { FrameState, RenderPass } from './Pass.ts';

/**
 * Portal composite (Requirements 10, 11): writes the final image to the default
 * framebuffer while the portal is active. Outside the scaled Portal_Quad it shows
 * the plain mirrored feed (same expression as feed.frag.glsl), inside it shows
 * targets.grade at the same pixel, and draws the border on top. The plate offset
 * comes from filmFrame(frame.twos), as in ComicGradePass, so it changes once per
 * twos frame.
 */
export class PortalCompositePass implements RenderPass {
  readonly name = 'portal-composite';
  private ctx!: GlContext;
  private program!: Program;
  private quad!: Quad;
  private film: FilmFrame | null = null;
  private filmTwos = NaN;

  init(ctx: GlContext): void {
    this.ctx = ctx;
    this.program = new Program(ctx.gl, vert, withIncludes(compositeFrag, pointInQuadSrc), 'portal_composite');
    this.quad = new Quad(ctx.gl);
  }

  enabled(frame: FrameState): boolean {
    return frame.portal.state !== 'closed';
  }

  render(frame: FrameState): void {
    const gl = this.ctx.gl;
    const corners = portalGlCorners(frame.portal, frame.size);
    if (!this.film || frame.twos !== this.filmTwos) {
      this.film = filmFrame(frame.twos);
      this.filmTwos = frame.twos;
    }
    GlState.begin(gl, null, 'off', frame.size);
    const p = this.program;
    p.use();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, frame.textures.video);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, frame.targets.grade.tex);
    p.setInt('uVideo', 0);
    p.setInt('uGrade', 1);
    if (corners) {
      p.setFloat('uQ0', [corners[0].x, corners[0].y]);
      p.setFloat('uQ1', [corners[1].x, corners[1].y]);
      p.setFloat('uQ2', [corners[2].x, corners[2].y]);
      p.setFloat('uQ3', [corners[3].x, corners[3].y]);
      p.setFloat('uScale', frame.portal.scale);
    } else {
      p.setFloat('uScale', 0);
    }
    // filmFrame offset is already in px with GL orientation (as comic_grade uses it before uTexel).
    p.setFloat('uOffset', this.film.offset);
    p.setFloat('uRed', PALETTE_VEC3.printRed);
    p.setFloat('uCyan', PALETTE_VEC3.cyan);
    p.setFloat('uWhite', PALETTE_VEC3.white);
    this.quad.draw();
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  resize(_w: number, _h: number): void {}

  dispose(): void {
    if (!this.ctx) return;
    this.program.dispose();
    this.quad.dispose();
  }
}
