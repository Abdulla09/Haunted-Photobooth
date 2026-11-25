import { isAppleTouch, previewActions, shareFailureFallback, type PreviewAction } from '../recorder/format';
import { browserPlatform, downloadBlob, revokeLater, type Recording } from '../recorder/Recorder';
import { DISCARD_ICON, DOWNLOAD_ICON, OPEN_ICON, SHARE_ICON } from './uiIcons';

const LABELS: Record<PreviewAction, string> = {
  saveShare: 'Save to Photos or share',
  share: 'Share',
  download: 'Save',
  open: 'Open the clip to save it',
  discard: 'Discard',
};
const ICONS: Record<PreviewAction, string> = {
  saveShare: DOWNLOAD_ICON,
  share: SHARE_ICON,
  download: DOWNLOAD_ICON,
  open: OPEN_ICON,
  discard: DISCARD_ICON,
};

/** The clip as a File the Web Share API accepts, or null (built when the preview opens, not on the tap). */
function shareableFile(rec: Recording): File | null {
  if (typeof File === 'undefined' || typeof navigator.canShare !== 'function' || typeof navigator.share !== 'function') return null;
  try {
    const file = new File([rec.blob], rec.fileName, { type: rec.mimeType.split(';')[0].trim() });
    return navigator.canShare({ files: [file] }) ? file : null;
  } catch {
    return null;
  }
}

/**
 * Small looping preview of a finished clip with icon buttons. iPhone / iPad:
 * one save button opening the share sheet with the file ("Save Video" puts it
 * in Photos); desktop: share where supported, save (download) and discard.
 * The clip lives only in memory (an object URL) until saved or shared.
 */
export class RecordingPreview {
  private readonly root: HTMLDivElement;
  private readonly video: HTMLVideoElement;
  private readonly actions: HTMLDivElement;
  private url: string | null = null;
  private rec: Recording | null = null;
  private file: File | null = null;
  private appleTouch = false;
  onClose: (() => void) | null = null;

  constructor(host: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'preview';
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', 'Recorded clip');
    this.video = document.createElement('video');
    this.video.className = 'preview-video';
    // iOS plays inline only when muted + playsinline are set as attributes too.
    this.video.muted = true;
    this.video.defaultMuted = true;
    this.video.loop = true;
    this.video.autoplay = true;
    this.video.playsInline = true;
    this.video.preload = 'auto';
    for (const a of ['muted', 'playsinline', 'webkit-playsinline', 'autoplay', 'loop']) this.video.setAttribute(a, '');
    this.actions = document.createElement('div');
    this.actions.className = 'preview-actions';
    this.root.append(this.video, this.actions);
    host.appendChild(this.root);
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  show(rec: Recording): void {
    this.release();
    this.rec = rec;
    this.url = URL.createObjectURL(rec.blob);
    this.video.controls = false;
    this.video.src = this.url;
    void this.video.play().catch(() => {});
    this.appleTouch = isAppleTouch(browserPlatform());
    this.file = shareableFile(rec);
    this.actions.replaceChildren(
      ...previewActions({ appleTouch: this.appleTouch, canShareFile: this.file !== null }).map((a) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `preview-button preview-${a}`;
        b.innerHTML = ICONS[a];
        b.setAttribute('aria-label', LABELS[a]);
        b.title = LABELS[a];
        b.dataset.action = a;
        // Synchronous up to navigator.share / window.open: they need the tap's activation.
        b.addEventListener('click', () => this.act(a));
        return b;
      }),
    );
    this.root.hidden = false;
    (this.actions.firstElementChild as HTMLElement | null)?.focus({ preventScroll: true });
  }

  /** Discards the clip and hides the preview. */
  close(): void {
    if (!this.isOpen) return;
    this.root.hidden = true;
    this.release();
    this.onClose?.();
  }

  dispose(): void {
    this.release();
    this.root.remove();
  }

  private act(a: PreviewAction): void {
    const rec = this.rec;
    if (!rec) return;
    switch (a) {
      case 'discard':
        this.close();
        return;
      case 'download':
        downloadBlob(rec.blob, rec.fileName);
        this.close();
        return;
      case 'open': {
        // iOS without file sharing: Safari's own player can save / share the clip.
        const w = this.url ? window.open(this.url, '_blank') : null;
        if (!w) this.video.controls = true;
        return;
      }
      case 'share':
      case 'saveShare': {
        const file = this.file;
        if (!file) {
          if (this.appleTouch) this.video.controls = true;
          else downloadBlob(rec.blob, rec.fileName);
          return;
        }
        // Files only: with text or a URL added, iOS drops "Save Video" from the sheet.
        navigator.share({ files: [file] }).then(
          () => {
            if (this.rec === rec) this.close();
          },
          (e: unknown) => {
            if (this.rec !== rec) return;
            const fb = shareFailureFallback((e as { name?: string } | null)?.name, this.appleTouch);
            if (fb === 'download') downloadBlob(rec.blob, rec.fileName);
            else if (fb === 'controls') this.video.controls = true;
          },
        );
        return;
      }
    }
  }

  private release(): void {
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    if (this.url) revokeLater(this.url);
    this.url = null;
    this.rec = null;
    this.file = null;
  }
}
