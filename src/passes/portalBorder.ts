/**
 * Portal border constants and the TypeScript reference of the border profile used by
 * portal_composite.frag.glsl (Requirement 11), plus the composite corner uniforms (10.3).
 * No GL or shader imports, so everything here runs in Vitest under Node.
 */
import { scaleQuad, toGl } from '../portal/geometry.ts';
import type { Quad, Vec2 } from '../portal/geometry.ts';
import type { PortalView } from '../portal/PortalController.ts';

/** Core half width: total core width 3 px (11.2). */
export const BORDER_CORE_HALF_PX = 1.5;
/** Glow reach beyond the core boundary (11.4: ≤ 8 px, chosen so plate copies stay inside the 8 px band). */
export const BORDER_GLOW_PX = 6;

/** Distance from p to segment ab (degenerate segment = distance to a). Mirrors `segDist` in point_in_quad.glsl. */
export function segmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const len2 = abx * abx + aby * aby;
  const raw = ((p.x - a.x) * abx + (p.y - a.y) * aby) / Math.max(len2, 1e-12);
  const t = Math.min(Math.max(raw, 0), 1);
  return Math.hypot(p.x - a.x - t * abx, p.y - a.y - t * aby);
}

/** Minimum segment distance to the four edges of q. */
export function quadEdgeDistance(p: Vec2, q: Quad): number {
  return Math.min(
    segmentDistance(p, q[0], q[1]),
    segmentDistance(p, q[1], q[2]),
    segmentDistance(p, q[2], q[3]),
    segmentDistance(p, q[3], q[0]),
  );
}

/** Main border opacity at edge distance d: 1 for d ≤ core half, then (1 − t)² for t = (d − core half) / glow, 0 beyond. */
export function borderAlpha(d: number): number {
  if (d <= BORDER_CORE_HALF_PX) return 1;
  const t = (d - BORDER_CORE_HALF_PX) / BORDER_GLOW_PX;
  if (!(t < 1)) return 0;
  const u = 1 - t;
  return u * u;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
}

/** Plate copy opacity (core only, 1 px antialiased edge): 1 − smoothstep(coreHalf, coreHalf + 1, d). */
export function plateAlpha(d: number): number {
  return 1 - smoothstep(BORDER_CORE_HALF_PX, BORDER_CORE_HALF_PX + 1, d);
}

/** Corner uniforms for the composite: toGl(scaleQuad(view.quad, view.scale), size), or null when quad is null or scale is 0 (10.3). */
export function portalGlCorners(view: PortalView, size: { w: number; h: number }): Quad | null {
  if (view.quad === null || view.scale === 0) return null;
  const s = scaleQuad(view.quad, view.scale);
  return [toGl(s[0], size), toGl(s[1], size), toGl(s[2], size), toGl(s[3], size)];
}
