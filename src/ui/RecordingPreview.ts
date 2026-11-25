import { downloadBlob, type Recording } from '../recorder/Recorder';
import { DISCARD_ICON, DOWNLOAD_ICON, SHARE_ICON } from './uiIcons';

export type PreviewAction = 'share' | 'download' | 'discard';

/** The preview's buttons: share only where the Web Share API can take the file. */
export function previewActions(canShareFile: boolean): PreviewAction[] {
  return canShareFile ? ['share', 'download', 'discard'] : ['download', 'discard'];
}

const LABELS: Record<PreviewAction, string> = { share: 'Share', download: 'Save', discard: 'Discard' };
const ICONS: Record<PreviewAction, string> = { share: SHARE_ICON, download: DOWNLOAD_ICON, discard: DISCARD_ICON };

function shareableFile(rec: Recording): File | null {
  if (typeof File === 'undefined' || typeof navigator.canShare !== 'function' || typeof navigator.share !== 'function') return null;
  try {
    const file = new File([rec.blob], rec.fileName, { type: rec.mimeType.split(';')[0] });
    return navigator.canShare({ files: [file] }) ? file : null;
  } catch {
    return null;
  }
}

/**
 * Small looping preview of a finished clip with icon buttons: share (Web
 * Share API with the file, e.g. iPad), save (download) and discard. The clip
 * lives only in memory (an object URL) until the user saves or shares it.
 */
export class RecordingPreview {
  private readonly root: HTMLDivElement;
  private readonly video: HTMLVideoElement;
  private readonly actions: HTMLDivElement;
  private url: string | null = null;
  private rec: Recording | null = null;
  onClose: (() => void) | null = null;

  constructor(host: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'preview';
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', 'Recorded clip');
    this.video = document.createElement('video');
    this.video.className = 'preview-video';
    this.video.muted = true;
    this.video.loop = true;
    this.video.playsInline = true;
    this.video.setAttribute('playsinline', '');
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
    this.video.src = this.url;
    void this.video.play().catch(() => {});
    const file = shareableFile(rec);
    this.actions.replaceChildren(
      ...previewActions(file !== null).map((a) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `preview-button preview-${a}`;
        b.innerHTML = ICONS[a];
        b.setAttribute('aria-label', LABELS[a]);
        b.title = LABELS[a];
        b.addEventListener('click', () => void this.act(a, file));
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

  private async act(a: PreviewAction, file: File | null): Promise<void> {
    const rec = this.rec;
    if (!rec) return;
    if (a === 'discard') {
      this.close();
      return;
    }
    if (a === 'download' || !file) {
      downloadBlob(rec.blob, rec.fileName);
      this.close();
      return;
    }
    try {
      await navigator.share({ files: [file] });
      this.close();
    } catch (e) {
      // The user dismissed the share sheet: keep the preview open.
      if ((e as { name?: string } | null)?.name !== 'AbortError') downloadBlob(rec.blob, rec.fileName);
    }
  }

  private release(): void {
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
    this.rec = null;
  }
}
