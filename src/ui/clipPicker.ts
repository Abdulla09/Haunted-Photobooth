import { CLIP_LENGTHS, clipArcFraction, parseClipLength, type ClipSeconds } from '../recorder/clipLength';
import type { PickerOption } from './ScenePicker';

/** Picker ids are the lengths as strings ('5' | '10' | '15'). */
export type ClipId = `${ClipSeconds}`;

export const CLIP_PICKER_LABEL = 'Clip length';

export function clipId(s: ClipSeconds): ClipId {
  return String(s) as ClipId;
}

/** A picker id back to seconds; anything unknown gives the default length. */
export function clipFromId(id: string): ClipSeconds {
  return parseClipLength(id);
}

export function clipLabel(s: ClipSeconds): string {
  return `${s} seconds`;
}

/** Dial circumference (r = 16) in user units, for the arc dash. */
const DIAL_C = 2 * Math.PI * 16;

/**
 * Stopwatch icon (48 x 48): crown, dial track, an arc filling 1/3, 2/3 or all
 * of the dial for 5 / 10 / 15 s, and the length as a small numeral (the arc
 * alone does not say how many seconds a third is).
 */
export function clipIcon(s: ClipSeconds): string {
  const dash = (clipArcFraction(s) * DIAL_C).toFixed(2);
  return (
    '<svg class="pk-icon clip-icon" viewBox="0 0 48 48" aria-hidden="true" focusable="false">' +
    '<path class="clip-crown" d="M20 4.5h8M24 4.5v4.5M36.5 10.5l2.6 2.6"/>' +
    '<circle class="clip-track" cx="24" cy="27" r="16"/>' +
    `<circle class="clip-arc" cx="24" cy="27" r="16" stroke-dasharray="${dash} ${DIAL_C.toFixed(2)}" transform="rotate(-90 24 27)"/>` +
    `<text class="clip-num" x="24" y="27" text-anchor="middle" dominant-baseline="central">${s}</text>` +
    '</svg>'
  );
}

export const CLIP_OPTIONS: readonly PickerOption<ClipId>[] = CLIP_LENGTHS.map((s) => ({
  id: clipId(s),
  label: clipLabel(s),
  icon: clipIcon(s),
}));
