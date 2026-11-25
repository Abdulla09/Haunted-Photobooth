import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../app/config';
import {
  containerType,
  evenSize,
  extensionFor,
  isAppleTouch,
  isAppleWebKit,
  mimeCandidates,
  MP4_TYPES,
  previewActions,
  recordingFileName,
  remainingSeconds,
  shareFailureFallback,
  supportedMimeTypes,
  WEBM_TYPES,
} from './format';

describe('recording file name', () => {
  it('uses local time and the container extension', () => {
    const d = new Date(2026, 0, 2, 3, 4, 5);
    expect(recordingFileName(d)).toBe('haunted-photobooth-20260102-030405.webm');
    expect(recordingFileName(d, 'mp4')).toBe('haunted-photobooth-20260102-030405.mp4');
  });
  it('maps mime types to extensions', () => {
    expect(extensionFor('video/mp4;codecs=avc1')).toBe('mp4');
    expect(extensionFor('video/mp4')).toBe('mp4');
    expect(extensionFor('video/webm;codecs=vp9')).toBe('webm');
    expect(extensionFor('')).toBe('webm');
  });
});

describe('remainingSeconds', () => {
  it('counts down whole seconds within the limit', () => {
    const total = Math.ceil(CONFIG.RECORD_DURATION_MS / 1000);
    expect(remainingSeconds(0)).toBe(total);
    expect(remainingSeconds(CONFIG.RECORD_DURATION_MS)).toBe(0);
    expect(remainingSeconds(-500)).toBe(total);
    expect(remainingSeconds(1e9)).toBe(0);
  });
});

const UA = {
  iPadDesktop: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Safari/605.1.15',
  iPhone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Mobile/15E148 Safari/604.1',
  iPhoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  iPadOld: 'Mozilla/5.0 (iPad; CPU OS 12_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1 Mobile/15E148 Safari/604.1',
  macChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  macFirefox: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0',
  winChrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

describe('Apple platform checks', () => {
  it('treats iPadOS desktop mode (Macintosh UA + touch) as an iPad, a real Mac as a Mac', () => {
    expect(isAppleTouch({ userAgent: UA.iPadDesktop, maxTouchPoints: 5 })).toBe(true);
    expect(isAppleTouch({ userAgent: UA.iPadDesktop, maxTouchPoints: 0 })).toBe(false);
    expect(isAppleTouch({ userAgent: UA.iPhone, maxTouchPoints: 5 })).toBe(true);
    expect(isAppleTouch({ userAgent: UA.iPadOld, maxTouchPoints: 5 })).toBe(true);
    expect(isAppleTouch({ userAgent: UA.winChrome, maxTouchPoints: 10 })).toBe(false);
  });
  it('prefers MP4 on Safari (macOS, iPadOS) and every iOS browser, not on Chrome / Firefox for Mac or Windows', () => {
    expect(isAppleWebKit({ userAgent: UA.iPadDesktop, maxTouchPoints: 0 })).toBe(true); // macOS Safari
    expect(isAppleWebKit({ userAgent: UA.iPadDesktop, maxTouchPoints: 5 })).toBe(true);
    expect(isAppleWebKit({ userAgent: UA.iPhoneChrome, maxTouchPoints: 5 })).toBe(true);
    expect(isAppleWebKit({ userAgent: UA.macChrome, maxTouchPoints: 0 })).toBe(false);
    expect(isAppleWebKit({ userAgent: UA.macFirefox, maxTouchPoints: 0 })).toBe(false);
    expect(isAppleWebKit({ userAgent: UA.winChrome, maxTouchPoints: 10 })).toBe(false);
  });
});

describe('recorder mime choice', () => {
  const only = (types: string[]) => (t: string) => types.includes(t);
  it('Safari 18.4+ (WebM and MP4): MP4 / H.264 first, so Photos can save it', () => {
    const safari = only([...WEBM_TYPES, ...MP4_TYPES]);
    expect(supportedMimeTypes(safari, true)[0]).toBe('video/mp4;codecs=avc1');
  });
  it('older Safari (MP4 only) and a browser without avc1 strings fall to plain video/mp4', () => {
    expect(supportedMimeTypes(only(['video/mp4']), true)).toEqual(['video/mp4']);
    expect(supportedMimeTypes(only(['video/mp4']), false)).toEqual(['video/mp4']);
  });
  it('Chromium keeps WebM first, Firefox gets WebM, nothing supported gives none', () => {
    expect(supportedMimeTypes(() => true, false)[0]).toBe('video/webm;codecs=vp9');
    expect(supportedMimeTypes(only(['video/webm;codecs=vp8', 'video/webm']), true)[0]).toBe('video/webm;codecs=vp8');
    expect(supportedMimeTypes(() => false, true)).toEqual([]);
    expect(
      supportedMimeTypes(() => {
        throw new Error('x');
      }, true),
    ).toEqual([]);
  });
  it('strips codecs for the Blob type and trusts the recorder over the request', () => {
    expect(containerType('video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4')).toBe('video/mp4');
    expect(containerType('', 'video/mp4;codecs=avc1')).toBe('video/mp4');
    expect(containerType(undefined, 'video/webm;codecs=vp9')).toBe('video/webm');
    expect(containerType('video/mp4', 'video/webm')).toBe('video/mp4');
  });
  it('rounds the capture size down to even numbers', () => {
    expect(evenSize(1280, 720)).toEqual({ w: 1280, h: 720 });
    expect(evenSize(721, 1281)).toEqual({ w: 720, h: 1280 });
    expect(evenSize(0, Number.NaN)).toEqual({ w: 2, h: 2 });
  });
  it('property: the pick is the first supported candidate, MP4 whenever Apple supports one, and the extension matches', () => {
    const all = mimeCandidates(true);
    fc.assert(
      fc.property(fc.subarray(all), fc.boolean(), (supported, apple) => {
        const got = supportedMimeTypes((t) => supported.includes(t), apple);
        expect(new Set(got)).toEqual(new Set(supported));
        const first = got[0];
        if (first === undefined) return;
        expect(first).toBe(mimeCandidates(apple).find((t) => supported.includes(t)));
        if (apple && supported.some((t) => MP4_TYPES.includes(t))) expect(extensionFor(first)).toBe('mp4');
        expect(containerType('', first)).toBe(extensionFor(first) === 'mp4' ? 'video/mp4' : 'video/webm');
      }),
    );
  });
});

describe('save strategy', () => {
  it('iPhone / iPad: one save button through the share sheet; without file sharing, open the clip', () => {
    expect(previewActions({ appleTouch: true, canShareFile: true })).toEqual(['saveShare', 'discard']);
    expect(previewActions({ appleTouch: true, canShareFile: false })).toEqual(['open', 'discard']);
  });
  it('desktop: share where the file can be shared, download and discard always', () => {
    expect(previewActions({ appleTouch: false, canShareFile: true })).toEqual(['share', 'download', 'discard']);
    expect(previewActions({ appleTouch: false, canShareFile: false })).toEqual(['download', 'discard']);
  });
  it('a cancelled share does nothing; other failures fall back per platform', () => {
    expect(shareFailureFallback('AbortError', true)).toBe('none');
    expect(shareFailureFallback('AbortError', false)).toBe('none');
    expect(shareFailureFallback('NotAllowedError', true)).toBe('controls');
    expect(shareFailureFallback('NotAllowedError', false)).toBe('download');
    expect(shareFailureFallback(undefined, false)).toBe('download');
  });
  it('property: discard is always offered last, and download never appears on iPhone / iPad', () => {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), (appleTouch, canShareFile) => {
        const a = previewActions({ appleTouch, canShareFile });
        expect(a[a.length - 1]).toBe('discard');
        if (appleTouch) expect(a).not.toContain('download');
        expect(a.includes('share') || a.includes('saveShare')).toBe(canShareFile);
      }),
    );
  });
});
