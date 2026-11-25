import { CONFIG } from '../app/config';
import { clipDurationMs } from './clipLength';
import {
  containerType,
  evenSize,
  extensionFor,
  isAppleWebKit,
  MIN_RECORDING_BYTES,
  recordingFileName,
  remainingSeconds,
  supportedMimeTypes,
  type PlatformInfo,
} from './format';

const BITRATE = 5_000_000;
/** Frame rate of the capture stream (frames are taken when the copy canvas changes). */
const CAPTURE_FPS = 30;
const MIN_FRAME_INTERVAL_MS = 33;
/**
 * Chunk interval: the file arrives in 1 s pieces instead of one buffer at
 * stop (Safari has returned empty or truncated data without a timeslice).
 */
const TIMESLICE_MS = 1000;
const TICK_MS = 250;
/** Object URLs stay valid this long after use (Safari reads them lazily for downloads / new tabs). */
export const URL_KEEP_MS = 60_000;

export type RecorderStatus = 'idle' | 'recording' | 'error' | 'unsupported';

export interface RecorderState {
  status: RecorderStatus;
  /** Whole seconds remaining while recording. */
  remaining: number;
  message: string;
}

type Listener = (state: RecorderState) => void;

/** A finished recording, kept in memory until the user shares, saves or discards it. */
export interface Recording {
  blob: Blob;
  /** Container type without codecs ('video/mp4' or 'video/webm'), as on the Blob. */
  mimeType: string;
  fileName: string;
}

type ResultListener = (rec: Recording) => void;

export function browserPlatform(): PlatformInfo {
  const n = typeof navigator === 'undefined' ? null : navigator;
  return { userAgent: n?.userAgent ?? '', maxTouchPoints: n?.maxTouchPoints ?? 0 };
}

/** Revokes an object URL after URL_KEEP_MS (not at once: Safari may still be reading it). */
export function revokeLater(url: string): void {
  setTimeout(() => URL.revokeObjectURL(url), URL_KEEP_MS);
}

/** Downloads `blob` as `fileName` (an object URL on a temporary link; nothing is uploaded). */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  revokeLater(url);
}

/** Recorder mime types this browser supports, best first (MP4 first on Apple). */
export function recorderMimeTypes(): string[] {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return [];
  return supportedMimeTypes((t) => MediaRecorder.isTypeSupported(t), isAppleWebKit(browserPlatform()));
}

/**
 * Records the Output_Canvas only (never DOM overlays) to an in-memory MP4 /
 * WebM. Each rendered frame is copied, in the same task as the WebGL draw,
 * into a 2D canvas whose stream is recorded: the WebGL canvas has no
 * preserved drawing buffer, and Safari's capture of it can come out black.
 * A finished file goes to the onResult listeners (the preview), or is
 * downloaded when there are none. Nothing is uploaded.
 */
export class Recorder {
  private readonly canvas: HTMLCanvasElement;
  private readonly listeners = new Set<Listener>();
  private readonly resultListeners = new Set<ResultListener>();
  private recorder: MediaRecorder | null = null;
  private copy: HTMLCanvasElement | null = null;
  private copyCtx: CanvasRenderingContext2D | null = null;
  private chunks: Blob[] = [];
  private lastFrameMs = -Infinity;
  private startedAt = 0;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  private current: RecorderState;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.current = {
      status: this.isSupported() ? 'idle' : 'unsupported',
      remaining: 0,
      message: this.isSupported() ? '' : 'Recording is not supported in this browser',
    };
  }

  get state(): RecorderState {
    return this.current;
  }

  get isRecording(): boolean {
    return this.current.status === 'recording';
  }

  isSupported(): boolean {
    return (
      typeof MediaRecorder !== 'undefined' &&
      typeof this.canvas.captureStream === 'function' &&
      recorderMimeTypes().length > 0
    );
  }

  onChange(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Receives each finished recording (instead of the automatic download). */
  onResult(fn: ResultListener): () => void {
    this.resultListeners.add(fn);
    return () => this.resultListeners.delete(fn);
  }

  /** Records for `durationMs` (clamped to 1 s .. CONFIG.RECORD_DURATION_MS), or until stop(). */
  start(durationMs: number = CONFIG.RECORD_DURATION_MS): void {
    if (this.isRecording) return;
    const totalMs = clipDurationMs(durationMs / 1000);
    const types = this.isSupported() ? recorderMimeTypes() : [];
    if (types.length === 0) {
      this.set({ status: 'unsupported', remaining: 0, message: 'Recording is not supported in this browser' });
      return;
    }
    try {
      const { w, h } = evenSize(this.canvas.width, this.canvas.height);
      const copy = document.createElement('canvas');
      copy.width = w;
      copy.height = h;
      copy.className = 'record-capture';
      copy.setAttribute('aria-hidden', 'true');
      document.body.appendChild(copy);
      this.copy = copy;
      this.copyCtx = copy.getContext('2d', { alpha: false });
      if (!this.copyCtx) throw new Error('no 2d context');
      // No copy here: outside the render task the WebGL buffer may already be cleared (black).
      const stream = copy.captureStream(CAPTURE_FPS);
      let rec: MediaRecorder | null = null;
      let mimeType = '';
      for (const t of types) {
        try {
          rec = new MediaRecorder(stream, { mimeType: t, videoBitsPerSecond: BITRATE });
          mimeType = t;
          break;
        } catch {
          rec = null;
        }
      }
      if (!rec) {
        stream.getTracks().forEach((t) => t.stop());
        throw new Error('no recorder');
      }
      const r = rec;
      this.chunks = [];
      r.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) this.chunks.push(e.data);
      };
      r.onerror = () => this.fail('Recording failed');
      // A last dataavailable can land just after stop in some engines: finish one task later.
      r.onstop = () => setTimeout(() => this.finish(r, mimeType), 0);
      this.recorder = r;
      this.lastFrameMs = -Infinity;
      this.startedAt = performance.now();
      r.start(TIMESLICE_MS);
      this.set({ status: 'recording', remaining: remainingSeconds(0, totalMs), message: '' });
      this.tickTimer = setInterval(() => {
        if (this.current.status !== 'recording') return;
        this.set({
          status: 'recording',
          remaining: remainingSeconds(performance.now() - this.startedAt, totalMs),
          message: '',
        });
      }, TICK_MS);
      this.stopTimer = setTimeout(() => this.stop(), totalMs);
    } catch {
      this.fail('Recording failed');
    }
  }

  /**
   * Call right after each rendered frame (same task, so the WebGL drawing
   * buffer is still valid); copies a frame at most every 33 ms.
   */
  onFrame(nowMs: number): void {
    if (!this.isRecording || !this.copyCtx) return;
    if (nowMs - this.lastFrameMs < MIN_FRAME_INTERVAL_MS) return;
    this.lastFrameMs = nowMs;
    this.drawCopy();
  }

  /** Stops any active recording without downloading (e.g. on pagehide). */
  dispose(): void {
    const rec = this.recorder;
    this.cleanup();
    if (rec) {
      rec.onstop = null;
      rec.ondataavailable = null;
      rec.onerror = null;
      if (rec.state !== 'inactive') {
        try {
          rec.stop();
        } catch {
          /* ignore */
        }
      }
    }
    this.listeners.clear();
    this.resultListeners.clear();
  }

  /** Ends the recording early; the file is produced as on the time limit. */
  stop(): void {
    const rec = this.recorder;
    if (rec && rec.state !== 'inactive') {
      if (this.stopTimer !== null) clearTimeout(this.stopTimer);
      this.stopTimer = null;
      try {
        rec.stop(); // fires the last dataavailable, then stop
      } catch {
        this.fail('Recording failed');
      }
    }
  }

  private drawCopy(): void {
    const g = this.copyCtx;
    const c = this.copy;
    if (!g || !c) return;
    try {
      g.drawImage(this.canvas, 0, 0, c.width, c.height);
    } catch {
      /* a zero-size canvas mid-resize: keep the last frame */
    }
  }

  private finish(rec: MediaRecorder, requested: string): void {
    if (this.current.status !== 'recording') return; // failed already
    const chunks = this.chunks;
    const type = containerType(rec.mimeType, requested);
    this.cleanup();
    try {
      const blob = new Blob(chunks, { type });
      if (blob.size < MIN_RECORDING_BYTES) {
        this.set({ status: 'error', remaining: 0, message: 'The recording came out empty' });
        return;
      }
      const out: Recording = { blob, mimeType: type, fileName: recordingFileName(new Date(), extensionFor(type)) };
      if (this.resultListeners.size > 0) for (const fn of this.resultListeners) fn(out);
      else downloadBlob(blob, out.fileName);
      this.set({ status: 'idle', remaining: 0, message: '' });
    } catch {
      this.fail('Could not save the recording');
    }
  }

  private fail(message: string): void {
    const rec = this.recorder;
    this.cleanup();
    if (rec && rec.state !== 'inactive') {
      rec.onstop = null;
      try {
        rec.stop();
      } catch {
        /* ignore */
      }
    }
    this.set({ status: 'error', remaining: 0, message });
  }

  private cleanup(): void {
    if (this.tickTimer !== null) clearInterval(this.tickTimer);
    if (this.stopTimer !== null) clearTimeout(this.stopTimer);
    this.tickTimer = null;
    this.stopTimer = null;
    this.recorder?.stream.getTracks().forEach((t) => t.stop());
    this.recorder = null;
    this.copy?.remove();
    this.copy = null;
    this.copyCtx = null;
    this.chunks = [];
  }

  private set(next: RecorderState): void {
    this.current = next;
    for (const fn of this.listeners) fn(next);
  }
}
