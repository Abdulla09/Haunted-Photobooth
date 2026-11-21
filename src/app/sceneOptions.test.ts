import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BACKGROUND_IDS, cycleId, isBackgroundId, isMaskId, MASK_IDS } from './sceneOptions';

describe('scene options', () => {
  it('B cycles the backgrounds in picker order, plain room last, then wraps', () => {
    expect(BACKGROUND_IDS).toEqual(['sunburst', 'moonlit', 'graveyard', 'hellfire', 'cursedTv', 'bloodRed', 'plainRoom']);
    const seen: string[] = [];
    let id: (typeof BACKGROUND_IDS)[number] = 'plainRoom';
    for (let i = 0; i < BACKGROUND_IDS.length + 1; i++) {
      id = cycleId(BACKGROUND_IDS, id);
      seen.push(id);
    }
    expect(seen).toEqual([...BACKGROUND_IDS, 'sunburst']);
  });

  it('M cycles the masks, skull first', () => {
    expect(MASK_IDS).toEqual(['skull', 'pumpkin', 'plague', 'mummy', 'stalker']);
    expect(cycleId(MASK_IDS, 'skull')).toBe('pumpkin');
    expect(cycleId(MASK_IDS, 'mummy')).toBe('stalker');
    expect(cycleId(MASK_IDS, 'stalker')).toBe('skull');
    expect(cycleId(MASK_IDS, 'skull', -1)).toBe('stalker');
  });

  it('cycling forward n times returns to the start; back undoes forward', () => {
    fc.assert(
      fc.property(fc.constantFrom(...BACKGROUND_IDS), fc.integer({ min: -3, max: 3 }), (start, step) => {
        let id = start;
        for (let i = 0; i < BACKGROUND_IDS.length; i++) id = cycleId(BACKGROUND_IDS, id, step);
        expect(id).toBe(start);
        expect(cycleId(BACKGROUND_IDS, cycleId(BACKGROUND_IDS, start, step), -step)).toBe(start);
      }),
    );
  });

  it('id guards accept only known ids', () => {
    for (const id of BACKGROUND_IDS) expect(isBackgroundId(id)).toBe(true);
    for (const id of MASK_IDS) expect(isMaskId(id)).toBe(true);
    for (const v of ['', 'skull', 'Sunburst', null, 3]) expect(isBackgroundId(v)).toBe(false);
    for (const v of ['', 'sunburst', 'Skull', undefined]) expect(isMaskId(v)).toBe(false);
  });
});
