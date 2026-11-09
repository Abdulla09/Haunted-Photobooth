import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { pixelToSkull, skullFrame, skullToPixel } from './skullMath';

const head = (o: Partial<{ x: number; y: number; size: number; roll: number; valid: boolean }> = {}) => ({
  valid: true,
  x: 0.5,
  y: 0.5,
  size: 0.3,
  roll: 0,
  ...o,
});

describe('skullFrame', () => {
  it('converts the mirrored, y-down head centre to GL pixels (y up)', () => {
    const f = skullFrame(head({ x: 0.25, y: 0.2, size: 0.4 }), 1280, 720)!;
    expect(f.centerPx[0]).toBeCloseTo(320);
    expect(f.centerPx[1]).toBeCloseTo(576); // 0.2 from the top = 0.8 from the bottom
    expect(f.sizePx).toBeCloseTo(288);
  });

  it('rejects invalid or tiny heads', () => {
    expect(skullFrame(head({ valid: false }), 1280, 720)).toBeNull();
    expect(skullFrame(head({ size: 0.001 }), 1280, 720)).toBeNull();
    expect(skullFrame(head({ x: NaN }), 1280, 720)).toBeNull();
  });

  it('upright head: the skull top is straight up on screen', () => {
    const f = skullFrame(head(), 1000, 1000)!;
    const [px, py] = skullToPixel(f, 0, 0.5);
    expect(px).toBeCloseTo(500);
    expect(py).toBeCloseTo(650);
  });

  it('positive roll (CCW, y up) tilts the skull top toward screen-left', () => {
    const f = skullFrame(head({ roll: Math.PI / 2 }), 1000, 1000)!;
    const [px, py] = skullToPixel(f, 0, 1);
    expect(px).toBeCloseTo(200);
    expect(py).toBeCloseTo(500);
    const [sx, sy] = pixelToSkull(f, 200, 500);
    expect(sx).toBeCloseTo(0);
    expect(sy).toBeCloseTo(1);
  });

  it('pixelToSkull inverts skullToPixel for any head and point', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0.05, max: 1, noNaN: true }),
        fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }),
        fc.double({ min: -1.4, max: 1.4, noNaN: true }),
        fc.double({ min: -1.4, max: 1.4, noNaN: true }),
        (x, y, size, roll, sx, sy) => {
          const f = skullFrame(head({ x, y, size, roll }), 1280, 720)!;
          const [px, py] = skullToPixel(f, sx, sy);
          const [rx, ry] = pixelToSkull(f, px, py);
          expect(rx).toBeCloseTo(sx, 6);
          expect(ry).toBeCloseTo(sy, 6);
        },
      ),
    );
  });
});
