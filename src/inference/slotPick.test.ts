import { describe, it, expect } from 'vitest';
import { pickSlot, type SlotCandidate, type SlotModel } from './slotPick';

/** Simulates the scheduler's slot choice over `durationMs` at a fixed tick period. */
function simulate(periodMs: number, durationMs: number, available: SlotModel[] = ['mask', 'face', 'pose']) {
  const c: SlotCandidate[] = (['mask', 'face', 'pose'] as const).map((model) => ({
    model,
    available: available.includes(model),
    lastRunMs: 0,
  }));
  const runs: Record<SlotModel, number> = { mask: 0, face: 0, pose: 0 };
  for (let t = 1000; t < 1000 + durationMs; t += periodMs) {
    const m = pickSlot(c, t, periodMs);
    if (!m) continue;
    runs[m]++;
    c.find((x) => x.model === m)!.lastRunMs = t;
  }
  return runs;
}

describe('pickSlot', () => {
  it('rotates mask / face / pose at ~10 / 10 / 9 Hz on 33 ms ticks', () => {
    const r = simulate(1000 / 30, 3000);
    expect(r.mask / 3).toBeGreaterThanOrEqual(9.5);
    expect(r.face / 3).toBeGreaterThanOrEqual(9.5);
    expect(r.pose / 3).toBeGreaterThanOrEqual(8);
    expect(r.pose / 3).toBeLessThanOrEqual(10.5);
  });

  it('starts with the mask, then face, then pose', () => {
    const c: SlotCandidate[] = [
      { model: 'mask', available: true, lastRunMs: 0 },
      { model: 'face', available: true, lastRunMs: 0 },
      { model: 'pose', available: true, lastRunMs: 0 },
    ];
    expect(pickSlot(c, 1000, 33)).toBe('mask');
    c[0].lastRunMs = 1000;
    expect(pickSlot(c, 1033, 33)).toBe('face');
    c[1].lastRunMs = 1033;
    expect(pickSlot(c, 1066, 33)).toBe('pose');
  });

  it('skips unavailable models and returns null when nothing is due', () => {
    const r = simulate(1000 / 30, 3000, ['pose']);
    expect(r.mask).toBe(0);
    expect(r.face).toBe(0);
    expect(r.pose / 3).toBeGreaterThanOrEqual(8);
    const c: SlotCandidate[] = [{ model: 'mask', available: true, lastRunMs: 1000 }];
    expect(pickSlot(c, 1010, 33)).toBeNull();
  });
});
