import { describe, expect, it } from 'vitest';
import { CONFIG } from '../app/config';
import { extensionFor, recordingFileName, remainingSeconds } from './format';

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
