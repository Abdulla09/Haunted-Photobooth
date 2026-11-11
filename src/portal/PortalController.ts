/** Portal lifecycle state machine (Requirements 4, 5.1, 5.2, 8.5 to 8.9, 9). Time comes only from the injected nowMs. */
import type { Landmark } from '../inference/HandTracker.ts';
import { alignCycle, extractCorners, mirror, orderCorners, validateQuad } from './geometry.ts';
import type { Quad } from './geometry.ts';
import { CornerSmoother } from './oneEuro.ts';
import { resolvePortalConfig } from './portalConfig.ts';
import type { PortalParams } from './portalConfig.ts';

export type PortalState = 'closed' | 'opening' | 'open' | 'closing';

export interface PortalView {
  readonly state: PortalState;
  /** Portal_Scale in [0, 1]. */
  readonly scale: number;
  /** Last accepted Portal_Quad in Screen_Space (unscaled), null until the first open. */
  readonly quad: Quad | null;
}

export interface PortalInput {
  readonly gestureActive: boolean;
  readonly hands: readonly (readonly Landmark[])[];
  readonly nowMs: number;
}

/** The start view: closed, scale 0, no quad (4.6). */
export const CLOSED_VIEW: PortalView = Object.freeze({ state: 'closed', scale: 0, quad: null });

/** 1 − (1 − t)², with easeOut(0) = 0 and easeOut(1) = 1 exactly. */
function easeOut(t: number): number {
  const u = 1 - t;
  return 1 - u * u;
}

export class PortalController {
  private readonly params: PortalParams;
  private readonly smoother: CornerSmoother;
  private state: PortalState = 'closed';
  private scale = 0;
  private quad: Quad | null = null;
  private animStartMs = 0;
  private closeFromScale = 0;
  private failStartMs: number | null = null;
  private lastCloseMs: number | null = null;
  private lastNowMs = -Infinity;
  private currentView: PortalView = CLOSED_VIEW;

  constructor(params: PortalParams = resolvePortalConfig()) {
    this.params = params;
    this.smoother = new CornerSmoother(params.smooth);
  }

  update(input: PortalInput): PortalView {
    const { gestureActive, hands, nowMs } = input;
    // 9.9: non-finite or backwards time counts as 0 ms elapsed; nothing changes.
    if (!Number.isFinite(nowMs) || nowMs < this.lastNowMs) return this.currentView;
    this.lastNowMs = nowMs;

    const p = this.params;
    let candidate: Quad | null = null;
    if (gestureActive) {
      const raw = extractCorners(hands);
      if (raw !== null) {
        const ordered = orderCorners(raw.map(mirror));
        // 7.6: while closed the open decision uses raw (unsmoothed) corners.
        if (this.state === 'closed') this.smoother.reset();
        const aligned = alignCycle(this.smoother.last, ordered);
        const smoothed = this.smoother.update(aligned, nowMs);
        const check = validateQuad(smoothed, p.minArea, p.minAspect);
        if (check.ok) candidate = check.quad;
      }
    }
    const good = candidate !== null;

    switch (this.state) {
      case 'closed': {
        const cooldownOk = this.lastCloseMs === null || nowMs - this.lastCloseMs >= p.closeCooldownMs;
        if (good && cooldownOk) {
          this.state = 'opening';
          this.scale = 0;
          this.animStartMs = nowMs;
          this.quad = candidate;
          this.failStartMs = null;
        } else {
          // 4.2: rejected corners are never stored.
          this.scale = 0;
        }
        break;
      }
      case 'opening':
      case 'open': {
        if (good) {
          this.quad = candidate;
          this.failStartMs = null;
        } else {
          if (this.failStartMs === null) this.failStartMs = nowMs;
          if (nowMs - this.failStartMs > p.graceMs) {
            this.state = 'closing';
            this.animStartMs = nowMs;
            this.closeFromScale = this.scale;
          }
        }
        if (this.state === 'opening') {
          const t = Math.min(1, (nowMs - this.animStartMs) / p.animMs);
          this.scale = easeOut(t);
          if (t >= 1) {
            this.scale = 1;
            this.state = 'open';
          }
        }
        break;
      }
      case 'closing': {
        // 9.7: inputs are ignored until the close completes.
        const t = Math.min(1, (nowMs - this.animStartMs) / p.animMs);
        this.scale = this.closeFromScale * (1 - easeOut(t));
        if (t >= 1) {
          this.scale = 0;
          this.state = 'closed';
          this.lastCloseMs = nowMs;
          this.smoother.reset();
          this.failStartMs = null;
        }
        break;
      }
    }

    this.currentView = this.state === 'closed' && this.quad === null
      ? CLOSED_VIEW
      : Object.freeze({ state: this.state, scale: this.scale, quad: this.quad });
    return this.currentView;
  }

  get view(): PortalView {
    return this.currentView;
  }

  /** nowMs of the last close, or null (4.3, 4.6). */
  get closeTimeMs(): number | null {
    return this.lastCloseMs;
  }
}
