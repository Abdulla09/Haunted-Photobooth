/** What a key press inside an open picker popout does. */
export type PickerKeyAction = { kind: 'focus'; index: number } | { kind: 'close' } | null;

/**
 * Roving focus inside the popout strip: arrows move (wrapping, both axes so
 * the strip can be laid out either way), Home / End jump, Escape and Tab
 * close. Enter / Space are left to the option buttons (native click).
 */
export function pickerKey(key: string, focusIndex: number, count: number): PickerKeyAction {
  if (count <= 0) return key === 'Escape' || key === 'Tab' ? { kind: 'close' } : null;
  const at = (i: number): PickerKeyAction => ({ kind: 'focus', index: ((i % count) + count) % count });
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return at(focusIndex + 1);
    case 'ArrowLeft':
    case 'ArrowUp':
      return at(focusIndex < 0 ? count - 1 : focusIndex - 1);
    case 'Home':
      return at(0);
    case 'End':
      return at(count - 1);
    case 'Escape':
    case 'Tab':
      return { kind: 'close' };
    default:
      return null;
  }
}
