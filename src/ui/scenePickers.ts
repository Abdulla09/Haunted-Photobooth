import { BACKGROUND_IDS, MASK_IDS, type BackgroundId, type MaskId } from '../app/sceneOptions';
import { BACKGROUND_BUTTON_ICON, BACKGROUND_ICONS, MASK_BUTTON_ICON, MASK_ICONS } from './pickerIcons';
import type { PickerOption } from './ScenePicker';

export const BACKGROUND_PICKER_LABEL = 'Background';
export const MASK_PICKER_LABEL = 'Mask';

export const BACKGROUND_LABELS: Record<BackgroundId, string> = {
  sunburst: 'Sunburst',
  moonlit: 'Moonlit night',
  graveyard: 'Graveyard fog',
  hellfire: 'Hellfire',
  cursedTv: 'Cursed TV',
  bloodRed: 'Blood red',
  plainRoom: 'Plain room',
};

export const MASK_LABELS: Record<MaskId, string> = {
  skull: 'Skull',
  pumpkin: 'Pumpkin head',
  plague: 'Plague doctor',
  mummy: 'Mummy',
  stalker: 'Stalker',
};

export const BACKGROUND_OPTIONS: readonly PickerOption<BackgroundId>[] = BACKGROUND_IDS.map((id) => ({
  id,
  label: BACKGROUND_LABELS[id],
  icon: BACKGROUND_ICONS[id],
}));

export const MASK_OPTIONS: readonly PickerOption<MaskId>[] = MASK_IDS.map((id) => ({
  id,
  label: MASK_LABELS[id],
  icon: MASK_ICONS[id],
}));

export { BACKGROUND_BUTTON_ICON, MASK_BUTTON_ICON };
