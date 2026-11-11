import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { centroid, scaleQuad, toGl, type Quad, type Vec2 } from '../portal/geometry.ts';
import type { PortalState, PortalView } from '../portal/PortalController.ts';
import { portalGlCorners } from './portalBorder.ts';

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
