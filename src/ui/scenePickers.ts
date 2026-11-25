import { BACKGROUND_IDS, MASK_IDS, type BackgroundId, type MaskId } from '../app/sceneOptions';
import { BACKGROUND_BUTTON_ICON, BACKGROUND_ICONS, MASK_BUTTON_ICON, MASK_ICONS } from './pickerIcons';
import type { PickerOption } from './ScenePicker';

export const BACKGROUND_PICKER_LABEL = 'Background';
export const MASK_PICKER_LABEL = 'Mask';

export const BACKGROUND_LABELS: Record<BackgroundId, string> = {
  sunburst: 'Sunburst',
  moonlit: 'Dead forest',
  graveyard: 'Fog cemetery',
  hellfire: 'Hellfire',
  cursedTv: 'Analog horror',
  plainRoom: 'Plain room',
};

export const MASK_LABELS: Record<MaskId, string> = {
  skull: 'Skull',
  pumpkin: 'Pumpkin head',
  plague: 'Plague doctor',
  mummy: 'Mummy',
};

/**
 * Pre-rendered thumbnails (scripts/build-thumbnails.mjs -> public/thumbs/),
 * relative to the deploy base. Plain room has none: it shows a live camera frame.
 */
export function thumbUrl(kind: 'bg' | 'mask', id: string, base: string = import.meta.env.BASE_URL): string {
  return `${base.endsWith('/') ? base : base + '/'}thumbs/${kind}-${id}.png`;
}

export const BACKGROUND_OPTIONS: readonly PickerOption<BackgroundId>[] = BACKGROUND_IDS.map((id) => ({
  id,
  label: BACKGROUND_LABELS[id],
  icon: BACKGROUND_ICONS[id],
  ...(id === 'plainRoom' ? { live: true } : { thumb: thumbUrl('bg', id) }),
}));

export const MASK_OPTIONS: readonly PickerOption<MaskId>[] = MASK_IDS.map((id) => ({
  id,
  label: MASK_LABELS[id],
  icon: MASK_ICONS[id],
  thumb: thumbUrl('mask', id),
}));

export { BACKGROUND_BUTTON_ICON, MASK_BUTTON_ICON };
