import { CONFIG } from '../app/config';

const pad = (n: number): string => String(n).padStart(2, '0');

/** File extension for a recorder mime type ('mp4' for video/mp4..., else 'webm'). */
export function extensionFor(mimeType: string): 'mp4' | 'webm' {
  return /^video\/mp4\b/i.test(mimeType.trim()) ? 'mp4' : 'webm';
}

/** haunted-photobooth-YYYYMMDD-HHmmss.<ext> in local time (default webm). */
export function recordingFileName(date: Date, ext: 'mp4' | 'webm' = 'webm'): string {
  const y = String(date.getFullYear()).padStart(4, '0');
  return (
    `haunted-photobooth-${y}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}.${ext}`
  );
}

/** Whole seconds remaining of a `totalMs` clip, ceil'd and clamped to [0, total seconds]. */
export function remainingSeconds(elapsedMs: number, totalMs: number = CONFIG.RECORD_DURATION_MS): number {
  const total = totalMs;
  const r = Math.ceil((total - elapsedMs) / 1000);
  return Math.min(Math.ceil(total / 1000), Math.max(0, r));
}
