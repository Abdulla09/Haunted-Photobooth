import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { centroid, scaleQuad, toGl, type Quad, type Vec2 } from '../portal/geometry.ts';
import type { PortalState, PortalView } from '../portal/PortalController.ts';
import {
  BORDER_CORE_HALF_PX,
  BORDER_GLOW_PX,
  borderAlpha,
  plateAlpha,
  portalGlCorners,
  quadEdgeDistance,
} from './portalBorder.ts';

// ---------------------------------------------------------------------------
// Shared arbitraries
// ---------------------------------------------------------------------------

const RUNS = { numRuns: 200 };

/** A Screen_Space coordinate, allowing corners a little outside the frame. */
const coord = fc.double({ min: -0.5, max: 1.5, noNaN: true });
/** A Screen_Space point. */
const point: fc.Arbitrary<Vec2> = fc.record({ x: coord, y: coord });
/** Four Screen_Space corners. */
const quad: fc.Arbitrary<Quad> = fc.tuple(point, point, point, point);
/** A canvas size in device pixels. */
const canvasSize = fc.record({ w: fc.integer({ min: 1, max: 4096 }), h: fc.integer({ min: 1, max: 4096 }) });
/** Any Portal_Controller state. */
const portalState: fc.Arbitrary<PortalState> = fc.constantFrom('closed', 'opening', 'open', 'closing');
/** Portal_Scale in (0, 1]. */
const positiveScale = fc.double({ min: 0, max: 1, noNaN: true }).filter((s) => s > 0);
/** A PortalView with a non-null quad and a scale in (0, 1]. */
const visibleView: fc.Arbitrary<PortalView> = fc.record({ state: portalState, scale: positiveScale, quad });

// ---------------------------------------------------------------------------
// Feature: portal-gesture, Property 26: Composite corners are the scaled quad in GL_Space
// Validates: Requirements 10.3, 9.1
// ---------------------------------------------------------------------------

describe('Property 26: Composite corners are the scaled quad in GL_Space', () => {
  it('portalGlCorners equals toGl(scaleQuad(quad, scale)) corner by corner', () => {
    fc.assert(
      fc.property(visibleView, canvasSize, (view, size) => {
        const corners = portalGlCorners(view, size);
        expect(corners).not.toBeNull();
        const scaled = scaleQuad(view.quad as Quad, view.scale);
        for (let i = 0; i < 4; i++) {
          expect(corners![i]).toEqual(toGl(scaled[i], size));
        }
      }),
      RUNS,
    );
  });

  it('the scaled quad keeps the centroid of the unscaled quad within 1e-12', () => {
    fc.assert(
      fc.property(visibleView, (view) => {
        const q = view.quad as Quad;
        const c0 = centroid(q);
        const c1 = centroid(scaleQuad(q, view.scale));
        expect(Math.abs(c1.x - c0.x)).toBeLessThanOrEqual(1e-12);
        expect(Math.abs(c1.y - c0.y)).toBeLessThanOrEqual(1e-12);
      }),
      RUNS,
    );
  });

  it('returns null when the quad is null or the scale is 0', () => {
    fc.assert(
      fc.property(portalState, quad, canvasSize, (state, q, size) => {
        expect(portalGlCorners({ state, scale: 0, quad: q }, size)).toBeNull();
        expect(portalGlCorners({ state, scale: 1, quad: null }, size)).toBeNull();
      }),
      RUNS,
    );
  });
});

// ---------------------------------------------------------------------------
// Feature: portal-gesture, Property 27: Border profile is fixed in pixels and bounded
// Validates: Requirements 11.2, 11.3, 11.4
// ---------------------------------------------------------------------------

describe('Property 27: Border profile is fixed in pixels and bounded', () => {
  /** Outer reach allowed by 11.4: half the core width + 8 px. */
  const REACH_PX = BORDER_CORE_HALF_PX + 8;
  /** Largest misregistration offset length used by the plate copies (11.5). */
  const MAX_OFFSET_PX = 1.6;

  /** An edge distance in Output_Canvas pixels. */
  const edgeDist = fc.double({ min: 0, max: 64, noNaN: true });
  /** A pixel-space point, for quads measured in Output_Canvas pixels. */
  const pxPoint: fc.Arbitrary<Vec2> = fc.record({
    x: fc.double({ min: -400, max: 1400, noNaN: true }),
    y: fc.double({ min: -400, max: 1400, noNaN: true }),
  });
  /** Four pixel-space corners. */
  const pxQuad: fc.Arbitrary<Quad> = fc.tuple(pxPoint, pxPoint, pxPoint, pxPoint);
  /** A misregistration offset with length ≤ 1.6 px. */
  const offset: fc.Arbitrary<Vec2> = fc
    .record({ a: fc.double({ min: 0, max: 2 * Math.PI, noNaN: true }), r: fc.double({ min: 0, max: MAX_OFFSET_PX, noNaN: true }) })
    .map(({ a, r }) => ({ x: r * Math.cos(a), y: r * Math.sin(a) }));

  it('core total width is within [2, 4] px and the glow ends within 8 px of the core boundary', () => {
    expect(2 * BORDER_CORE_HALF_PX).toBeGreaterThanOrEqual(2);
    expect(2 * BORDER_CORE_HALF_PX).toBeLessThanOrEqual(4);
    expect(BORDER_GLOW_PX).toBeGreaterThan(0);
    expect(BORDER_GLOW_PX).toBeLessThanOrEqual(8);
    // Reach check from the design: plate copy edge and glow both stay inside core half + 8.
    expect(BORDER_CORE_HALF_PX + 1 + MAX_OFFSET_PX).toBeLessThanOrEqual(REACH_PX);
    expect(BORDER_CORE_HALF_PX + BORDER_GLOW_PX).toBeLessThanOrEqual(REACH_PX);
  });

  it('borderAlpha is 1 within the core half, in [0, 1], non-increasing, and 0 beyond core half + glow', () => {
    fc.assert(
      fc.property(edgeDist, edgeDist, (a, b) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        const alo = borderAlpha(lo);
        const ahi = borderAlpha(hi);
        expect(alo).toBeGreaterThanOrEqual(0);
        expect(alo).toBeLessThanOrEqual(1);
        expect(ahi).toBeLessThanOrEqual(alo);
        if (lo <= BORDER_CORE_HALF_PX) expect(alo).toBe(1);
        if (hi >= BORDER_CORE_HALF_PX + BORDER_GLOW_PX) expect(ahi).toBe(0);
        if (hi > REACH_PX) expect(ahi).toBe(0);
      }),
      RUNS,
    );
  });

  it('plateAlpha is 1 within the core half, in [0, 1], non-increasing, and 0 beyond core half + 1', () => {
    fc.assert(
      fc.property(edgeDist, edgeDist, (a, b) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        const plo = plateAlpha(lo);
        const phi = plateAlpha(hi);
        expect(plo).toBeGreaterThanOrEqual(0);
        expect(plo).toBeLessThanOrEqual(1);
        expect(phi).toBeLessThanOrEqual(plo);
        if (lo <= BORDER_CORE_HALF_PX) expect(plo).toBe(1);
        if (hi >= BORDER_CORE_HALF_PX + 1) expect(phi).toBe(0);
      }),
      RUNS,
    );
  });

  it('no border, glow or offset plate copy reaches a pixel farther than core half + 8 px from all edges', () => {
    fc.assert(
      fc.property(pxQuad, pxPoint, offset, (q, p, o) => {
        const d = quadEdgeDistance(p, q);
        fc.pre(d > REACH_PX);
        expect(borderAlpha(d)).toBe(0);
        // The plate copies sample the core profile at p − o and p + o.
        expect(plateAlpha(quadEdgeDistance({ x: p.x - o.x, y: p.y - o.y }, q))).toBe(0);
        expect(plateAlpha(quadEdgeDistance({ x: p.x + o.x, y: p.y + o.y }, q))).toBe(0);
      }),
      RUNS,
    );
  });

  it('the profile depends only on pixel distance, not on quad size, Portal_Scale or resolution', () => {
    fc.assert(
      fc.property(
        canvasSize,
        fc.double({ min: 0.05, max: 0.9, noNaN: true }),
        positiveScale,
        fc.double({ min: 0, max: 20, noNaN: true }),
        fc.integer({ min: 0, max: 3 }),
        (size, half, scale, d, edge) => {
          // A centred square Portal_Quad in Screen_Space, scaled, then mapped to Output_Canvas pixels.
          const h = half * scale;
          const sq: Quad = [
            { x: 0.5 - h, y: 0.5 - h },
            { x: 0.5 + h, y: 0.5 - h },
            { x: 0.5 + h, y: 0.5 + h },
            { x: 0.5 - h, y: 0.5 + h },
          ];
          const px: Quad = sq.map((c) => ({ x: c.x * size.w, y: c.y * size.h })) as unknown as Quad;
          // A pixel d px outside the midpoint of one edge, measured perpendicular to it.
          const mid = [
            { x: (px[0].x + px[1].x) / 2, y: px[0].y - d },
            { x: px[1].x + d, y: (px[1].y + px[2].y) / 2 },
            { x: (px[2].x + px[3].x) / 2, y: px[2].y + d },
            { x: px[3].x - d, y: (px[3].y + px[0].y) / 2 },
          ][edge];
          const measured = quadEdgeDistance(mid, px);
          expect(Math.abs(measured - d)).toBeLessThanOrEqual(1e-6);
          expect(Math.abs(borderAlpha(measured) - borderAlpha(d))).toBeLessThanOrEqual(1e-5);
          expect(Math.abs(plateAlpha(measured) - plateAlpha(d))).toBeLessThanOrEqual(1e-5);
        },
      ),
      RUNS,
    );
  });
});
