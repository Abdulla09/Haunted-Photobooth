/**
 * The user-selectable comic scene options (background and mask pickers,
 * B / M keys). Order = picker order = keyboard cycle order.
 */
export const BACKGROUND_IDS = ['sunburst', 'moonlit', 'graveyard', 'hellfire', 'cursedTv', 'bloodRed', 'plainRoom'] as const;
export type BackgroundId = (typeof BACKGROUND_IDS)[number];

export const MASK_IDS = ['skull', 'pumpkin', 'plague', 'mummy', 'stalker'] as const;
export type MaskId = (typeof MASK_IDS)[number];

export const DEFAULT_BACKGROUND: BackgroundId = 'plainRoom';
export const DEFAULT_MASK: MaskId = 'skull';

export function isBackgroundId(v: unknown): v is BackgroundId {
  return typeof v === 'string' && (BACKGROUND_IDS as readonly string[]).includes(v);
}

export function isMaskId(v: unknown): v is MaskId {
  return typeof v === 'string' && (MASK_IDS as readonly string[]).includes(v);
}

/** The entry after `current` in `ids`, wrapping (`step` = -1 for the previous one). */
export function cycleId<T extends string>(ids: readonly T[], current: T, step = 1): T {
  const i = ids.indexOf(current);
  const n = ids.length;
  if (i < 0) return ids[0];
  return ids[(((i + step) % n) + n) % n];
}
