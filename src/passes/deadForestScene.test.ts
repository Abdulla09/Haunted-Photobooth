import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  LAYER_HEIGHT,
  MAX_TREES,
  NEAR_FREE,
  TREE_LAYERS,
  TREES_PER_LAYER,
  treeLayout,
  WATCHER_FRAMES,
  WATCHER_PERIOD,
  watcherUniform,
} from './deadForestScene.ts';

describe('treeLayout', () => {
  it('has MAX_TREES slots filled far to near', () => {
    expect(TREES_PER_LAYER.reduce((a, b) => a + b, 0)).toBe(MAX_TREES);
  });
  it('is deterministic, ordered far to near, heights in range, near trees at the sides', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 31 - 1 }), (seed) => {
        const u = treeLayout(seed);
        expect(treeLayout(seed)).toEqual(u);
        let prevLayer = 0;
        const perLayer = new Array<number>(TREE_LAYERS).fill(0);
        for (let i = 0; i < MAX_TREES; i++) {
          const [x, layer, h, lean] = u.subarray(i * 4, i * 4 + 4);
          expect(Number.isInteger(layer) && layer >= prevLayer && layer < TREE_LAYERS).toBe(true);
          prevLayer = layer;
          perLayer[layer]++;
          expect(x).toBeGreaterThanOrEqual(-0.05);
          expect(x).toBeLessThanOrEqual(1.05);
          expect(h).toBeGreaterThanOrEqual(LAYER_HEIGHT[layer][0]);
          expect(h).toBeLessThanOrEqual(LAYER_HEIGHT[layer][1]);
          expect(Math.abs(lean)).toBeLessThanOrEqual(1);
          if (layer === TREE_LAYERS - 1) expect(x < NEAR_FREE[0] || x > NEAR_FREE[1]).toBe(true);
        }
        expect(perLayer).toEqual([...TREES_PER_LAYER]);
      }),
    );
  });
  it('puts near trees on both sides', () => {
    const u = treeLayout(11);
    const near = Array.from({ length: MAX_TREES }, (_, i) => u.subarray(i * 4, i * 4 + 2)).filter((t) => t[1] === TREE_LAYERS - 1);
    expect(near.some((t) => t[0] < 0.5)).toBe(true);
    expect(near.some((t) => t[0] > 0.5)).toBe(true);
  });
});

describe('watcherUniform', () => {
  it('appears in one contiguous window of WATCHER_FRAMES per period, beside the person', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100_000 }), (k) => {
        const shown: number[] = [];
        for (let t = k * WATCHER_PERIOD; t < (k + 1) * WATCHER_PERIOD; t++) {
          const [x, a] = watcherUniform(t);
          expect(watcherUniform(t)).toEqual([x, a]);
          expect(a).toBeGreaterThanOrEqual(0);
          expect(a).toBeLessThanOrEqual(1);
          expect((x >= 0.08 && x <= 0.3) || (x >= 0.7 && x <= 0.92)).toBe(true);
          if (a > 0) shown.push(t);
        }
        expect(shown.length).toBeGreaterThanOrEqual(2);
        expect(shown.length).toBeLessThanOrEqual(WATCHER_FRAMES);
        expect(shown[shown.length - 1] - shown[0]).toBe(WATCHER_FRAMES - 1);
        // Same spot for the whole appearance.
        const xs = new Set(shown.map((t) => watcherUniform(t)[0]));
        expect(xs.size).toBe(1);
      }),
    );
  });
  it('is hidden most of the time and safe for non-finite input', () => {
    let shown = 0;
    for (let t = 0; t < WATCHER_PERIOD * 50; t++) if (watcherUniform(t)[1] > 0) shown++;
    expect(shown / (WATCHER_PERIOD * 50)).toBeLessThan(0.12);
    expect(watcherUniform(NaN).every(Number.isFinite)).toBe(true);
  });
});
