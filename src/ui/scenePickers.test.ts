import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BACKGROUND_IDS, MASK_IDS } from '../app/sceneOptions';
import { previewActions } from './RecordingPreview';
import { BACKGROUND_OPTIONS, MASK_OPTIONS, thumbUrl } from './scenePickers';

const PUBLIC = new URL('../../public/', import.meta.url);

describe('picker thumbnails', () => {
  it('builds base-relative thumbnail URLs', () => {
    expect(thumbUrl('mask', 'skull', '/')).toBe('/thumbs/mask-skull.png');
    expect(thumbUrl('bg', 'hellfire', '/app')).toBe('/app/thumbs/bg-hellfire.png');
  });

  it('gives every mask and every procedural background a committed PNG; plain room is live', () => {
    const all = [...BACKGROUND_OPTIONS, ...MASK_OPTIONS];
    expect(all.map((o) => o.id)).toEqual([...BACKGROUND_IDS, ...MASK_IDS]);
    for (const o of all) {
      expect(o.icon).toContain('<svg'); // fallback
      if (o.id === 'plainRoom') {
        expect(o.live).toBe(true);
        expect(o.thumb).toBeUndefined();
        continue;
      }
      expect(o.thumb).toMatch(/thumbs\/(bg|mask)-\w+\.png$/);
      const file = new URL(o.thumb!.replace(/^.*thumbs\//, 'thumbs/'), PUBLIC);
      expect(existsSync(file)).toBe(true);
      const png = readFileSync(file);
      expect(String.fromCharCode(...png.subarray(1, 4))).toBe('PNG');
      expect(png.length).toBeLessThan(120_000);
    }
  });
});

describe('previewActions', () => {
  it('offers share only when the file can be shared; save and discard always', () => {
    expect(previewActions(true)).toEqual(['share', 'download', 'discard']);
    expect(previewActions(false)).toEqual(['download', 'discard']);
  });
});
