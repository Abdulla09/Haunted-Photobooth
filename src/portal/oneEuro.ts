/** One Euro filtering of the four portal corners (Requirement 7). Time comes only from the injected nowMs. */
import type { Quad, Vec2 } from './geometry.ts';
import type { OneEuroParams } from './portalConfig.ts';

/** Smoothing factor a(dt, fc) = 1 / (1 + 1 / (2π·fc·dt)), in [0, 1] for finite non-negative inputs. */
function smoothingFactor(dtSec: number, cutoffHz: number): number {
  return 1 / (1 + 1 / (2 * Math.PI * cutoffHz * dtSec));
}

export class OneEuroFilter {
  private readonly params: OneEuroParams;
  private prevX = 0;
  private prevDx = 0;
  private hasState = false;

  constructor(params: OneEuroParams) {
    this.params = params;
  }

  /** First call returns x. Later: dx̂ low-passed at dCutoff, cutoff = minCutoff + beta·|dx̂|, x̂ = prev + a·(x − prev), clamped to [min(prev, x), max(prev, x)]. */
  filter(x: number, dtSec: number): number {
    if (!this.hasState) {
      this.prevX = x;
      this.prevDx = 0;
      this.hasState = true;
      return x;
    }
    // Guard against a time step that cannot advance the filter.
    if (!(dtSec > 0)) return this.prevX;

    const prev = this.prevX;
    const { minCutoffHz, beta, dCutoffHz } = this.params;

    const dx = (x - prev) / dtSec;
    let dxHat = this.prevDx + smoothingFactor(dtSec, dCutoffHz) * (dx - this.prevDx);
    if (!Number.isFinite(dxHat)) dxHat = this.prevDx;

    const cutoff = minCutoffHz + beta * Math.abs(dxHat);
    let a = smoothingFactor(dtSec, cutoff);
    if (!(a >= 0)) a = 0;
    if (a > 1) a = 1;

    let xHat = prev + a * (x - prev);
    const lo = Math.min(prev, x);
    const hi = Math.max(prev, x);
    if (!(xHat >= lo)) xHat = lo;
    if (xHat > hi) xHat = hi;

    this.prevX = xHat;
    this.prevDx = dxHat;
    return xHat;
  }

  reset(): void {
    this.prevX = 0;
    this.prevDx = 0;
    this.hasState = false;
  }

  get initialised(): boolean {
    return this.hasState;
  }
}

function isFiniteQuad(q: Quad): boolean {
  for (const p of q) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return false;
  }
  return true;
}

export class CornerSmoother {
  /** 8 filters: corner i uses filters[2i] for x and filters[2i + 1] for y. */
  private readonly filters: readonly OneEuroFilter[];
  private lastQuad: Quad | null = null;
  private lastNowMs = -Infinity;

  constructor(params: OneEuroParams) {
    const filters: OneEuroFilter[] = [];
    for (let i = 0; i < 8; i++) filters.push(new OneEuroFilter(params));
    this.filters = filters;
  }

  /** Requirement 7. 8 filters (4 corners × x, y). */
  update(corners: Quad, nowMs: number): Quad {
    // 7.8: non-finite corners pass through unfiltered so the validator rejects them; state untouched.
    if (!isFiniteQuad(corners)) return corners;

    if (this.lastQuad === null) {
      // A first update without a usable time cannot start the clock; return the input (7.2), keep no state.
      if (!Number.isFinite(nowMs)) return corners;
      for (let i = 0; i < 4; i++) {
        this.filters[2 * i].filter(corners[i].x, 0);
        this.filters[2 * i + 1].filter(corners[i].y, 0);
      }
      this.lastQuad = corners;
      this.lastNowMs = nowMs;
      return corners;
    }

    // 7.7: non-increasing or non-finite time returns the previous output, state unchanged.
    if (!Number.isFinite(nowMs) || nowMs <= this.lastNowMs) return this.lastQuad;

    const dtSec = (nowMs - this.lastNowMs) / 1000;
    const out: Vec2[] = [];
    for (let i = 0; i < 4; i++) {
      out.push({
        x: this.filters[2 * i].filter(corners[i].x, dtSec),
        y: this.filters[2 * i + 1].filter(corners[i].y, dtSec),
      });
    }
    const quad: Quad = [out[0], out[1], out[2], out[3]];
    this.lastQuad = quad;
    this.lastNowMs = nowMs;
    return quad;
  }

  reset(): void {
    for (const f of this.filters) f.reset();
    this.lastQuad = null;
    this.lastNowMs = -Infinity;
  }

  /** Last returned output from an accepted update, or null after reset. */
  get last(): Quad | null {
    return this.lastQuad;
  }
}
