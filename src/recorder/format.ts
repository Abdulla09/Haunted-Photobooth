import { CONFIG } from '../app/config';

const pad = (n: number): string => String(n).padStart(2, '0');

/** The parts of `navigator` the platform checks read. */
export interface PlatformInfo {
  readonly userAgent: string;
  readonly maxTouchPoints: number;
}

/**
 * iPhone / iPad / iPod, including iPadOS Safari's desktop mode, which reports
 * a Macintosh user agent but has a touch screen (no Mac has one).
 */
export function isAppleTouch(p: PlatformInfo): boolean {
  if (/\b(iPhone|iPad|iPod)\b/.test(p.userAgent)) return true;
  return /\bMacintosh\b/.test(p.userAgent) && p.maxTouchPoints > 1;
}

/** Safari or any iOS browser (all are WebKit there): MediaRecorder output should be MP4. */
export function isAppleWebKit(p: PlatformInfo): boolean {
  if (isAppleTouch(p)) return true;
  const ua = p.userAgent;
  return /\bMacintosh\b/.test(ua) && /\bSafari\//.test(ua) && !/\b(Chrome|Chromium|CriOS|Edg|EdgiOS|Firefox|FxiOS|OPR)\//.test(ua);
}

/**
 * MP4 / H.264: the only container the iOS Photos app ("Save Video") and
 * QuickTime take. Plain avc1 lets the encoder choose a profile / level that
 * fits the canvas (a fixed level such as 3.0 caps the frame below 720p).
 */
export const MP4_TYPES: readonly string[] = ['video/mp4;codecs=avc1', 'video/mp4;codecs=avc1.42E01F', 'video/mp4'];
export const WEBM_TYPES: readonly string[] = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

/**
 * Mime types to try, best first. Apple: MP4 first, because Safari 18.4+ also
 * records WebM, which Photos cannot save. Elsewhere WebM first (Firefox has no
 * MP4 recording; Chromium's WebM is its most tested path), MP4 as a fallback.
 */
export function mimeCandidates(preferMp4: boolean): string[] {
  return preferMp4 ? [...MP4_TYPES, ...WEBM_TYPES] : [...WEBM_TYPES, ...MP4_TYPES];
}

/** The supported candidates in order (each can still fail in the MediaRecorder constructor). */
export function supportedMimeTypes(isTypeSupported: (t: string) => boolean, preferMp4: boolean): string[] {
  return mimeCandidates(preferMp4).filter((t) => {
    try {
      return isTypeSupported(t);
    } catch {
      return false;
    }
  });
}

/**
 * The container type for the Blob / File (codecs stripped): Safari's share
 * sheet and Photos go by 'video/mp4'. `actual` is recorder.mimeType (may be
 * empty before the first chunk), `requested` the type we asked for.
 */
export function containerType(actual: string | null | undefined, requested: string): 'video/mp4' | 'video/webm' {
  const t = (actual && actual.trim()) || requested;
  return extensionFor(t) === 'mp4' ? 'video/mp4' : 'video/webm';
}

/** Below this a "recording" holds no usable frames (an empty or header-only file). */
export const MIN_RECORDING_BYTES = 1024;

/** Even dimensions, at least 2 x 2: H.264 encoders reject odd frame sizes. */
export function evenSize(w: number, h: number): { w: number; h: number } {
  const even = (v: number): number => Math.max(2, Math.floor((Number.isFinite(v) ? v : 2) / 2) * 2);
  return { w: even(w), h: even(h) };
}

/**
 * What the preview offers for a finished clip.
 *   saveShare: iOS / iPadOS: the share sheet with the file ("Save Video" to Photos, AirDrop, ...)
 *   share: desktop share sheet (macOS Safari, Windows / ChromeOS)
 *   download: an <a download> link (desktop; Safari on macOS saves to Downloads)
 *   open: iOS without file sharing: the clip in a new tab, saved from its player
 */
export type PreviewAction = 'saveShare' | 'share' | 'download' | 'open' | 'discard';

export interface SaveCaps {
  /** iPhone / iPad (incl. iPadOS desktop mode). */
  readonly appleTouch: boolean;
  /** navigator.canShare({ files: [file] }) is true for the clip. */
  readonly canShareFile: boolean;
}

export function previewActions(c: SaveCaps): PreviewAction[] {
  if (c.appleTouch) return c.canShareFile ? ['saveShare', 'discard'] : ['open', 'discard'];
  return c.canShareFile ? ['share', 'download', 'discard'] : ['download', 'discard'];
}

/**
 * After navigator.share rejects: 'none' when the user cancelled (AbortError);
 * on iOS 'controls' (show the preview's native player; the tap's activation
 * is used up and a download link would only reach Files); 'download' on desktop.
 */
export function shareFailureFallback(errorName: string | undefined, appleTouch: boolean): 'none' | 'controls' | 'download' {
  if (errorName === 'AbortError') return 'none';
  return appleTouch ? 'controls' : 'download';
}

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
