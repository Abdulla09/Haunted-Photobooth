/** Portal configuration: reads the portal CONFIG keys, clamps ranges, replaces non-finite values with defaults. */
import { CONFIG } from '../app/config.ts';

export interface OneEuroParams {
  readonly minCutoffHz: number;
  readonly beta: number;
  readonly dCutoffHz: number;
}

export interface PortalParams {
  readonly frameHoldMs: number;      // [100, 1000], default 160
  readonly frameDropMs: number;      // [0, 500],    default 110
  readonly closeCooldownMs: number;  // [0, 2000],  default 300
  readonly minArea: number;          // [0.001, 0.25], default 0.02
  readonly minAspect: number;        // [0.05, 1.0], default 0.25
  readonly graceMs: number;          // [0, 1000],  default 250
  readonly animMs: number;           // [1, 1000],  default 150
  readonly smooth: OneEuroParams;
}

type PortalConfigKey =
  | 'FRAME_HOLD_MS'
  | 'FRAME_DROP_MS'
  | 'PORTAL_CLOSE_COOLDOWN_MS'
  | 'PORTAL_MIN_AREA'
  | 'PORTAL_MIN_ASPECT'
  | 'PORTAL_GRACE_MS'
  | 'PORTAL_ANIM_MS'
  | 'PORTAL_SMOOTH_MIN_CUTOFF_HZ'
  | 'PORTAL_SMOOTH_BETA'
  | 'PORTAL_SMOOTH_D_CUTOFF_HZ';

/** The CONFIG keys read here, typed as plain numbers so tests can pass any value. */
export type PortalConfigSource = { readonly [K in PortalConfigKey]: number };

/** Range and default per key. Defaults match the values in CONFIG. */
const RANGES: { readonly [K in PortalConfigKey]: readonly [min: number, max: number, fallback: number] } = {
  FRAME_HOLD_MS: [100, 1000, 160],
  FRAME_DROP_MS: [0, 500, 110],
  PORTAL_CLOSE_COOLDOWN_MS: [0, 2000, 300],
  PORTAL_MIN_AREA: [0.001, 0.25, 0.02],
  PORTAL_MIN_ASPECT: [0.05, 1.0, 0.25],
  PORTAL_GRACE_MS: [0, 1000, 250],
  PORTAL_ANIM_MS: [1, 1000, 150],
  PORTAL_SMOOTH_MIN_CUTOFF_HZ: [0.01, 30, 1.2],
  PORTAL_SMOOTH_BETA: [0, 1000, 20],
  PORTAL_SMOOTH_D_CUTOFF_HZ: [0.01, 30, 1.0],
};

/** Clamp to [min, max]; non-finite values use the default (4.4). */
export function resolveNumber(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function read(src: PortalConfigSource, key: PortalConfigKey): number {
  const [min, max, fallback] = RANGES[key];
  return resolveNumber(src[key], min, max, fallback);
}

export function resolvePortalConfig(src: PortalConfigSource = CONFIG): PortalParams {
  return {
    frameHoldMs: read(src, 'FRAME_HOLD_MS'),
    frameDropMs: read(src, 'FRAME_DROP_MS'),
    closeCooldownMs: read(src, 'PORTAL_CLOSE_COOLDOWN_MS'),
    minArea: read(src, 'PORTAL_MIN_AREA'),
    minAspect: read(src, 'PORTAL_MIN_ASPECT'),
    graceMs: read(src, 'PORTAL_GRACE_MS'),
    animMs: read(src, 'PORTAL_ANIM_MS'),
    smooth: {
      minCutoffHz: read(src, 'PORTAL_SMOOTH_MIN_CUTOFF_HZ'),
      beta: read(src, 'PORTAL_SMOOTH_BETA'),
      dCutoffHz: read(src, 'PORTAL_SMOOTH_D_CUTOFF_HZ'),
    },
  };
}
