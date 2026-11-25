import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Landmark } from '../inference/HandTracker.ts';
import { isLPose, L_POSE_ENTER, L_POSE_KEEP, L_POSE_LANDMARKS, type LPoseThresholds } from './framePose.ts';
import { poseHand } from './handFixtures.ts';

// ---------------------------------------------------------------------------
// Shared reference model and generators (later properties reuse these).
// ---------------------------------------------------------------------------

const RUNS = { numRuns: 200 };

/** Landmarks indices used by the conditions of Requirement 2.1. */
const WRIST = 0;
const PINKY_MCP = 17;

/** Compared (pip, tip) pairs, their anchor and the relation L_Pose needs. */
type Relation = 'farther' | 'closer';
interface Pair {
  pip: number;
  tip: number;
  anchor: number;
  want: Relation;
}
const PAIRS: readonly Pair[] = [
  { pip: 6, tip: 8, anchor: WRIST, want: 'farther' }, // (a) index extended
  { pip: 10, tip: 12, anchor: WRIST, want: 'closer' }, // (b) middle curled
  { pip: 14, tip: 16, anchor: WRIST, want: 'closer' }, // (b) ring curled
  { pip: 18, tip: 20, anchor: WRIST, want: 'closer' }, // (b) pinky curled
  { pip: 3, tip: 4, anchor: PINKY_MCP, want: 'farther' }, // (c) thumb extended
];

function d2(a: Landmark, b: Landmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Independent restatement of Requirement 2.1, 2.3 and 2.5 with the tuned
 * thresholds: index and thumb extended (tip / PIP ratio above the minimum),
 * at least minCurled of middle / ring / pinky with a ratio below curlMax.
 * (The original rule needed all three curled at ratio 1; real side-on L's
 * often show a loosely bent ring or pinky, so entry now needs two of three.)
 */
function referenceLPose(h: readonly Landmark[], t: LPoseThresholds = L_POSE_ENTER): boolean {
  if (h.length < 21) return false;
  for (const i of L_POSE_LANDMARKS) {
    if (!Number.isFinite(h[i].x) || !Number.isFinite(h[i].y)) return false;
  }
  let curled = 0;
  let extended = true;
  for (const { pip, tip, anchor, want } of PAIRS) {
    const dt = d2(h[tip], h[anchor]);
    const dp = d2(h[pip], h[anchor]);
    if (want === 'closer') {
      if (dt < t.curlMax * dp) curled++;
    } else if (!(dt > (tip === 8 ? t.indexMin : t.thumbMin) * dp)) {
      extended = false;
    }
  }
  return extended && curled >= t.minCurled;
}

/**
 * Coordinates are multiples of 1/1024 (small integers over a power of two), so
 * every difference and every point reflection below is exact in doubles and a
 * tie is an exact tie.
 */
const GRID = 1024;
const gridInt = fc.integer({ min: -200, max: 200 });
const nonZeroOffset = fc
  .tuple(gridInt, gridInt)
  .filter(([x, y]) => x !== 0 || y !== 0);
const basePoint = fc.record({
  x: fc.integer({ min: 0, max: GRID }),
  y: fc.integer({ min: 0, max: GRID }),
});
const zValue = fc.double({ min: -1, max: 1, noNaN: true });

/**
 * How one compared pair is built: 'ok' satisfies the L_Pose relation with a
 * 2x margin, 'bad' violates it with a 2x margin, 'tie' places tip and PIP at
 * exactly the same distance from the anchor (point reflection).
 */
type PairMode = 'ok' | 'bad' | 'tie';
const pairMode: fc.Arbitrary<PairMode> = fc.oneof(
  { arbitrary: fc.constant<PairMode>('ok'), weight: 6 },
  { arbitrary: fc.constant<PairMode>('bad'), weight: 1 },
  { arbitrary: fc.constant<PairMode>('tie'), weight: 1 },
);

interface PairSpec {
  mode: PairMode;
  offset: [number, number];
  /** Tip direction: sign flips (and, off ties, an x / y swap) of the offset. */
  flipX: boolean;
  flipY: boolean;
  swap: boolean;
}
const pairSpec = (mode: fc.Arbitrary<PairMode>): fc.Arbitrary<PairSpec> =>
  fc.record({ mode, offset: nonZeroOffset, flipX: fc.boolean(), flipY: fc.boolean(), swap: fc.boolean() });

interface HandSpec {
  wrist: { x: number; y: number };
  pinky: { x: number; y: number };
  pairs: PairSpec[];
  /** Grid coordinates of the landmarks the conditions do not read. */
  filler: Array<[number, number]>;
  z: number[];
}

const handSpec = (modes: fc.Arbitrary<PairMode>[]): fc.Arbitrary<HandSpec> =>
  fc.record({
    wrist: basePoint,
    pinky: basePoint,
    pairs: fc.tuple(...modes.map(pairSpec)),
    filler: fc.array(fc.tuple(gridInt, gridInt), { minLength: 21, maxLength: 21 }),
    z: fc.array(zValue, { minLength: 21, maxLength: 21 }),
  });

/** Builds 21 landmarks from a spec; returns them with the expected result. */
function buildHand(spec: HandSpec): { hand: Landmark[]; expected: boolean } {
  const g: Array<[number, number]> = spec.filler.map(([x, y]) => [x + GRID / 2, y + GRID / 2]);
  g[WRIST] = [spec.wrist.x, spec.wrist.y];
  g[PINKY_MCP] = [spec.pinky.x, spec.pinky.y];
  PAIRS.forEach((pair, k) => {
    const s = spec.pairs[k];
    const [ax, ay] = g[pair.anchor];
    const [ox, oy] = s.offset;
    const fx = s.flipX ? -1 : 1;
    const fy = s.flipY ? -1 : 1;
    if (s.mode === 'tie') {
      // Same |dx|, |dy| in the same order: hypot is exactly equal.
      g[pair.pip] = [ax + ox, ay + oy];
      g[pair.tip] = [ax + fx * ox, ay + fy * oy];
      return;
    }
    const [tx, ty] = s.swap ? [fx * oy, fy * ox] : [fx * ox, fy * oy];
    const tipFarther = (s.mode === 'ok') === (pair.want === 'farther');
    if (tipFarther) {
      g[pair.pip] = [ax + ox, ay + oy];
      g[pair.tip] = [ax + 2 * tx, ay + 2 * ty];
    } else {
      g[pair.pip] = [ax + 2 * ox, ay + 2 * oy];
      g[pair.tip] = [ax + tx, ay + ty];
    }
  });
  const hand = g.map(([x, y], i) => ({ x: x / GRID, y: y / GRID, z: spec.z[i] }));
  // Entry rule: index (pair 0) and thumb (pair 4) ok, at least two of the three curl pairs ok.
  const ok = spec.pairs.map((p) => p.mode === 'ok');
  return { hand, expected: ok[0] && ok[4] && ok.slice(1, 4).filter(Boolean).length >= 2 };
}

/** Hands near the L_Pose: each condition holds, fails, or ties exactly. */
const lPoseHand = handSpec(PAIRS.map(() => pairMode)).map(buildHand);

/** Fists (all four finger tips closer) and flat hands (all four farther). */
const fistOrFlatHand = fc
  .tuple(fc.boolean(), pairMode)
  .chain(([fist, thumb]) => {
    // Index 'bad' means closer; fingers 'ok' means closer.
    const finger = fc.constant<PairMode>(fist ? 'ok' : 'bad');
    const index = fc.constant<PairMode>(fist ? 'bad' : 'ok');
    return handSpec([index, finger, finger, finger, fc.constant(thumb)]);
  })
  .map((spec) => buildHand(spec).hand);

/** Arbitrary landmark arrays: lengths 0 to 25, any doubles incl. NaN / ±Infinity. */
const wildHand: fc.Arbitrary<Landmark[]> = fc.array(
  fc.record({ x: fc.double(), y: fc.double(), z: fc.double() }),
  { minLength: 0, maxLength: 25 },
);

const nonFinite = fc.constantFrom(NaN, Infinity, -Infinity);

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

describe('isLPose', () => {
  // Feature: portal-gesture, Property 1: L_Pose matches the reference predicate
  // **Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5**
  describe('Property 1: L_Pose matches the reference predicate', () => {
    it('agrees with the reference on hands built per condition (holds, fails, ties)', () => {
      fc.assert(
        fc.property(lPoseHand, ({ hand, expected }) => {
          expect(referenceLPose(hand)).toBe(expected);
          expect(isLPose(hand)).toBe(expected);
        }),
        RUNS,
      );
    });

    it('agrees with the reference with extra landmarks beyond index 20', () => {
      fc.assert(
        fc.property(lPoseHand, fc.array(fc.record({ x: fc.double(), y: fc.double(), z: fc.double() }), { maxLength: 4 }), ({ hand, expected }, extra) => {
          const longer = [...hand, ...extra];
          expect(isLPose(longer)).toBe(expected);
          expect(isLPose(longer)).toBe(referenceLPose(longer));
        }),
        RUNS,
      );
    });

    it('rejects hands with fewer than 21 landmarks without throwing', () => {
      fc.assert(
        fc.property(lPoseHand, fc.integer({ min: 0, max: 20 }), ({ hand }, n) => {
          expect(isLPose(hand.slice(0, n))).toBe(false);
        }),
        RUNS,
      );
    });

    it('rejects a non-finite x or y on any read landmark without throwing', () => {
      fc.assert(
        fc.property(
          lPoseHand,
          fc.constantFrom(...L_POSE_LANDMARKS),
          fc.constantFrom<'x' | 'y'>('x', 'y'),
          nonFinite,
          ({ hand }, i, axis, bad) => {
            const broken = hand.map((p) => ({ ...p }));
            broken[i][axis] = bad;
            expect(isLPose(broken)).toBe(false);
          },
        ),
        RUNS,
      );
    });

    it('never gives L_Pose for a fist or a flat hand', () => {
      fc.assert(
        fc.property(fistOrFlatHand, (hand) => {
          expect(isLPose(hand)).toBe(false);
        }),
        RUNS,
      );
    });

    it('agrees with the reference and never throws on wild input', () => {
      fc.assert(
        fc.property(wildHand, (hand) => {
          expect(isLPose(hand)).toBe(referenceLPose(hand));
        }),
        RUNS,
      );
    });
  });

  // Feature: portal-gesture, Property 2: L_Pose reads only its landmarks and is pure
  // **Validates: Requirements 2.6**
  describe('Property 2: L_Pose reads only its landmarks and is pure', () => {
    const READ = new Set<number>(L_POSE_LANDMARKS);
    const UNREAD = Array.from({ length: 21 }, (_, i) => i).filter((i) => !READ.has(i));
    const anyLandmark = fc.record({ x: fc.double(), y: fc.double(), z: fc.double() });

    interface Perturbation {
      /** New z for every entry (any double, incl. NaN / ±Infinity). */
      z: number[];
      /** Replacement points for the unread landmarks, in UNREAD order. */
      unread: Landmark[];
      /** Replacement entries beyond index 20 (length may differ). */
      extra: Landmark[];
    }
    const perturbation: fc.Arbitrary<Perturbation> = fc.record({
      z: fc.array(fc.double(), { minLength: 25, maxLength: 25 }),
      unread: fc.array(anyLandmark, { minLength: UNREAD.length, maxLength: UNREAD.length }),
      extra: fc.array(anyLandmark, { maxLength: 4 }),
    });

    /** Applies a perturbation to a copy; never touches x / y of read landmarks. */
    function perturb(hand: readonly Landmark[], p: Perturbation): Landmark[] {
      const out = hand.slice(0, 21).map((pt, i) => ({ ...pt, z: p.z[i] }));
      UNREAD.forEach((i, k) => {
        if (i < out.length) out[i] = { ...p.unread[k] };
      });
      if (out.length === 21) out.push(...p.extra.map((e) => ({ ...e })));
      return out;
    }

    const anyHand = fc.oneof(
      lPoseHand.map(({ hand }) => hand),
      lPoseHand.chain(({ hand }) =>
        fc.array(anyLandmark, { minLength: 1, maxLength: 4 }).map((extra) => [...hand, ...extra]),
      ),
      wildHand,
    );

    it('gives the same result after perturbing z, unread landmarks and extra entries', () => {
      fc.assert(
        fc.property(anyHand, perturbation, (hand, p) => {
          expect(isLPose(perturb(hand, p))).toBe(isLPose(hand));
        }),
        RUNS,
      );
    });

    it('returns the same result on repeated and interleaved calls and never mutates the input', () => {
      fc.assert(
        fc.property(anyHand, wildHand, (hand, other) => {
          const snapshot = structuredClone(hand);
          const otherSnapshot = structuredClone(other);
          const first = isLPose(hand);
          isLPose(other);
          expect(isLPose(hand)).toBe(first);
          expect(isLPose(hand)).toBe(first);
          expect(hand).toEqual(snapshot);
          expect(other).toEqual(otherSnapshot);
        }),
        RUNS,
      );
    });
  });

  it('accepts a hand-built L pose and rejects exact ties (examples)', () => {
    const hand: Landmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
    const set = (i: number, x: number, y: number): void => {
      hand[i] = { x, y, z: 0 };
    };
    set(0, 0.5, 0.9); // wrist
    set(6, 0.5, 0.6); // index PIP
    set(8, 0.5, 0.4); // index tip, farther
    for (const [pip, tip] of [[10, 12], [14, 16], [18, 20]]) {
      set(pip, 0.55, 0.7);
      set(tip, 0.55, 0.8); // curled, closer
    }
    set(17, 0.6, 0.85); // pinky MCP
    set(3, 0.4, 0.8); // thumb IP
    set(4, 0.25, 0.8); // thumb tip, farther from the pinky MCP
    expect(isLPose(hand)).toBe(true);
    set(8, 0.5, 0.6); // index tip on the PIP: exact tie
    expect(isLPose(hand)).toBe(false);
  });
});

describe('L_Pose hysteresis thresholds', () => {
  it('the keep thresholds match the reference too, and are never stricter than entry', () => {
    fc.assert(
      fc.property(lPoseHand, ({ hand }) => {
        expect(isLPose(hand, L_POSE_KEEP)).toBe(referenceLPose(hand, L_POSE_KEEP));
        if (isLPose(hand, L_POSE_ENTER)) expect(isLPose(hand, L_POSE_KEEP)).toBe(true);
      }),
      RUNS,
    );
  });

  it('fists and flat hands fail the keep thresholds as well', () => {
    fc.assert(
      fc.property(fistOrFlatHand, (hand) => {
        expect(isLPose(hand, L_POSE_KEEP)).toBe(false);
      }),
      RUNS,
    );
  });
});

describe('L_Pose on realistic hand fixtures', () => {
  const A = 16 / 9;
  it('accepts an upright L, a mirrored hand, and tilts all the way round (aspect-corrected)', () => {
    for (const flip of [false, true]) {
      for (const angleDeg of [0, 20, -35, 45, 90, 135, 180, -90]) {
        expect(isLPose(poseHand({ cx: 0.5, cy: 0.6, flip, angleDeg, aspect: A }), L_POSE_ENTER, A)).toBe(true);
      }
    }
  });
  it('accepts one loosely bent finger at entry, and a half-curled one while keeping', () => {
    const oneStraight = poseHand({ cx: 0.5, cy: 0.6, aspect: A, fingers: ['curled', 'curled', 'straight'] });
    expect(isLPose(oneStraight, L_POSE_ENTER, A)).toBe(true);
    const twoHalf = poseHand({ cx: 0.5, cy: 0.6, aspect: A, fingers: ['curled', 'half', 'half'] });
    expect(isLPose(twoHalf, L_POSE_ENTER, A)).toBe(false);
    expect(isLPose(twoHalf, L_POSE_KEEP, A)).toBe(true);
  });
  it('a hand partly outside the frame (coordinates past 1) still classifies', () => {
    expect(isLPose(poseHand({ cx: 0.97, cy: 1.02, angleDeg: -20, aspect: A }), L_POSE_ENTER, A)).toBe(true);
  });
  it('rejects an open hand, a fist, and an index curled into the palm', () => {
    const open = poseHand({ cx: 0.5, cy: 0.6, aspect: A, fingers: ['straight', 'straight', 'straight'] });
    expect(isLPose(open, L_POSE_ENTER, A)).toBe(false);
    expect(isLPose(open, L_POSE_KEEP, A)).toBe(false);
    const fist = poseHand({ cx: 0.5, cy: 0.6, aspect: A, indexCurled: true });
    expect(isLPose(fist, L_POSE_KEEP, A)).toBe(false);
    const peace = poseHand({ cx: 0.5, cy: 0.6, aspect: A, fingers: ['straight', 'straight', 'curled'] });
    expect(isLPose(peace, L_POSE_ENTER, A)).toBe(false);
  });
});
