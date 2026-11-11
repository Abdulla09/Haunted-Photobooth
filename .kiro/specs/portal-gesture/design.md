# Design Document: Portal Gesture

## Overview

The Portal replaces the fist trigger, the full-screen Monster mode and the Shatter transition. The App always shows the plain mirrored feed. When the user holds both hands in an L shape for 300 ms, the four fingertips (thumb and index of each hand) define a quadrilateral. Inside it the App shows the live Spider-Verse comic render (`targets.grade`); outside it shows the plain feed. A thin glowing border with red / cyan misregistration outlines the quad. Dropping the frame closes the portal after a 200 ms grace period and a 150 ms shrink.

The design adds pure, injectable-time modules for every decision (L-pose, hold detection, corner geometry, smoothing, validation, lifecycle), so almost all requirements are tested with Vitest and fast-check without a GPU. The GPU part is a single new full-screen pass, `PortalCompositePass`, that writes the final image to the default framebuffer while the portal is active. The existing comic passes and their shaders stay unchanged, except that their `enabled()` checks drop the removed `frame.mode` field.

### Grounding in the current code

| Area | Current code | What changes |
|---|---|---|
| Hand tracking | `HandTracker` runs with `NUM_HANDS = 2`, publishes `hands` (tracker order) and `landmarks` (`primaryHandIndex`) | Nothing. The Portal reads `HandResult.hands`. |
| Scheduler | `InferenceScheduler.tick()` runs hands every tick, then at most one slot model (`pickSlot`); `tickInterval()` = clamp(1.5 × (handCostEma + max slot cost), 30, 100) ms; 3 consecutive failures disable a model | Nothing. Requirements 1.2, 1.3 and 1.7 already hold; see "Inference budget". |
| Gesture | `classify()` (fist / open palm), `GestureDetector.update(landmarks, nowMs, mode)` returns `trigger` / `return` | `classify.ts` deleted; new `framePose.ts`; `GestureDetector` rewritten for the Frame_Gesture. |
| Mode | `ModeController`, `TransitionDriver`, `ShatterDriver`, `SteppedClock` | Deleted. `PortalController` owns the only state. |
| Pipeline | `normal`, `comicScene`, `monster`, `transitioning` lists; comic scene gated by `frame.mode !== 'normal'` and `shouldRenderTwos` | `normal` (FeedPass) and `portal` (PortalCompositePass) lists; comic scene gated by the portal state. |
| Print offset | `filmFrame(twos).offset` in `filmMath.ts`, used by `ComicGradePass` as `uOffset` (red plate samples `vUv + o`, green / blue sample `vUv - o`) | `PortalCompositePass` calls the same `filmFrame(frame.twos)`. |
| Feed mapping | `feed.frag.glsl`: `texture(uVideo, vec2(1.0 - vUv.x, 1.0 - vUv.y))` over a full-canvas triangle; canvas size is derived from the video aspect | The composite shader uses the identical expression, so outside-portal pixels are bit-identical to FeedPass. |
| GL baseline | `GlState.begin` / `assertBaseline` (active texture must be `TEXTURE0`, blend equation `FUNC_ADD`, no scissor) | The composite pass binds units 0 and 1 and restores unit 0 as active, like `ShatterPass` does today. |
| UI | `Hints` (fist / palm icons, driven by `ModeController`), `DebugOverlay` (`Gesture`, `Mode` lines) | `Hints` shows one frame icon while closed; `DebugOverlay` shows L-pose count, Frame_Gesture and Portal state. |

### Key design decisions

1. **One composite pass replaces FeedPass while the portal is active.** The composite samples the video with the FeedPass expression and `targets.grade` with `texelFetch` at the same pixel. This gives pixel-exact Normal_Feed outside the portal (10.2) and costs one full-screen pass, the same as today's Normal mode.
2. **Pure core, thin shell.** `PortalController` takes `{ gestureActive, hands, nowMs }` and returns a `PortalView`. It reads no clock (9.8). All config values pass through `resolvePortalConfig()`, which clamps ranges and replaces non-finite values with defaults (4.4).
3. **Corner pipeline order is fixed:** extract → mirror → order → align (cyclic rotation, see decision 6) → smooth → validate. While the portal is closed the smoother is reset before every update, so the open decision uses raw corners and the first frame after opening returns raw corners (7.2, 7.6).
4. **Border in pixel units from a segment distance.** The shader computes the distance from the pixel centre to each of the four edge segments and takes the minimum. Segment distance is continuous through corners (11.1) and independent of quad size, scale and resolution (11.3).
5. **Point_In_Quad_Test lives in one GLSL include** (`src/shaders/point_in_quad.glsl`) with a line-for-line TypeScript transcription in `src/portal/geometry.ts`. A source-lock test compares the GLSL text to a canonical copy, so the two cannot drift silently (10.5).
6. **Cyclic alignment before smoothing (approved, Requirements 6.5 and 7.1).** The Corner_Orderer starts the cycle at the smallest-y point. For a level frame the two top corners have almost the same y, so tracking noise swaps which one is first and rotates all four positions by one. A per-position filter would then blend each corner toward its neighbour for ~100 ms and visibly cut the quad's corners. The design inserts the Cycle_Aligner `alignCycle(prevSmoothed, ordered)`, which picks the cyclic rotation (winding unchanged) closest to the previous smoothed quad. The smoother receives a Convex_Order quad whose positions are those of the rotated cycle, as 7.1 now states.

## Architecture

### Per-frame data flow

```mermaid
flowchart TD
  subgraph Inference["InferenceScheduler (unchanged, own timer)"]
    HT[HandTracker.detect<br/>NUM_HANDS = 2] --> HS[(handSlot<br/>HandResult.hands)]
  end

  subgraph Frame["App.frame(nowMs) on requestAnimationFrame"]
    HS --> SEL{hasHands and<br/>sample age ≤ 500 ms?}
    SEL -- yes --> HL[hands = HandResult.hands]
    SEL -- no --> HE[hands = empty]
    HL --> GD
    HE --> GD
    GD[GestureDetector.update hands, nowMs<br/>isLPose per hand, run-length hold ≥ FRAME_HOLD_MS] --> PC
    HL --> PC
    HE --> PC
    subgraph PCbox["PortalController.update"]
      PC[gestureActive?] -- yes --> EX[extractCorners<br/>lm 8 and 4 of each hand]
      EX --> MI[mirror x' = 1 - x]
      MI --> OR[orderCorners<br/>convex, CW on screen, first = min y]
      OR --> AL[alignCycle to previous smoothed quad]
      AL --> SM[CornerSmoother<br/>One Euro per coordinate]
      SM --> VA[validateQuad<br/>finite, area, aspect, convex]
      VA --> SMC[state machine<br/>closed / opening / open / closing]
      PC -- no --> SMC
    end
    SMC --> PV[PortalView state, scale, quad]
    PV --> FS[FrameState.portal]
    PV --> HI[Hints.setPortalState]
    FS --> PL[Pipeline.render]
    PL -- closed --> FEED[FeedPass → default FB]
    PL -- active --> CS{fresh render needed?<br/>new twos index, just opened,<br/>resize, background toggled}
    CS -- yes --> COMIC[ComicBackground, ComicFigure, SpiderMask → targets.monster<br/>ComicGrade → targets.grade]
    CS -- no --> HOLD[keep targets.grade]
    COMIC --> PCP
    HOLD --> PCP
    PCP[PortalCompositePass → default FB<br/>feed outside, grade inside, border] --> REC[Recorder.onFrame]
  end
```

Order inside `App.frame` (after this change):

1. Read `handSlot`, `maskSlot`; build the hand list (empty when `inference.hasHands` is false, no sample exists, or the sample is older than `HAND_STALE_MS`).
2. `gesture = gestures.update(hands, nowMs)`.
3. `view = portal.update({ gestureActive: gesture.active, hands, nowMs })`; `hints.setPortalState(view.state)`.
4. Mask upload, face smoothing, video upload (unchanged).
5. Build `FrameState` with `portal: view`; `pipeline.render(state)`; `GlState.assertBaseline(gl)`; `recorder.onFrame(nowMs)`.
6. `debug.update({ ..., lPoseCount: gesture.lPoseCount, frameGesture: gesture.active, portal: view.state })`.

Because the portal update runs before rendering, the frame in which the state becomes `closed` already renders with the Normal list (12.4), and the frame in which it becomes `opening` already runs the comic scene (12.7).

### Portal state machine

```mermaid
stateDiagram-v2
  [*] --> closed: start (scale 0, no close time)
  closed --> opening: gesture active AND quad valid AND cooldown elapsed
  opening --> open: nowMs ≥ animStart + ANIM (scale = 1)
  opening --> closing: failing run > GRACE
  open --> closing: failing run > GRACE
  closing --> closed: nowMs ≥ closeStart + ANIM (scale = 0, record close time, reset smoother)
  note right of opening
    good update: replace quad, clear failing run
    failing update: keep quad, start failing run if none
  end note
  note right of closing
    gestures ignored until closed (9.7)
  end note
```

"Good update" means `gestureActive` and the Quad_Validator accepted the smoothed quad. "Failing update" is any other update. The failing run starts at the `nowMs` of its first update and is cleared by the next good update (9.3, 9.4).

### Render lists

| Portal state | Comic scene (on twos) | Per-frame list | Default framebuffer content |
|---|---|---|---|
| closed | not run, `lastTwos` cleared | `[FeedPass]` | Normal_Feed (identical to today's Normal mode) |
| opening / open / closing | run when needed (see Pipeline) | `[PortalCompositePass]` | Feed outside, `targets.grade` inside, border |

## Components and Interfaces

All new TypeScript follows the existing style: explicit field assignments in constructors (no parameter properties, no enums, because of `erasableSyntaxOnly`), string-literal unions for states, `.ts` import suffixes in `src/passes`, and no unused locals or parameters (unused parameters are prefixed with `_` as in `FeedPass.resize`).

### File plan

| File | Status | Purpose |
|---|---|---|
| `src/gesture/framePose.ts` | new | `isLPose`, `countLPose` (Requirement 2) |
| `src/gesture/GestureDetector.ts` | rewritten | Frame_Gesture hold detector (Requirement 3) |
| `src/portal/portalConfig.ts` | new | `PortalParams`, `resolvePortalConfig` (range clamps) |
| `src/portal/geometry.ts` | new | `Vec2`, `Quad`, `extractCorners`, `mirror`, `toGl`, `fromGl`, `orderCorners`, `alignCycle`, `validateQuad`, `quadArea`, `centroid`, `scaleQuad`, `pointInQuad`, `pointInQuadGlslRef` |
| `src/portal/oneEuro.ts` | new | `OneEuroFilter`, `CornerSmoother` (Requirement 7) |
| `src/portal/PortalController.ts` | new | Lifecycle state machine (Requirements 4, 5.1, 5.2, 8.5 to 8.9, 9) |
| `src/passes/portalBorder.ts` | new | Border constants and TS reference of the border profile (`segmentDistance`, `quadEdgeDistance`, `borderAlpha`, `plateAlpha`) |
| `src/passes/PortalCompositePass.ts` | new | The composite RenderPass (Requirements 10, 11) |
| `src/shaders/portal_composite.frag.glsl` | new | Composite fragment shader |
| `src/shaders/point_in_quad.glsl` | new | Include snippet: `pointInQuad` and `segDist` |
| `src/passes/Pass.ts` | changed | `FrameState` fields removed / `portal` added |
| `src/passes/Pipeline.ts` | changed | Normal / portal lists, scheduling |
| `src/passes/ComicBackgroundPass.ts`, `ComicFigurePass.ts`, `ComicGradePass.ts`, `SpiderMaskPass.ts` | changed (`enabled()` only) | No `frame.mode` |
| `src/app/App.ts` | changed | Wiring, key handler, targets |
| `src/app/config.ts` | changed | Keys removed / added |
| `src/ui/Hints.ts` | changed | Frame icon, `hintKind` pure function |
| `src/ui/DebugOverlay.ts` | changed | New stats lines |
| Removed_Code (see Removal plan) | deleted | |

`src/portal/` is a new folder for pure portal logic. Only the RenderPass and its border math live in `src/passes/`, following the "each pass in its own file under src/passes/" rule.

### framePose.ts

```ts
import type { Landmark } from '../inference/HandTracker.ts';

/** Landmarks read by the classifier (Requirement 2.6). */
export const L_POSE_LANDMARKS = [0, 3, 4, 6, 8, 10, 12, 14, 16, 17, 18, 20] as const;

/**
 * L_Pose: index extended, middle / ring / pinky curled (tip vs PIP distance to
 * the wrist, 2D, strict), thumb extended (tip farther from the pinky MCP than
 * the IP). Returns false for < 21 landmarks or any non-finite x / y in
 * L_POSE_LANDMARKS. Never throws, never mutates.
 */
export function isLPose(landmarks: readonly Landmark[]): boolean;

/** Number of hands in the list that are in L_Pose (Debug_Overlay). */
export function countLPose(hands: readonly (readonly Landmark[])[]): number;
```

Algorithm: guard length and finiteness first, then `d(a, b) = Math.hypot(a.x - b.x, a.y - b.y)` and the three strict comparisons. Criterion 2.4 (fist or flat hand is never L) follows from (a) and (b): a curled index fails (a), an extended middle fails (b). No dependency on `classify`.

### GestureDetector.ts (rewrite)

```ts
export interface FrameGestureResult {
  /** Frame_Gesture active on this update. */
  readonly active: boolean;
  /** Hands in the list classified as L_Pose (0 to n), for the Debug_Overlay. */
  readonly lPoseCount: number;
}

export class GestureDetector {
  private readonly holdMs: number;
  /** nowMs of the first update in the current run of two-L_Pose updates, or null. */
  private runStartMs: number | null = null;
  private lastNowMs = -Infinity;

  constructor(holdMs: number = resolvePortalConfig().frameHoldMs);
  update(hands: readonly (readonly Landmark[])[], nowMs: number): FrameGestureResult;
}
```

Update rule:

```
lCount = countLPose(hands)
twoL = hands.length === 2 && lCount === 2
backwards = nowMs < lastNowMs   (also true for NaN nowMs)
lastNowMs = nowMs
if backwards: runStartMs = twoL ? nowMs : null; return { active: false, lPoseCount: lCount }
if !twoL:     runStartMs = null;                return { active: false, ... }
if runStartMs === null: runStartMs = nowMs
return { active: nowMs - runStartMs >= holdMs, ... }
```

Hold rule (3.1, 3.3, 3.9): the hold is measured from the first update of the current run of two-L_Pose updates, which is the reference model of 3.9. A failing update clears the run; it does not start the clock at the failing update's time. A backwards-time update that does show two L_Poses restarts the clock at its own `nowMs` and reports inactive (3.3). Once active, the result stays active on every following two-L_Pose update with no latch (3.2). There are no events and no `rearm()` (3.6).

### portalConfig.ts

```ts
export interface OneEuroParams {
  readonly minCutoffHz: number;
  readonly beta: number;
  readonly dCutoffHz: number;
}

export interface PortalParams {
  readonly frameHoldMs: number;      // [100, 1000], default 300
  readonly closeCooldownMs: number;  // [0, 2000],  default 300
  readonly minArea: number;          // [0.001, 0.25], default 0.02
  readonly minAspect: number;        // [0.05, 1.0], default 0.25
  readonly graceMs: number;          // [0, 1000],  default 200
  readonly animMs: number;           // [1, 1000],  default 150
  readonly smooth: OneEuroParams;
}

/** The CONFIG keys read here, typed as plain numbers so tests can pass any value. */
export type PortalConfigSource = { readonly [K in PortalConfigKey]: number };

/** Clamp to [min, max]; non-finite values use the default (4.4). */
export function resolveNumber(value: number, min: number, max: number, fallback: number): number;
export function resolvePortalConfig(src?: PortalConfigSource): PortalParams; // default: CONFIG
```

The same clamp-or-default rule applies to every portal key. Ranges not stated in the requirements (grace, animation, One Euro) are design choices; `animMs` has a lower bound of 1 to avoid division by zero.

### geometry.ts

```ts
export interface Vec2 { readonly x: number; readonly y: number }
export type Quad = readonly [Vec2, Vec2, Vec2, Vec2];
export type QuadRejection = 'non-finite' | 'area' | 'aspect' | 'not-convex';
export type QuadCheck = { readonly ok: true; readonly quad: Quad } | { readonly ok: false; readonly reason: QuadRejection };

export const INDEX_TIP = 8;
export const THUMB_TIP = 4;

/** [hand0 index tip, hand0 thumb tip, hand1 index tip, hand1 thumb tip], x / y only (5.1). Requires 2 hands with ≥ 21 landmarks. */
export function extractCorners(hands: readonly (readonly Landmark[])[]): Quad | null;
/** Mirror_Transform: (1 - x, y), no clamping (5.2). */
export function mirror(p: Vec2): Vec2;
/** Screen_Space → GL_Space pixels: (x·w, (1 - y)·h) (5.4). */
export function toGl(p: Vec2, size: { w: number; h: number }): Vec2;
/** GL_Space pixels → Screen_Space: (x / w, 1 - y / h). */
export function fromGl(p: Vec2, size: { w: number; h: number }): Vec2;

/** Twice the signed shoelace area. Positive = clockwise on screen in Screen_Space (y down). */
export function signedArea2(q: Quad): number;
export function quadArea(q: Quad): number;          // |signedArea2| / 2
export function centroid(q: Quad): Vec2;            // mean of the four corners, fixed summation order
export function scaleQuad(q: Quad, s: number): Quad; // c + s·(p − c)

/** Requirement 6: permutation in Convex_Order, positive area, first = min y then min x. */
export function orderCorners(points: readonly Vec2[]): Quad;
/** The cyclic rotation of `next` (winding kept) with the least summed squared distance to `prev`; `next` when prev is null. Ties keep rotation 0. */
export function alignCycle(prev: Quad | null, next: Quad): Quad;
/** Requirement 8. Returns the same Quad object on success. */
export function validateQuad(q: Quad, minArea: number, minAspect: number): QuadCheck;

/** Point_In_Quad_Test (10.4), double precision. False for zero or non-finite area. */
export function pointInQuad(p: Vec2, q: Quad): boolean;
/** Line-for-line transcription of point_in_quad.glsl; `f` rounds each intermediate (identity = double, Math.fround = highp float). */
export function pointInQuadGlslRef(p: Vec2, q: Quad, f?: (v: number) => number): boolean;
```

**orderCorners algorithm** (deterministic for every permutation, never throws):

1. Copy the four points and sort them with a total comparator on `(y, x)`: NaN sorts last, `-0` before `+0`, otherwise numeric. This canonical order is the same for every permutation of the input (6.4), including ties, because points that compare equal under the total order are bit-identical.
2. `c` = centroid of the canonical list (fixed summation order, so `c` is bit-identical across permutations).
3. Sort the canonical list by `atan2(p.y − c.y, p.x − c.x)` ascending (NaN treated as `+Infinity`), ties by canonical index. In Screen_Space (y down) ascending angle is clockwise on screen, which gives a positive shoelace sum for convex input (6.1, 6.2).
4. Rotate the cycle so the canonical first point (smallest y, then smallest x) is first.

Each output point is the input object, so coordinates are bit-identical (6.3). Inputs that are not in convex position or not finite still produce a permutation (6.6, 6.7); the validator rejects them.

**validateQuad** checks, in order: any non-finite coordinate → `non-finite` (8.4, no further checks); `quadArea < minArea` → `area`; `minSide / maxSide < minAspect` → `aspect`; any of the four turn cross products `cross(q[i+1] − q[i], q[i+2] − q[i+1])` is zero or differs in sign from the others, or either pair of opposite edges intersects (closed-segment test) → `not-convex`. On success returns `{ ok: true, quad: q }` with the same object (8.8).

**pointInQuad** (shared formula with the GLSL include):

```
s = sign((q2 − q0) × (q3 − q1))           // winding normaliser (diagonal cross product), 0 → outside
inside = ∀ i: s · ((b.x − a.x)(p.y − a.y) − (b.y − a.y)(p.x − a.x)) ≥ 0,  a = q[i], b = q[i+1 mod 4]
```

Points on an edge count as inside, and both windings give the same result (10.4). In GL_Space the y axis flips, which reverses the winding; the normaliser handles it.

### oneEuro.ts

```ts
export class OneEuroFilter {
  constructor(params: OneEuroParams);
  /** First call returns x. Later: dx̂ low-passed at dCutoff, cutoff = minCutoff + beta·|dx̂|, x̂ = prev + a·(x − prev), clamped to [min(prev, x), max(prev, x)]. */
  filter(x: number, dtSec: number): number;
  reset(): void;
  get initialised(): boolean;
}

export class CornerSmoother {
  constructor(params: OneEuroParams);
  /** Requirement 7. 8 filters (4 corners × x, y). */
  update(corners: Quad, nowMs: number): Quad;
  reset(): void;
  /** Last returned output from an accepted update, or null after reset. */
  get last(): Quad | null;
}
```

Smoothing factor `a(dt, fc) = 1 / (1 + 1 / (2π · fc · dt))`, always in (0, 1] for finite positive `dt`. Writing the step as `prev + a·(x − prev)` makes a constant input an exact fixed point (7.3), and the explicit clamp guarantees no overshoot even with rounding (7.4).

`CornerSmoother.update` rules:

- Any non-finite input coordinate: return the input, state unchanged (7.8).
- No state yet (first update after construction or reset): store the input as state, record `nowMs`, return the input (7.2).
- `nowMs` ≤ last accepted `nowMs` or `nowMs` non-finite: return `last`, state unchanged (7.7).
- Otherwise filter each of the 8 coordinates with `dtSec = (nowMs − lastNowMs) / 1000`.

Default parameters (`CONFIG`): `minCutoffHz = 1.0`, `beta = 5.0` (Screen_Space units per second, so 1 screen-width/s of hand motion raises the cutoff by 5 Hz), `dCutoffHz = 1.0`. Check against 7.5: at 30 Hz, `a(1/30, 1 Hz) ≈ 0.173`; the noise-driven derivative (≈0.04 units/s after its own low-pass) raises the cutoff to ≈1.2 Hz, `a ≈ 0.20`. An EMA with factor `a` on white noise has output/input variance ratio `a / (2 − a) ≈ 0.11`, so the standard deviation ratio is ≈0.33, below the 0.5 limit. The property test confirms it with the real filter.

### PortalController.ts

```ts
export type PortalState = 'closed' | 'opening' | 'open' | 'closing';

export interface PortalView {
  readonly state: PortalState;
  /** Portal_Scale in [0, 1]. */
  readonly scale: number;
  /** Last accepted Portal_Quad in Screen_Space (unscaled), null until the first open. */
  readonly quad: Quad | null;
}

export interface PortalInput {
  readonly gestureActive: boolean;
  readonly hands: readonly (readonly Landmark[])[];
  readonly nowMs: number;
}

export class PortalController {
  constructor(params: PortalParams = resolvePortalConfig());
  update(input: PortalInput): PortalView;
  get view(): PortalView;
  /** nowMs of the last close, or null (4.3, 4.6). */
  get closeTimeMs(): number | null;
}
```

Internal fields: `state`, `scale`, `quad`, `animStartMs`, `closeFromScale`, `failStartMs: number | null`, `closeTimeMs: number | null`, `lastNowMs`, `smoother: CornerSmoother`.

```
update({ gestureActive, hands, nowMs }):
  if !isFinite(nowMs) or nowMs < lastNowMs: return view            // 9.9: dt = 0, nothing changes
  lastNowMs = nowMs

  candidate = null
  if gestureActive:
    raw = extractCorners(hands)                                   // null if not 2 hands of 21
    if raw:
      ordered  = orderCorners(raw.map(mirror))
      if state === 'closed': smoother.reset()                     // raw corners while closed
      aligned  = alignCycle(smoother.last, ordered)
      smoothed = smoother.update(aligned, nowMs)
      check    = validateQuad(smoothed, minArea, minAspect)
      if check.ok: candidate = check.quad
  good = candidate !== null

  switch state:
    closed:
      cooldownOk = closeTimeMs === null or nowMs − closeTimeMs ≥ closeCooldownMs
      if good and cooldownOk: state = opening; scale = 0; animStartMs = nowMs; quad = candidate; failStartMs = null
      else: scale = 0                                             // 4.2: rejected corners never stored
    opening, open:
      if good: quad = candidate; failStartMs = null               // 9.2, 9.4
      else:
        failStartMs ??= nowMs                                     // 9.3, 8.6
        if nowMs − failStartMs > graceMs:                         // 9.5
          state = closing; animStartMs = nowMs; closeFromScale = scale
      if state === opening:
        t = min(1, (nowMs − animStartMs) / animMs); scale = easeOut(t)   // 9.1
        if t ≥ 1: scale = 1; state = open
    closing:                                                      // 9.7: inputs ignored
      t = min(1, (nowMs − animStartMs) / animMs)
      scale = closeFromScale · (1 − easeOut(t))
      if t ≥ 1: scale = 0; state = closed; closeTimeMs = nowMs; smoother.reset(); failStartMs = null   // 9.6, 4.3, 7.6
  return view
```

`easeOut(t) = 1 − (1 − t)²`, monotonic on [0, 1] with `easeOut(0) = 0` and `easeOut(1) = 1` exactly, so 9.1 and 9.5 hit the end values exactly. In the closing branch the state change happens after the scale update, so a close that ends on this update records this `nowMs` and the next update evaluates the cooldown (4.3, 4.5). With `closeCooldownMs = 0` the earliest reopen is the next update.

When the closing branch ends while the gesture is still held and valid, the next update finds `state === closed`, resets the smoother, and reopens as soon as the cooldown has passed. The Frame_Gesture hold does not restart, because the GestureDetector is independent of the portal state (4.5).

The hand model becoming unavailable needs no special code: the App passes an empty hand list, the GestureDetector reports inactive, and the controller follows the normal grace and close path (4.7).

### portalBorder.ts

```ts
/** Core half width: total core width 3 px (11.2). */
export const BORDER_CORE_HALF_PX = 1.5;
/** Glow reach beyond the core boundary (11.4: ≤ 8 px, chosen so plate copies stay inside the 8 px band). */
export const BORDER_GLOW_PX = 6;

/** Distance from p to segment ab (degenerate segment = distance to a). */
export function segmentDistance(p: Vec2, a: Vec2, b: Vec2): number;
/** Minimum segment distance to the four edges of q. */
export function quadEdgeDistance(p: Vec2, q: Quad): number;
/** Main border opacity at edge distance d: 1 for d ≤ core half, then (1 − t)² for t = (d − core half) / glow, 0 beyond. */
export function borderAlpha(d: number): number;
/** Plate copy opacity (core only, 1 px antialiased edge): 1 − smoothstep(coreHalf, coreHalf + 1, d). */
export function plateAlpha(d: number): number;
/** Corner uniforms for the composite: toGl(scaleQuad(view.quad, view.scale), size), or null when quad is null or scale is 0 (10.3). */
export function portalGlCorners(view: PortalView, size: { w: number; h: number }): Quad | null;
```

`portalBorder.ts` has no GL or shader imports, so its functions run in Vitest under Node. `PortalCompositePass.render` calls `portalGlCorners` for its uniforms, so the tested function is the one used at runtime.

Reach check for 11.4: the farthest a non-zero contribution reaches is the plate copy edge, `1.5 + 1 + 1.6 = 4.1 px`, and the glow, `1.5 + 6 = 7.5 px`. Both are inside `1.5 + 8 = 9.5 px`. The offset copies use only the core profile, so the glow is never shifted.

### PortalCompositePass.ts and portal_composite.frag.glsl

```ts
export class PortalCompositePass implements RenderPass {
  readonly name = 'portal-composite';
  init(ctx: GlContext): void;   // Program(fullscreen.vert, withIncludes(portal_composite.frag, point_in_quad.glsl)), Quad
  enabled(frame: FrameState): boolean;   // frame.portal.state !== 'closed'
  render(frame: FrameState): void;
  resize(_w: number, _h: number): void;
  dispose(): void;
}
```

`render`:

1. `q = frame.portal.quad`, `s = frame.portal.scale`. If `q` is null, `s` is treated as 0.
2. `gl = toGl` of each corner of `scaleQuad(q, s)` with `frame.size` (10.3, 5.4). `frame.size` is the canvas size for the current frame, set by `ensureCanvasSize` before rendering, so the first frame after a resize already uses the new size.
3. `film = filmFrame(frame.twos)` (cached per `twos`, as in ComicGradePass) for `uOffset` (11.5).
4. `GlState.begin(gl, null, 'off', frame.size)`; bind `frame.textures.video` on unit 0 (`uVideo`), `frame.targets.grade.tex` on unit 1 (`uGrade`); set `uQ0`..`uQ3`, `uScale`, `uOffset`, `uRed` = `SPIDER_VEC3.red`, `uCyan` = `SPIDER_VEC3.cyan`, `uWhite` = `SPIDER_VEC3.white`; draw the full-screen triangle.
5. Unbind unit 1, `activeTexture(TEXTURE0)`, unbind unit 0, so `assertBaseline` stays quiet.

Shader outline (`portal_composite.frag.glsl`, GL_Space px, y up):

```glsl
#version 300 es
precision highp float;
// point_in_quad.glsl is inserted here by withIncludes: pointInQuad(p, q0..q3), segDist(p, a, b)
uniform sampler2D uVideo;   // camera, top row first (as FeedPass)
uniform sampler2D uGrade;   // targets.grade (Monster_Render), canvas size
uniform vec2 uQ0, uQ1, uQ2, uQ3; // scaled Portal_Quad, GL_Space px
uniform float uScale;       // Portal_Scale
uniform vec2 uOffset;       // filmFrame(twos).offset, px (red plate; cyan = −offset)
uniform vec3 uRed, uCyan, uWhite;
in vec2 vUv;
out vec4 outColor;

const float CORE_HALF = 1.5;
const float GLOW = 6.0;

float edgeDist(vec2 p) { return min(min(segDist(p, uQ0, uQ1), segDist(p, uQ1, uQ2)),
                                    min(segDist(p, uQ2, uQ3), segDist(p, uQ3, uQ0))); }
float borderA(float d) { float t = clamp((d - CORE_HALF) / GLOW, 0.0, 1.0); return (1.0 - t) * (1.0 - t); }
float plateA(float d)  { return 1.0 - smoothstep(CORE_HALF, CORE_HALF + 1.0, d); }

void main() {
  vec3 col = texture(uVideo, vec2(1.0 - vUv.x, 1.0 - vUv.y)).rgb;  // identical to feed.frag.glsl
  if (uScale > 0.0) {
    vec2 p = gl_FragCoord.xy;                                       // pixel centre
    if (pointInQuad(p, uQ0, uQ1, uQ2, uQ3)) col = texelFetch(uGrade, ivec2(p), 0).rgb;
    float d = edgeDist(p);
    col = mix(col, uWhite, borderA(d) * step(CORE_HALF, d));        // glow under the plates
    col = mix(col, uCyan, plateA(edgeDist(p - uOffset)));           // cyan plate (as grade's g/b at vUv − o)
    col = mix(col, uRed,  plateA(edgeDist(p + uOffset)));           // red plate (as grade's r at vUv + o)
    col = mix(col, uWhite, step(d, CORE_HALF));                      // white core on top
  }
  outColor = vec4(col, 1.0);
}
```

Notes:

- The plate copies use the same sign convention as `comic_grade.frag.glsl`: the red channel there reads `vUv + o`, so red edges appear displaced by `−o`; the red border copy is evaluated at `p + uOffset`, which displaces it the same way. Fringes on the border and inside the comic image point the same direction. The copies are `2·|offset| ≤ 3.2 px` apart because `filmFrame` bounds `|offset| ≤ PRINT_OFFSET_PX + PRINT_JITTER_PX = 1.6 px`, and they change only when `frame.twos` changes (11.5).
- Layering is glow, cyan, red, white core, all after the inside / outside choice, so the border covers both sides (11.6).
- `uScale == 0` (opening start, closing end) outputs the pure feed with no border (10.8, 11.7). With `uScale > 0` the quad has positive area because the validator guaranteed a non-degenerate quad.
- `texelFetch` reads `targets.grade` at the same integer pixel with no filtering, offset or flip (10.2). Both are created at `frame.size`.
- Corners outside the canvas need no special handling: only on-canvas fragments run (10.9).
- The pass draws no glyphs and has no text uniforms (11.8, 14.5).

`point_in_quad.glsl`:

```glsl
// Point_In_Quad_Test, mirrored by geometry.ts pointInQuadGlslRef. Keep both in sync (source-lock test).
float pqCross(vec2 a, vec2 b, vec2 p) { return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x); }
bool pointInQuad(vec2 p, vec2 q0, vec2 q1, vec2 q2, vec2 q3) {
  // Twice the signed area as the diagonal cross product: translation-invariant, so small
  // quads far from the origin keep their sign in float (no shoelace cancellation).
  float area2 = (q2.x - q0.x) * (q3.y - q1.y) - (q2.y - q0.y) * (q3.x - q1.x);
  if (area2 == 0.0) return false;
  float s = sign(area2);
  return s * pqCross(q0, q1, p) >= 0.0 && s * pqCross(q1, q2, p) >= 0.0
      && s * pqCross(q2, q3, p) >= 0.0 && s * pqCross(q3, q0, p) >= 0.0;
}
float segDist(vec2 p, vec2 a, vec2 b) {
  vec2 ab = b - a;
  float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
  return length(p - a - t * ab);
}
```

### Pipeline changes

```ts
/** Injectable for tests (spy passes); defaults to the real pass instances. */
export interface PipelinePasses {
  feed: RenderPass; background: RenderPass; figure: RenderPass; mask: RenderPass; grade: RenderPass; composite: RenderPass;
}

export class Pipeline {
  constructor(passes: PipelinePasses = defaultPasses());
  readonly normal: RenderPass[];      // [FeedPass(() => null)]
  readonly comicScene: RenderPass[];  // [background, figure, mask, grade] (unchanged instances and order)
  readonly portal: RenderPass[];      // [PortalCompositePass]
  private readonly all: RenderPass[];
  private lastTwos: number | null = null;
  private wasActive = false;
  private lastBackgroundEffect: boolean | null = null;

  render(frame: FrameState): void {
    if (frame.backgroundEffect !== this.lastBackgroundEffect) {
      this.lastBackgroundEffect = frame.backgroundEffect;
      this.lastTwos = null;                         // 12.2, 13.9
    }
    const active = frame.portal.state !== 'closed';
    if (!active) {
      this.wasActive = false;
      this.lastTwos = null;                         // nothing held across sessions (12.7)
      run(this.normal, frame);                      // 10.7, 12.4
      return;
    }
    if (!this.wasActive) { this.wasActive = true; this.lastTwos = null; }   // fresh render on open (12.7)
    if (shouldRenderTwos(this.lastTwos, frame.nowMs)) {
      this.lastTwos = twosIndex(frame.nowMs);
      run(this.comicScene, frame);                  // each pass gated by its own enabled() (12.9)
    }
    run(this.portal, frame);                        // every display frame, after the comic scene (12.3)
  }
  resize(w, h) { this.lastTwos = null; ... }        // unchanged
}
```

Removed: `monster`, `transitioning`, `listFor`, `beginShatter`, `shatter`, `lastMode`, the second `FeedPass`, the `Mode` and `generateWedges` imports (15.4).

Comic pass `enabled()` after the change (12.9): `ComicBackgroundPass`, `ComicFigurePass`, `ComicGradePass` return `true` (with the parameter renamed `_frame`); `SpiderMaskPass` returns `this.ready && frame.face.valid`.

### App changes

- Fields removed: `driver`, `mode`, `clock`, `gestureClass`; `targets` becomes `{ monster: Target; grade: Target }`; `ensureCanvasSize` and `dispose` stop creating and deleting `targets.normal`.
- Fields added: `portal = new PortalController()`, `lastGesture: FrameGestureResult`.
- `hints = new Hints(byId('hint'))`; the `mode.onChange` / `beginShatter` block in `start()` is removed.
- `handleKey`: the Space branch is removed, so Space falls through untouched and is not `preventDefault()`-ed (15.3). The D and B branches are unchanged.
- Frame loop as in "Per-frame data flow". The hand list:

```ts
// src/gesture/GestureDetector.ts (exported, pure)
export const NO_HANDS: readonly (readonly Landmark[])[] = Object.freeze([]);
export function selectHands(
  sample: HandResult | undefined, nowMs: number, available: boolean, staleMs: number,
): readonly (readonly Landmark[])[] {
  return available && sample !== undefined && nowMs - sample.timestampMs <= staleMs ? sample.hands : NO_HANDS;
}

// App.frame
const hands = selectHands(hand.value, nowMs, this.inference?.hasHands ?? false, HAND_STALE_MS)
```

Checking `hasHands` makes the portal close within grace + animation when the model is disabled after three failures, instead of waiting for the 500 ms stale timeout (4.7).

### Inference budget

No scheduler change is needed. The current code already:

- runs `runHands` first in every tick when the video has a frame (1.2), with `numHands: 2` in `HandTracker.load`;
- sets the period to `clamp(1.5 × (handCostEma + max(segCostEma, faceCostEma)), 30, 100)` ms (1.3); `handCostEma` already measures the two-hand cost because tracking always runs with up to two hands;
- disables hands after 3 consecutive throws, stops calling `runHands`, calls `onModelUnavailable('hands')` and keeps the other models running (1.7).

At a typical 6 to 9 ms for two-hand tracking and 8 to 12 ms for the slot model on an integrated GPU, `1.5 × 20 = 30 ms`, so the tick stays at the 30 ms floor (≈33 Hz, above the 20 Hz floor of 1.5). If the hand tracking rate drops below 20 Hz on the target laptop, the first lever is the existing `HAND_INPUT_WIDTH` (320 px), not a scheduler redesign. Requirements 1.4 and 1.5 are verified manually (see Testing Strategy).

### Hints changes

```ts
export const HINT_FRAME = 'Make a frame with both hands to open the portal';  // screen-reader only
export type HintKind = 'frame' | 'none';
/** 14.6: frame icon only while closed and no full-screen screen is visible. */
export function hintKind(portal: PortalState, screenVisible: boolean): HintKind;

export class Hints {
  constructor(el: HTMLElement);
  setPortalState(state: PortalState): void;   // re-renders only when the kind changes
  setScreenVisible(visible: boolean): void;
}
```

The icon is one SVG with the existing `hint-icon` class and pulse animation: two L shapes (thumb and index bars) at opposite corners forming a rectangle. `HINT_FIST`, `HINT_PALM`, `FIST_SVG`, `PALM_SVG` and the `hint-fist` / `hint-palm` toggling are removed (15.9). `style.css` has no `hint-fist` / `hint-palm` rules, so it needs no change. The element stays outside the Output_Canvas and is never recorded.

### DebugOverlay changes

`DebugFrame` drops `gesture` and `mode` and adds:

```ts
lPoseCount: number;     // hands in L_Pose (0 to 2)
frameGesture: boolean;
portal: PortalState;
```

`writeStats` uses a new exported pure function `formatStats(fps, f)` and replaces the `Gesture` and `Mode` lines with `L-pose ${lPoseCount}`, `Frame ${frameGesture ? 'on' : 'off'}`, `Portal ${portal}`. Imports of `GestureClass` and `ModeState` are removed (15.10). The hand skeleton, head, face axes and mask drawing stay unchanged (14.7).

### Removal plan

The removals are entangled through `FrameState.mode`, so the work is split into steps that each end with `npm run build` and `npm test` green.

1. **Add pure modules and tests** (no existing file touched except `config.ts` additions): `framePose.ts`, `src/portal/*`, `portalBorder.ts` and their tests. Unused exports are allowed by `noUnusedLocals`, so the build stays green.
2. **Add the pass and shaders, not yet wired:** `PortalCompositePass.ts`, `portal_composite.frag.glsl`, `point_in_quad.glsl`, and the source-lock test.
3. **Switch over in one step** (these edits only compile together):
   - `Pass.ts`: remove `Mode`, `TransitionSnapshot`, `mode`, `burstStartMs`, `transition`, `step`, `stepTimeSec`, `targets.normal`; add `portal: PortalView`.
   - `Pipeline.ts` rewrite; comic passes' `enabled()`.
   - `GestureDetector.ts` rewrite and new `GestureDetector.test.ts` (old fist / palm tests replaced).
   - `Hints.ts`, `DebugOverlay.ts`, `App.ts`.
   - Delete `src/passes/ShatterPass.ts`, `src/passes/PresentPass.ts`, `src/shaders/shatter.frag.glsl`, `src/shaders/present.frag.glsl`, `src/shatter/ShatterDriver.ts`, `src/shatter/timeline.ts`, `src/shatter/wedges.ts`, `src/shatter/wedges.test.ts`, `src/mode/ModeController.ts`, `src/mode/ModeController.test.ts`, `src/mode/TransitionDriver.ts`, `src/app/SteppedClock.ts`, `src/gesture/classify.ts`, `src/gesture/classify.test.ts`, and the then-empty `src/shatter/` and `src/mode/` folders.
   - `config.ts`: remove `FIST_HOLD_MS`, `OPEN_PALM_HOLD_MS`, `TRIGGER_COOLDOWN_MS`, `RETURN_COOLDOWN_MS`, `STEP_RATE`, `SHATTER_CRACK_MS`, `SHATTER_SEPARATE_MS`.
4. **Clean comments and verify:** rewrite the `Pipeline` class comment (it names `PresentPass`), and run the 15.12 case-sensitive search over `src/` until it finds zero matches. Then `npm run build` and `npm test`.

Kept on purpose: `src/app/rng.ts` (used by `filmMath.ts`), `src/shaders/fullscreen.vert.glsl`, `src/gesture/primaryHand.ts` and its test, `HandTracker`.

## Data Models

### FrameState (after)

```ts
export interface FrameState {
  gl: WebGL2RenderingContext;
  nowMs: number;
  twos: number;
  backgroundEffect: boolean;
  size: { w: number; h: number };
  textures: { video: WebGLTexture; mask: WebGLTexture };
  maskVersion: number;
  personCenter: { x: number; y: number };
  head: { valid: boolean; x: number; y: number; size: number; roll: number; yaw: number; jaw: number };
  face: FaceState;
  hasSegmenter: boolean;
  /** Portal state for this display frame (Screen_Space quad, unscaled). */
  portal: PortalView;
  targets: { monster: Target; grade: Target };
}
```

No new render target is needed: the composite reads `targets.grade` and writes the default framebuffer.

### CONFIG (after)

| Key | Default | Accepted range | Used by |
|---|---|---|---|
| `RECORD_DURATION_MS` | 5000 | unchanged | Recorder |
| `MAX_CANVAS_WIDTH` | 1280 | unchanged | App |
| `MASK_SIZE` | 256 | unchanged | App, InferenceScheduler |
| `FRAME_HOLD_MS` | 300 | 100 to 1000 | GestureDetector |
| `PORTAL_CLOSE_COOLDOWN_MS` | 300 | 0 to 2000 | PortalController |
| `PORTAL_MIN_AREA` | 0.02 | 0.001 to 0.25 | validateQuad |
| `PORTAL_MIN_ASPECT` | 0.25 | 0.05 to 1.0 | validateQuad |
| `PORTAL_GRACE_MS` | 200 | 0 to 1000 | PortalController |
| `PORTAL_ANIM_MS` | 150 | 1 to 1000 | PortalController |
| `PORTAL_SMOOTH_MIN_CUTOFF_HZ` | 1.0 | 0.01 to 30 | CornerSmoother |
| `PORTAL_SMOOTH_BETA` | 5.0 | 0 to 1000 | CornerSmoother |
| `PORTAL_SMOOTH_D_CUTOFF_HZ` | 1.0 | 0.01 to 30 | CornerSmoother |

`CONFIG` stays `as const`; `resolvePortalConfig` reads it through `PortalConfigSource`, which widens the literal types to `number` so tests can pass out-of-range and non-finite values.

### Coordinate spaces

| Space | Origin, axes | Range | Produced by |
|---|---|---|---|
| Landmark (unmirrored) | top-left, x right, y down | [0, 1] nominal, may exceed | HandLandmarker |
| Screen_Space | top-left of the mirrored display, x right, y down | [0, 1] nominal | `mirror` |
| GL_Space | bottom-left of the canvas, x right, y up, pixels | [0, w] × [0, h] | `toGl` |

Because the canvas size is derived from the video aspect (`h = round(w · vh / vw)`) and FeedPass stretches the full video over the full canvas, a Screen_Space point `(xs, ys)` is drawn by FeedPass at `vUv = (xs, 1 − ys)`, which is exactly `toGl`. The mapping is exact, not approximate, which satisfies 5.4 and 5.5 with zero error.

### Portal session record (internal to PortalController)

| Field | Type | Meaning |
|---|---|---|
| `state` | `PortalState` | lifecycle state |
| `scale` | number | Portal_Scale |
| `quad` | `Quad \| null` | last accepted quad |
| `animStartMs` | number | start of the current opening or closing animation |
| `closeFromScale` | number | scale when closing started |
| `failStartMs` | `number \| null` | start of the current failing run (grace) |
| `closeTimeMs` | `number \| null` | last close, for the cooldown |
| `lastNowMs` | number | for 9.9 |

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Reflection on redundancy: criteria 2.1, 2.2, 2.3, 2.4 and 2.5 are combined into one model-based check, because the reference predicate already implies that fists and flat hands are rejected. Criteria 3.1, 3.2, 3.8 and 3.9 form one run-length model check. Criteria 8.1 to 8.4 and 8.8 form one validator model check. The Portal_Controller criteria are grouped by invariant (cooldown, quad provenance, scale, grace timing, determinism) instead of one check per criterion, so each check covers something the others do not. Pipeline scheduling criteria (10.7, 12.2, 12.3, 12.4, 12.7, 13.9) share one spy-pass check. Criteria that depend on MediaPipe, the GPU, the Recorder or the network are covered by integration and manual checks in the Testing Strategy.

### Property 1: L_Pose matches the reference predicate

*For any* landmark array (length 0 to 25, with coordinates that may be NaN or infinite, including hands built as fists, flat hands, L poses and hands with exactly tied distances), `isLPose` returns true if and only if the array has at least 21 landmarks, all x and y values of landmarks 0, 3, 4, 6, 8, 10, 12, 14, 16, 17, 18 and 20 are finite, and conditions (a), (b) and (c) of 2.1 hold with strict inequalities on 2D distances; it never throws.

**Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5**

### Property 2: L_Pose reads only its landmarks and is pure

*For any* hand and any perturbation of the z values, of landmarks 1, 2, 5, 7, 9, 11, 13, 15 and 19, and of any entries beyond index 20, `isLPose` returns the same result before and after the perturbation, returns the same result on repeated calls, and leaves the input array deep-equal to its original value.

**Validates: Requirements 2.6**

### Property 3: Frame_Gesture matches the run-length model

*For any* sequence of hand lists (0 to 3 hands, each L or not L) with non-decreasing `nowMs` steps that include 0, `FRAME_HOLD_MS − 1` and `FRAME_HOLD_MS`, the GestureDetector reports active on exactly the updates where the hand list has two L_Pose hands and the current run of consecutive two-L_Pose updates started at least `FRAME_HOLD_MS` before the update's `nowMs`.

**Validates: Requirements 3.1, 3.2, 3.8, 3.9**

### Property 4: Config resolution clamps and defaults

*For any* double `v` (including NaN and ±Infinity) and any portal key with range [min, max] and default d, `resolveNumber(v, min, max, d)` returns d when `v` is not finite, `v` when min ≤ v ≤ max, and the nearest bound otherwise; `resolvePortalConfig` applies this to every portal key.

**Validates: Requirements 4.4, 3.7**

### Property 5: Corner extraction and mirroring

*For any* two hands of at least 21 landmarks with arbitrary finite coordinates (including values outside [0, 1]), `extractCorners` followed by `mirror` returns the four points (1 − x, y) of landmarks 8 and 4 of hand 0 and hand 1 in that order, unclamped and independent of z.

**Validates: Requirements 5.1, 5.2**

### Property 6: Mirror is an involution

*For any* point with finite coordinates in [0, 1] × [0, 1], `mirror(mirror(p))` equals p within 1e-12 on each coordinate.

**Validates: Requirements 5.3**

### Property 7: Screen_Space and GL_Space round trip

*For any* Screen_Space point in [0, 1] × [0, 1] and any canvas size from 1 × 1 to 4096 × 4096, `fromGl(toGl(p, size), size)` equals p within 1e-6 per coordinate, and `toGl(p, size)` equals `(p.x · w, (1 − p.y) · h)`, the pixel where FeedPass's `vUv = (p.x, 1 − p.y)` lands.

**Validates: Requirements 5.4, 5.5, 5.6**

### Property 8: Corner ordering preserves the input

*For any* four points (random, convex, collinear, coincident, interior, or containing NaN / ±Infinity / −0), `orderCorners` does not throw, returns a new array that is a permutation of the input objects with bit-identical coordinates (compared with `Object.is`), and leaves the input array and points unchanged.

**Validates: Requirements 6.3, 6.6, 6.7**

### Property 9: Corner ordering is confluent

*For any* four points and any permutation of them, `orderCorners` returns the identical sequence (element-wise `Object.is` on coordinates) for the permutation as for the original.

**Validates: Requirements 6.4**

### Property 10: Convex input gives a clockwise simple quad starting at the top

*For any* four points in convex position with no three collinear, `orderCorners` returns a quad whose shoelace sum is strictly positive, whose four consecutive edge cross products are all strictly positive, whose opposite edges do not intersect, and whose first point has the smallest y (ties by smallest x).

**Validates: Requirements 6.1, 6.2**

### Property 11: Smoother first update is the identity

*For any* finite quad and `nowMs`, the first `CornerSmoother.update` after construction or after `reset()` returns the input within 1e-9 per coordinate, regardless of the inputs received before the reset.

**Validates: Requirements 7.2, 7.6**

### Property 12: Constant input is a fixed point

*For any* finite quad and any strictly increasing sequence of `nowMs` values, feeding the same quad on every update returns that quad within 1e-9 per coordinate on every update.

**Validates: Requirements 7.3**

### Property 13: Smoother never overshoots

*For any* sequence of finite quads with strictly increasing `nowMs` (steps from 1 ms to 500 ms), every output coordinate of every corner lies within the closed range of the inputs received for that coordinate and corner since the last reset.

**Validates: Requirements 7.4**

### Property 14: Smoother halves the noise

*For any* fixed point in [0.1, 0.9]² and any noise seed, 300 updates at 30 Hz of the point plus independent uniform noise in ±0.005, with the default parameters, give an output standard deviation over updates 31 to 300 of at most 50% of the input standard deviation over the same updates, for each coordinate.

**Validates: Requirements 7.5**

### Property 15: Rejected smoother updates leave the state unchanged

*For any* smoother history, an update with a non-finite coordinate returns its input unchanged, an update with `nowMs` less than or equal to the last accepted `nowMs` returns the previous output, and in both cases the outputs of all later updates are identical to a run where the rejected update never happened.

**Validates: Requirements 7.7, 7.8**

### Property 16: Smoother coordinates are independent

*For any* two input sequences that differ only in one coordinate of one corner, the outputs of all other seven coordinates are identical between the two runs.

**Validates: Requirements 7.1**

### Property 17: Validator matches the reference rules

*For any* quad (random, convex, bow-tie, tiny, thin, containing non-finite values, or built to sit exactly on the area or aspect limit) and any `minArea` in [0.001, 0.25] and `minAspect` in [0.05, 1.0], `validateQuad` accepts if and only if all coordinates are finite, area ≥ `minArea`, shortest / longest side ≥ `minAspect`, all four turn cross products are non-zero with the same sign, and no opposite edges intersect; on acceptance it returns the same quad object.

**Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.8**

### Property 18: Portal opens only on a good update after the cooldown

*For any* sequence of controller inputs (random gesture flags, random hands including invalid and degenerate frames, non-decreasing `nowMs`) and any cooldown in [0, 2000], every closed → opening transition happens on an update where the gesture is active, the smoothed quad is accepted, and either no close time exists or `nowMs − closeTimeMs ≥ cooldown`; every closed update that misses one of these stays closed with scale 0.

**Validates: Requirements 4.1, 4.2, 4.3, 8.5**

### Property 19: The displayed quad always comes from an accepted update

*For any* input sequence, `view.quad` is null until the first opening and afterwards always equals the validator-accepted smoothed quad of the most recent good update while opening or open (or the opening update); on failing updates and during closing it is unchanged.

**Validates: Requirements 8.6, 8.9, 9.2, 9.3**

### Property 20: Portal_Scale invariant and exact animation ends

*For any* input sequence and any `animMs` in [1, 1000], scale is in [0, 1] on every update, equals 0 whenever the state is closed and 1 whenever it is open, never decreases between consecutive updates while opening, never increases while closing, reaches exactly 1 on the first opening update with `nowMs ≥ animStart + animMs`, and reaches exactly 0 (with state closed) on the first closing update with `nowMs ≥ closeStart + animMs`.

**Validates: Requirements 9.1, 9.5, 9.6, 9.10**

### Property 21: Grace timing and closing are input-independent

*For any* input sequence and any grace in [0, 1000], an opening or open portal enters closing exactly on the first update whose `nowMs` exceeds the start of the current failing run by more than the grace, and not before; a good update within the grace keeps the state and scale and clears the run; and once closing, any change to the inputs during closing leaves the sequence of states and scales unchanged until closed.

**Validates: Requirements 9.3, 9.4, 9.5, 9.7, 8.6**

### Property 22: Controller determinism and bad time

*For any* input sequence, two controllers fed the same sequence produce identical views, and inserting an update with NaN, ±Infinity or a `nowMs` lower than the previous update leaves the view and all later views identical to a run without it.

**Validates: Requirements 9.8, 9.9**

### Property 23: Point_In_Quad_Test is winding-independent and edge-inclusive

*For any* convex quad with non-zero area and any point, `pointInQuad` gives the same result for the quad and its reversed corner order, returns true for every corner and every edge midpoint computed exactly (axis-aligned quads with dyadic coordinates), and returns false for every point of a zero-area quad (such as `scaleQuad(q, 0)`).

**Validates: Requirements 10.4, 10.8**

### Property 24: TypeScript and GLSL Point_In_Quad_Test agree

*For any* convex quad with corners in [−w, 2w] × [−h, 2h] GL_Space pixels and any sample point in the same range, `pointInQuad(p, q)` equals `pointInQuadGlslRef(p, q)` (the line-for-line transcription of `point_in_quad.glsl`, double precision) for points farther than 1e-4 px from every edge line, and equals `pointInQuadGlslRef(p, q, Math.fround)` (float32 rounding of every intermediate) for canvases up to 1280 × 720 and points farther than 1e-2 px from every edge line.

**Validates: Requirements 10.5**

### Property 31: Cycle alignment keeps the cycle and picks the closest rotation

*For any* Convex_Order quad `next` and any previous quad `prev` (or null), `alignCycle(prev, next)` returns one of the four cyclic rotations of `next` (same point objects, same winding, so the shoelace sign is unchanged), returns `next` itself when `prev` is null, and its summed squared distance to `prev` is less than or equal to that of every other rotation; in particular, for any `prev` and `next` that is `prev` rotated by k positions plus noise smaller than a quarter of the shortest side, the result matches `prev` position by position.

**Validates: Requirements 6.5, 7.1**

### Property 25: Centroid inside, outside the bounding box outside

*For any* convex quad with non-zero area, `pointInQuad` returns true for its centroid and false for every point outside its axis-aligned bounding box.

**Validates: Requirements 10.6**

### Property 26: Composite corners are the scaled quad in GL_Space

*For any* PortalView with a non-null quad and scale in (0, 1] and any canvas size, `portalGlCorners(view, size)` equals `toGl` applied to `scaleQuad(view.quad, view.scale)` corner by corner, and the centroid of the scaled quad equals the centroid of the unscaled quad within 1e-12.

**Validates: Requirements 10.3, 9.1**

### Property 27: Border profile is fixed in pixels and bounded

*For any* edge distance d ≥ 0, `borderAlpha(d) = 1` for d ≤ 1.5, `borderAlpha` is non-increasing in d and 0 for d ≥ 7.5, and `plateAlpha(d)` is non-increasing and 0 for d ≥ 2.5; therefore, for any offset with length ≤ 1.6 px, no border contribution reaches beyond 1.5 + 8 px from all edges.

**Validates: Requirements 11.2, 11.3, 11.4**

### Property 28: Edge distance is continuous through corners and translation-invariant

*For any* convex quad, `quadEdgeDistance` is 0 at every corner and at every point on its edges, and for any translation t, `quadEdgeDistance(p + t, q + t)` equals `quadEdgeDistance(p, q)` within 1e-9 relative error, so the border width does not depend on quad position, size or scale.

**Validates: Requirements 11.1, 11.3**

### Property 29: Plate offset is bounded and changes only with the twos index

*For any* integer twos index, `filmFrame(twos).offset` has length at most 1.6 px (so the red and cyan copies are at most 3.2 px apart), and repeated calls with the same index return identical offsets.

**Validates: Requirements 11.5**

### Property 30: Pipeline schedule

*For any* sequence of display frames (frame intervals from 6 ms to 40 ms, random portal states that follow the controller's legal transitions, random background toggles and resizes) run through a Pipeline built with spy passes: closed frames run only the feed pass; active frames run the composite exactly once and after any comic-scene passes; the comic scene runs on an active frame if and only if the twos index differs from the last comic render, the portal just left closed, a resize happened, or the background setting changed; and over every 1 s window of active frames with no open, resize or toggle the comic scene runs 11 to 13 times.

**Validates: Requirements 10.7, 12.1, 12.2, 12.3, 12.4, 12.7, 13.9, 13.10**

## Error Handling

| Condition | Detection | Behaviour |
|---|---|---|
| Hand model fails to load or is disabled after 3 throws | `InferenceScheduler.hasHands === false` | `selectHands` returns `NO_HANDS`; the portal stays closed, or closes through grace and animation if it was active; Normal_Feed, no on-canvas message (4.7). The existing `console.warn` stays. |
| Hand sample older than 500 ms | `selectHands` staleness check | Treated as no hands. |
| Landmarks with NaN / Infinity | `isLPose` finiteness guard; `CornerSmoother` and `validateQuad` finiteness checks | Hand not L; smoother state untouched; quad rejected; open portal enters grace. |
| Fewer than 21 landmarks, more than 2 hands | `isLPose`, `extractCorners` return false / null | Gesture inactive. |
| Degenerate frame (tiny, thin, bow-tie, collinear) | `validateQuad` | Closed: stays closed. Open: grace, then close. Never rendered. |
| `nowMs` non-finite or backwards | GestureDetector, CornerSmoother, PortalController guards | Detector restarts its run and reports inactive; smoother returns the previous output; controller ignores the update. |
| Out-of-range or non-finite CONFIG values | `resolvePortalConfig` | Clamped to range, or default when non-finite. |
| Canvas resize while active | `ensureCanvasSize` → `Pipeline.resize` clears `lastTwos` | Targets are reallocated; the comic scene re-renders that frame before the composite reads `targets.grade`; corners use the new `frame.size`. |
| No face tracked | `SpiderMaskPass.enabled()` false | Portal shows the comic background and figure without a mask (12.8). |
| Mask asset missing | `SpiderMaskPass.ready` false (existing warning) | Same as no face. |
| Segmenter unavailable | existing `hasSegmenter` handling in the comic passes | Unchanged. |
| Shader compile or link failure in `PortalCompositePass.init` | `Program` throws, as for every existing pass | Same failure path as the existing passes during `Pipeline.init`. |
| WebGL context lost | existing `handleContextLost` | Unchanged; the loop stops and the existing screen shows; Hints become empty. |
| Recording fails | existing Recorder error state | Portal state untouched (13.7); the Recorder has no link to the portal. |
| GL state leak | `GlState.assertBaseline` (DEV) after every frame | The composite restores `TEXTURE0` as active and unbinds unit 1; uses `GlState.begin` with blending off. |

## Testing Strategy

### Tools

- Vitest 5.1 (`npm test` = `vitest --run`) and fast-check 4.10.2, both already in `devDependencies`. No new dependencies.
- Property tests run at least 100 iterations each (`fc.assert(prop, { numRuns: 100 })` or more; Properties 14 and 30 use 100 runs with larger inner loops).
- Each property test has one comment tag: `// Feature: portal-gesture, Property {n}: {property title}`. Each correctness property is implemented by a single property-based test.
- Tests import only pure modules. Shader-reading tests use `// @vitest-environment node` and `readFileSync` like `maskAsset.test.ts`.

### Property tests per module

| Test file | Properties |
|---|---|
| `src/gesture/framePose.test.ts` | 1, 2 |
| `src/gesture/GestureDetector.test.ts` (replaces the old file) | 3 |
| `src/portal/portalConfig.test.ts` | 4 |
| `src/portal/geometry.test.ts` | 5, 6, 7, 8, 9, 10, 17, 23, 24, 25, 31 |
| `src/portal/oneEuro.test.ts` | 11, 12, 13, 14, 15, 16 |
| `src/portal/PortalController.test.ts` | 18, 19, 20, 21, 22 |
| `src/passes/portalBorder.test.ts` | 26, 27, 28 |
| `src/passes/portalPlate.test.ts` (new, so the existing `filmMath.test.ts` stays unmodified) | 29 |
| `src/passes/Pipeline.test.ts` | 30 |

Generators worth noting:

- **Hands:** an `lPoseHand` arbitrary builds a wrist, then places each PIP and tip along random directions with distances chosen so each condition holds with a margin, or fails, or ties exactly (tip and PIP mirrored about the wrist). A `wildHand` arbitrary uses `fc.double()` including NaN and infinities, and lengths 0 to 25.
- **Convex quads:** four sorted random angles on a randomly scaled and translated ellipse, rejecting near-collinear triples. Non-convex and degenerate quads come from duplicating, interpolating or swapping points.
- **Controller inputs:** a sequence of `{ gestureActive, handsKind: 'good' | 'tiny' | 'bowtie' | 'nan' | 'none', dt }` with `dt` drawn from 0, 1, `graceMs ± 1`, `animMs ± 1`, `cooldown ± 1` and random values, so boundary times are hit often. `good` hands are built from a random valid rectangle by inverting the mirror and assigning corners to landmarks 8 and 4.

### How the TypeScript Point_In_Quad_Test mirrors the GLSL

1. `point_in_quad.glsl` holds the only GLSL copy of `pointInQuad` and `segDist`, inserted into `portal_composite.frag.glsl` with `withIncludes`.
2. `geometry.ts` exports `pointInQuadGlslRef(p, q, f)`, written statement for statement in the same order as the GLSL (`area2` as the same diagonal cross product `(q2 − q0) × (q3 − q1)`, `sign`, the four `pqCross` products, `>= 0.0`). The optional `f` rounds every intermediate: identity for double, `Math.fround` to model highp float.
3. **Source lock (example test):** the test reads `src/shaders/point_in_quad.glsl`, strips comments and whitespace, and compares it to a canonical string stored next to `pointInQuadGlslRef`. Any edit to either side fails the test until both are updated together.
4. **Property 24, double part** compares `pointInQuad` (double) with `pointInQuadGlslRef` (identity `f`) and excludes points within 1e-4 px of an edge line (10.5).
5. **Property 24, float32 part** runs the same comparison with `f = Math.fround` for canvases up to 1280 × 720, excluding points within 1e-2 px of an edge (10.5). GPU highp float cannot resolve 1e-4 px at coordinates in the thousands (the float32 spacing at 2048 is about 2.4e-4 px), so this part uses the wider band. It models the real GPU tolerance and catches sign or operator mistakes the double comparison cannot.

### Example and unit tests

- `selectHands`: no sample, stale sample (500 ms and 501 ms), `available = false`, fresh sample (3.4, 4.7).
- PortalController scripted cases: first good update opens with no cooldown (4.6); continuous good input through a close reopens exactly `closeCooldownMs` after the close with no new hold (4.5); after a close and reopen, the first quad equals the raw ordered corners (7.6); empty hands from open closes after grace + animation (4.7).
- GestureDetector: a backwards `nowMs` update restarts and reports inactive (3.3).
- `hintKind`: all 8 combinations of the four portal states and screen visibility (14.6).
- `formatStats`: contains the L-pose, Frame and Portal lines, keeps FPS and timing lines, has no Gesture or Mode line (14.7).
- Comic pass `enabled()` rules with a stub frame (12.8, 12.9): construct the passes without `init`, check `ComicBackgroundPass`, `ComicFigurePass`, `ComicGradePass` return true, and `SpiderMaskPass` returns false when not ready or when `face.valid` is false.
- Pipeline example: closed frames call only the feed spy, for both `backgroundEffect` values (10.7, 13.10).

### Build and repository checks (smoke)

- `npm run build` exits 0 with no unused-local or unused-parameter errors (15.11).
- `npm test` passes; removed test files are gone and `primaryHand.test.ts` and all other kept tests are unmodified (14.9, 15.7).
- A case-sensitive search over `src/` for the 15.12 term list finds zero matches. This can be a Vitest test that walks `src/` with `node:fs`; it needs `readdirSync`, so `src/node-fs.d.ts` gains that declaration. Otherwise it is a manual `rg` step in the task list.
- `git diff --stat` shows no change to existing shader files, `HandTracker.ts`, `InferenceScheduler.ts`, `Recorder.ts` (10.1, 14.8).

### Manual and integration checks (browser)

- Performance (1.4, 1.5): on the target integrated-GPU laptop, hold the portal open with both hands for 10 s; the Debug_Overlay FPS median is ≥ 30 and `InferenceScheduler.stats.handHz` (read from the console) median is ≥ 20.
- Visual (10.2, 10.9, 11.1, 11.6, 12.6): the comic image is only inside the frame; the border is continuous; red / cyan fringes match the comic image's fringe direction; frames that leave the canvas are clipped cleanly; the mask is cut at the portal edge when the face is partly outside.
- `assertBaseline` prints no warnings in DEV during open, close and resize.
- Recorder (13.1 to 13.7): record 5 s while opening and closing the portal; one file, the portal and border are visible, no hint or UI in the video.
- Background toggle (13.8, 13.9): press B while closed, opening, open and closing; the inside changes on the next frame; the closed view is unchanged.
- Space key (15.3): pressing Space changes nothing and the page does not suppress its default.
- Privacy (14.1 to 14.3): the network log shows no new requests while holding and using the portal; Application storage shows only the existing background preference.

### Why some criteria are not property-tested

Rendering output (10.2, 11.6), MediaPipe behaviour (1.1), frame rates (1.4, 1.5), recording (13.x) and network or storage behaviour (14.1 to 14.3) depend on the GPU, the browser or external libraries. Running them 100 times with random inputs would not find more bugs than the manual checks above. Their logic inputs (uniform corners, border profile, plate offset, scheduling) are covered by Properties 26 to 30.

## Open Questions

All open questions are resolved; the user approved each design choice and the requirements were amended to match.

1. **Cyclic alignment before smoothing: resolved.** The Cycle_Aligner (`alignCycle`) runs between the Corner_Orderer and the Corner_Smoother. Requirements 6.5 and 7.1 and the glossary now describe it; Property 31 tests it.
2. **Hold start after a failing update: resolved.** Requirement 3.3 now matches 3.9: a failing update clears the run, the hold counts from the first update of the next two-L_Pose run, and a backwards-time update with two L_Poses starts a new run at its own `nowMs` and reports not active.
3. **Point_In_Quad_Test tolerance: resolved.** Requirement 10.5 now has two parts: the double-precision transcription must match `pointInQuad` exactly beyond 1e-4 px from an edge, and the `Math.fround` transcription must match beyond 1e-2 px (canvases up to 1280 × 720). Property 24 covers both.
4. **Border colour: resolved.** The border core and glow are white #FFFFFF, layered glow, cyan, red, white core (Requirement 11.9).
