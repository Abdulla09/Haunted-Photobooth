import { CONFIG } from '../app/config';

/** Selectable clip lengths in seconds (the 3-2-1 countdown comes before these). */
export const CLIP_LENGTHS = [5, 10, 15] as const;
export type ClipSeconds = (typeof CLIP_LENGTHS)[number];
export const DEFAULT_CLIP_SECONDS: ClipSeconds = 10;

export function isClipSeconds(v: unknown): v is ClipSeconds {
  return typeof v === 'number' && (CLIP_LENGTHS as readonly number[]).includes(v);
}

/** A stored value ('5', '10', '15'); anything else gives the default. */
export function parseClipLength(v: string | null | undefined): ClipSeconds {
  if (typeof v !== 'string' || !/^\d{1,3}$/.test(v.trim())) return DEFAULT_CLIP_SECONDS;
  const n = Number(v.trim());
  return isClipSeconds(n) ? n : DEFAULT_CLIP_SECONDS;
}

/** 5 -> 10 -> 15 -> 5; an unknown value restarts at the first length. */
export function nextClipLength(s: number): ClipSeconds {
  const i = (CLIP_LENGTHS as readonly number[]).indexOf(s);
  return CLIP_LENGTHS[(i + 1) % CLIP_LENGTHS.length];
}

/** Recording time in ms for a clip length, clamped to 1 s .. CONFIG.RECORD_DURATION_MS. */
export function clipDurationMs(s: number): number {
  const ms = Number.isFinite(s) ? s * 1000 : DEFAULT_CLIP_SECONDS * 1000;
  return Math.min(CONFIG.RECORD_DURATION_MS, Math.max(1000, Math.round(ms)));
}

/** Arc fill of the clip-length icon: 1/3, 2/3, full. */
export function clipArcFraction(s: ClipSeconds): number {
  return s / CLIP_LENGTHS[CLIP_LENGTHS.length - 1];
}
