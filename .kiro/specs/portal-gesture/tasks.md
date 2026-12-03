# Implementation Plan: Portal Gesture

## Overview

The plan follows the design's removal plan. Pure modules come first, each with its property tests: config resolution, L-pose, geometry, One Euro smoothing and the Portal_Controller. Next come the additive render pieces: the `FrameState.portal` field, border math, `PortalCompositePass` with its shaders, and the frame hint icon. None of these change behaviour yet. One atomic switch-over task then deletes the fist gesture, the Monster mode and the Shatter transition, and rewires the Pipeline, App, GestureDetector, Hints and DebugOverlay. The switch-over is one task because those edits only compile together. The plan ends with comment cleanup, the repository search test, adapting the photo harness, and a final checkpoint.

Rules for every task:

- Language: TypeScript (Vite, vanilla), GLSL ES 3.00. Tests: Vitest + fast-check (already in `devDependencies`), at least 100 runs per property, tagged `// Feature: portal-gesture, Property {n}: {title}`.
- Finish every task by running `npm run build` and `npm test`. Both must pass before you commit.
- Commit only the files the task names, staged by path (`git add <paths>`, never `git add -A` or `git add .`), with a descriptive message. Never stage `.kiro/specs/haunted-photobooth/*`.
- Follow the repo style: no enums, no parameter properties (`erasableSyntaxOnly`), string-literal unions, `.ts` import suffixes, and no unused locals or parameters (prefix unused parameters with `_`).

## Tasks

- [x] 1. Portal configuration
  - [x] 1.1 Add the portal `CONFIG` keys and `src/portal/portalConfig.ts`
    - Add the `CONFIG` keys `FRAME_HOLD_MS` (300), `PORTAL_CLOSE_COOLDOWN_MS` (300), `PORTAL_MIN_AREA` (0.02), `PORTAL_MIN_ASPECT` (0.25), `PORTAL_GRACE_MS` (200), `PORTAL_ANIM_MS` (150), `PORTAL_SMOOTH_MIN_CUTOFF_HZ` (1.0), `PORTAL_SMOOTH_BETA` (5.0) and `PORTAL_SMOOTH_D_CUTOFF_HZ` (1.0) to `src/app/config.ts`. Do not remove any old keys yet.
    - Create `src/portal/portalConfig.ts` with `OneEuroParams`, `PortalParams`, `PortalConfigSource`, `resolveNumber(value, min, max, fallback)` and `resolvePortalConfig(src = CONFIG)`, using the ranges from the design's CONFIG table. A non-finite value falls back to the default. An out-of-range value clamps to the nearest bound.
    - Run `npm run build` and `npm test`. Commit `src/app/config.ts` and `src/portal/portalConfig.ts` with the message "portal: add portal CONFIG keys and config resolution".
    - _Requirements: 3.7, 4.4, 15.8_

  - [x] 1.2 Write property test for config resolution
    - **Property 4: Config resolution clamps and defaults**
    - In `src/portal/portalConfig.test.ts`, test `fc.double()` values including NaN and ±Infinity for every portal key.
    - Run `npm run build` and `npm test`. Commit `src/portal/portalConfig.test.ts` with the message "portal: property test for config resolution".
    - **Validates: Requirements 4.4, 3.7**

- [x] 2. L_Pose classifier and hand selection
  - [x] 2.1 Implement `src/gesture/framePose.ts`
    - Export `L_POSE_LANDMARKS`, `isLPose(landmarks)` and `countLPose(hands)` as the design specifies. Guard length < 21 and non-finite x / y first, then apply the strict 2D distance tests (a), (b) and (c). The function never throws, never mutates its input and does not import `classify`.
    - Run `npm run build` and `npm test`. Commit `src/gesture/framePose.ts` with the message "gesture: add L-pose classifier for the frame gesture".
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7_

  - [x] 2.2 Write property test for the L_Pose reference predicate
    - **Property 1: L_Pose matches the reference predicate**
    - In `src/gesture/framePose.test.ts`, build an `lPoseHand` arbitrary (each condition holds, fails, or ties exactly) and a `wildHand` arbitrary (lengths 0 to 25, NaN and infinities). Fists and flat hands must give false.
    - Run `npm run build` and `npm test`. Commit `src/gesture/framePose.test.ts` with the message "gesture: property test for L-pose reference predicate".
    - **Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5**

  - [x] 2.3 Write property test for L_Pose purity
    - **Property 2: L_Pose reads only its landmarks and is pure**
    - Add this test to `src/gesture/framePose.test.ts`. Perturb z values, the unread landmarks and the entries beyond index 20, check that repeated calls return the same result, and check that the input stays deep-equal.
    - Run `npm run build` and `npm test`. Commit `src/gesture/framePose.test.ts` with the message "gesture: property test for L-pose purity".
    - **Validates: Requirements 2.6**

  - [x] 2.4 Add `selectHands` and `NO_HANDS` to `src/gesture/GestureDetector.ts`
    - Add the pure exports only and leave the existing class unchanged. `selectHands(sample, nowMs, available, staleMs)` returns `sample.hands` when `available` is true, a sample exists and `nowMs - sample.timestampMs <= staleMs`. Otherwise it returns the frozen `NO_HANDS`.
    - Write example tests in a new file, `src/gesture/selectHands.test.ts`: no sample, a 500 ms old sample (kept), a 501 ms old sample (dropped), `available = false`, and a fresh sample.
    - Run `npm run build` and `npm test`. Commit `src/gesture/GestureDetector.ts` and `src/gesture/selectHands.test.ts` with the message "gesture: add stale-aware hand list selection".
    - _Requirements: 3.4, 4.7_

- [x] 3. Portal geometry
  - [x] 3.1 Implement `src/portal/geometry.ts` and `src/shaders/point_in_quad.glsl`
    - Implement `Vec2`, `Quad`, `QuadRejection`, `QuadCheck`, `INDEX_TIP`, `THUMB_TIP`, `extractCorners`, `mirror`, `toGl`, `fromGl`, `signedArea2`, `quadArea`, `centroid`, `scaleQuad`, `orderCorners` (total `(y, x)` sort, then centroid `atan2` sort, then rotate to the canonical first point), `alignCycle` (the Cycle_Aligner: closest cyclic rotation, winding kept, ties keep rotation 0, `next` when `prev` is null), `validateQuad` (non-finite, area, aspect, not-convex, in that order; returns the same quad object on success), `pointInQuad`, and `pointInQuadGlslRef(p, q, f = identity)` together with the canonical GLSL string used by the source-lock test.
    - Create `src/shaders/point_in_quad.glsl` with `pqCross`, `pointInQuad` and `segDist`, exactly as in the design.
    - Run `npm run build` and `npm test`. Commit `src/portal/geometry.ts` and `src/shaders/point_in_quad.glsl` with the message "portal: add corner geometry, ordering, alignment and validation".
    - _Requirements: 5.1, 5.2, 5.4, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 7.1, 8.1, 8.2, 8.3, 8.4, 8.8, 10.4, 10.5, 10.6_

  - [x] 3.2 Write property test for corner extraction and mirroring
    - **Property 5: Corner extraction and mirroring**
    - Create `src/portal/geometry.test.ts`.
    - Run `npm run build` and `npm test`. Commit `src/portal/geometry.test.ts` with the message "portal: property test for corner extraction and mirroring".
    - **Validates: Requirements 5.1, 5.2**

  - [x] 3.3 Write property test for the mirror involution
    - **Property 6: Mirror is an involution**
    - Add this test to `src/portal/geometry.test.ts`. Run `npm run build` and `npm test`. Commit `src/portal/geometry.test.ts` with the message "portal: property test for mirror round trip".
    - **Validates: Requirements 5.3**

  - [x] 3.4 Write property test for the Screen_Space and GL_Space round trip
    - **Property 7: Screen_Space and GL_Space round trip**
    - Add this test to `src/portal/geometry.test.ts`, with canvas sizes from 1 × 1 to 4096 × 4096. Run `npm run build` and `npm test`. Commit `src/portal/geometry.test.ts` with the message "portal: property test for screen/GL space round trip".
    - **Validates: Requirements 5.4, 5.5, 5.6**

  - [x] 3.5 Write property test for ordering preserving the input
    - **Property 8: Corner ordering preserves the input**
    - Add this test to `src/portal/geometry.test.ts`. Include collinear, coincident, interior, NaN, ±Infinity and −0 inputs, and compare coordinates with `Object.is`. Run `npm run build` and `npm test`. Commit `src/portal/geometry.test.ts` with the message "portal: property test for corner ordering invariants".
    - **Validates: Requirements 6.3, 6.6, 6.7**

  - [x] 3.6 Write property test for ordering confluence
    - **Property 9: Corner ordering is confluent**
    - Add this test to `src/portal/geometry.test.ts`. Run `npm run build` and `npm test`. Commit `src/portal/geometry.test.ts` with the message "portal: property test for corner ordering confluence".
    - **Validates: Requirements 6.4**

  - [x] 3.7 Write property test for convex ordering
    - **Property 10: Convex input gives a clockwise simple quad starting at the top**
    - Add this test to `src/portal/geometry.test.ts`, using the convex-quad generator from the design (sorted angles on an ellipse, near-collinear triples rejected). Run `npm run build` and `npm test`. Commit `src/portal/geometry.test.ts` with the message "portal: property test for convex clockwise ordering".
    - **Validates: Requirements 6.1, 6.2**

  - [x] 3.8 Write property test for cycle alignment
    - **Property 31: Cycle alignment keeps the cycle and picks the closest rotation**
    - Add this test to `src/portal/geometry.test.ts`. Run `npm run build` and `npm test`. Commit `src/portal/geometry.test.ts` with the message "portal: property test for cyclic corner alignment".
    - **Validates: Requirements 6.5, 7.1**

  - [x] 3.9 Write property test for the Quad_Validator
    - **Property 17: Validator matches the reference rules**
    - Add this test to `src/portal/geometry.test.ts`. Include bow-ties, tiny quads, thin quads, non-finite values, and quads built exactly on the area and aspect limits. Run `npm run build` and `npm test`. Commit `src/portal/geometry.test.ts` with the message "portal: property test for quad validation".
    - **Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.8**

  - [x] 3.10 Write property test for winding-independent, edge-inclusive Point_In_Quad_Test
    - **Property 23: Point_In_Quad_Test is winding-independent and edge-inclusive**
    - Add this test to `src/portal/geometry.test.ts`. Run `npm run build` and `npm test`. Commit `src/portal/geometry.test.ts` with the message "portal: property test for point-in-quad winding and edges".
    - **Validates: Requirements 10.4, 10.8**

  - [x] 3.11 Write property test for TypeScript and GLSL Point_In_Quad_Test agreement, plus the source lock
    - **Property 24: TypeScript and GLSL Point_In_Quad_Test agree**
    - Add this test to `src/portal/geometry.test.ts`. The double part compares the transcription with identity rounding against `pointInQuad`, excluding points within 1e-4 px of an edge line. The float32 part uses `Math.fround`, canvases up to 1280 × 720, and excludes points within 1e-2 px of an edge line.
    - Add the source-lock example test (`// @vitest-environment node`, `readFileSync` as in `maskAsset.test.ts`). It strips comments and whitespace from `src/shaders/point_in_quad.glsl` and compares the result with the canonical string.
    - Run `npm run build` and `npm test`. Commit `src/portal/geometry.test.ts` with the message "portal: TS/GLSL point-in-quad agreement and source lock".
    - **Validates: Requirements 10.5**

  - [x] 3.12 Write property test for centroid inside and bounding box outside
    - **Property 25: Centroid inside, outside the bounding box outside**
    - Add this test to `src/portal/geometry.test.ts`. Run `npm run build` and `npm test`. Commit `src/portal/geometry.test.ts` with the message "portal: property test for centroid and bounding box".
    - **Validates: Requirements 10.6**

- [x] 4. Corner smoothing
  - [x] 4.1 Implement `src/portal/oneEuro.ts`
    - Implement `OneEuroFilter` (step `prev + a·(x − prev)`, clamped to `[min(prev, x), max(prev, x)]`) and `CornerSmoother` (8 filters, with the rules for the first update, non-finite input and non-increasing `nowMs` from the design, plus `reset()` and `last`).
    - Run `npm run build` and `npm test`. Commit `src/portal/oneEuro.ts` with the message "portal: add One Euro corner smoother".
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8_

  - [x] 4.2 Write property test for the smoother's first update
    - **Property 11: Smoother first update is the identity**
    - Create `src/portal/oneEuro.test.ts`. Run `npm run build` and `npm test`. Commit `src/portal/oneEuro.test.ts` with the message "portal: property test for smoother first update".
    - **Validates: Requirements 7.2, 7.6**

  - [x] 4.3 Write property test for the fixed point
    - **Property 12: Constant input is a fixed point**
    - Add this test to `src/portal/oneEuro.test.ts`. Run `npm run build` and `npm test`. Commit `src/portal/oneEuro.test.ts` with the message "portal: property test for smoother fixed point".
    - **Validates: Requirements 7.3**

  - [x] 4.4 Write property test for no overshoot
    - **Property 13: Smoother never overshoots**
    - Add this test to `src/portal/oneEuro.test.ts`, with time steps from 1 ms to 500 ms. Run `npm run build` and `npm test`. Commit `src/portal/oneEuro.test.ts` with the message "portal: property test for smoother no overshoot".
    - **Validates: Requirements 7.4**

  - [x] 4.5 Write property test for noise reduction
    - **Property 14: Smoother halves the noise**
    - Add this test to `src/portal/oneEuro.test.ts`: 300 updates at 30 Hz with the default parameters, measuring the standard deviation over updates 31 to 300. Use a seeded generator for the noise (for example `mulberry32` from `src/app/rng.ts`). Run `npm run build` and `npm test`. Commit `src/portal/oneEuro.test.ts` with the message "portal: property test for smoother noise reduction".
    - **Validates: Requirements 7.5**

  - [x] 4.6 Write property test for rejected updates
    - **Property 15: Rejected smoother updates leave the state unchanged**
    - Add this test to `src/portal/oneEuro.test.ts`. Run `npm run build` and `npm test`. Commit `src/portal/oneEuro.test.ts` with the message "portal: property test for rejected smoother updates".
    - **Validates: Requirements 7.7, 7.8**

  - [x] 4.7 Write property test for coordinate independence
    - **Property 16: Smoother coordinates are independent**
    - Add this test to `src/portal/oneEuro.test.ts`. Run `npm run build` and `npm test`. Commit `src/portal/oneEuro.test.ts` with the message "portal: property test for smoother coordinate independence".
    - **Validates: Requirements 7.1**

- [x] 5. Portal_Controller state machine
  - [x] 5.1 Implement `src/portal/PortalController.ts`
    - Implement `PortalState`, `PortalView`, `PortalInput`, the exported frozen `CLOSED_VIEW` (`{ state: 'closed', scale: 0, quad: null }`) and `PortalController`, following the design pseudocode: extract, mirror, order, reset the smoother while closed, `alignCycle`, smooth, validate, then the state machine with grace, cooldown, `easeOut` animation, and smoother reset on close. The controller reads no clock. A non-finite or backwards `nowMs` returns the unchanged view.
    - Run `npm run build` and `npm test`. Commit `src/portal/PortalController.ts` with the message "portal: add portal lifecycle state machine".
    - _Requirements: 4.1, 4.2, 4.3, 4.5, 4.6, 4.7, 5.1, 5.2, 6.5, 7.6, 8.5, 8.6, 8.7, 8.9, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.9, 9.10_

  - [x] 5.2 Write property test for open conditions
    - **Property 18: Portal opens only on a good update after the cooldown**
    - Create `src/portal/PortalController.test.ts`. Use the design's input generator (`good`, `tiny`, `bowtie`, `nan` and `none` hands, with time steps that hit `grace ± 1`, `anim ± 1` and `cooldown ± 1`), with the cooldown in [0, 2000]. Run `npm run build` and `npm test`. Commit `src/portal/PortalController.test.ts` with the message "portal: property test for open conditions and cooldown".
    - **Validates: Requirements 4.1, 4.2, 4.3, 8.5**

  - [x] 5.3 Write property test for quad provenance
    - **Property 19: The displayed quad always comes from an accepted update**
    - Add this test to `src/portal/PortalController.test.ts`. Run `npm run build` and `npm test`. Commit `src/portal/PortalController.test.ts` with the message "portal: property test for displayed quad provenance".
    - **Validates: Requirements 8.6, 8.9, 9.2, 9.3**

  - [x] 5.4 Write property test for the scale invariant
    - **Property 20: Portal_Scale invariant and exact animation ends**
    - Add this test to `src/portal/PortalController.test.ts`, with `animMs` in [1, 1000]. Run `npm run build` and `npm test`. Commit `src/portal/PortalController.test.ts` with the message "portal: property test for scale invariant and animation ends".
    - **Validates: Requirements 9.1, 9.5, 9.6, 9.10**

  - [x] 5.5 Write property test for grace timing
    - **Property 21: Grace timing and closing are input-independent**
    - Add this test to `src/portal/PortalController.test.ts`, with grace in [0, 1000]. Run `npm run build` and `npm test`. Commit `src/portal/PortalController.test.ts` with the message "portal: property test for grace period and closing".
    - **Validates: Requirements 9.3, 9.4, 9.5, 9.7, 8.6**

  - [x] 5.6 Write property test for determinism and bad time
    - **Property 22: Controller determinism and bad time**
    - Add this test to `src/portal/PortalController.test.ts`. Run `npm run build` and `npm test`. Commit `src/portal/PortalController.test.ts` with the message "portal: property test for controller determinism and bad time".
    - **Validates: Requirements 9.8, 9.9**

  - [x] 5.7 Write example tests for the scripted controller cases
    - Add these cases to `src/portal/PortalController.test.ts`:
      - The first good update opens with no cooldown (4.6).
      - Continuous good input through a close reopens exactly `closeCooldownMs` after the close, with no new hold (4.5).
      - After a close and a reopen, the first quad equals the raw ordered corners (7.6).
      - Empty hands from the open state close the portal after grace plus animation (4.7).
      - A one-step rotation of the ordered cycle does not move the smoothed corners toward their neighbours (7.1).
    - Run `npm run build` and `npm test`. Commit `src/portal/PortalController.test.ts` with the message "portal: example tests for controller lifecycle cases".
    - _Requirements: 4.5, 4.6, 4.7, 7.1, 7.6_

- [x] 6. Checkpoint: pure modules complete
  - Ensure all tests pass, ask the user if questions arise.
  - `npm run build` and `npm test` are green. The app behaviour is unchanged (the fist trigger still works).

- [x] 7. Additive render pieces (not yet active)
  - [x] 7.1 Add `portal: PortalView` to `FrameState` and fill it with `CLOSED_VIEW` in App
    - In `src/passes/Pass.ts`, add the `portal` field and leave every other field as it is. In `src/app/App.ts`, set `portal: CLOSED_VIEW` where the `FrameState` is built. Nothing reads the field yet.
    - Run `npm run build` and `npm test`. Commit `src/passes/Pass.ts` and `src/app/App.ts` with the message "passes: add portal view to frame state".
    - _Requirements: 10.3_

  - [x] 7.2 Implement `src/passes/portalBorder.ts`
    - Implement `BORDER_CORE_HALF_PX` (1.5), `BORDER_GLOW_PX` (6), `segmentDistance`, `quadEdgeDistance`, `borderAlpha`, `plateAlpha` and `portalGlCorners(view, size)`. The module has no GL or shader imports.
    - Run `npm run build` and `npm test`. Commit `src/passes/portalBorder.ts` with the message "passes: add portal border profile and corner uniforms".
    - _Requirements: 10.3, 11.1, 11.2, 11.3, 11.4_

  - [x] 7.3 Write property test for the composite corners
    - **Property 26: Composite corners are the scaled quad in GL_Space**
    - Create `src/passes/portalBorder.test.ts`. Run `npm run build` and `npm test`. Commit `src/passes/portalBorder.test.ts` with the message "passes: property test for portal composite corners".
    - **Validates: Requirements 10.3, 9.1**

  - [x] 7.4 Write property test for the border profile
    - **Property 27: Border profile is fixed in pixels and bounded**
    - Add this test to `src/passes/portalBorder.test.ts`. Run `npm run build` and `npm test`. Commit `src/passes/portalBorder.test.ts` with the message "passes: property test for border profile bounds".
    - **Validates: Requirements 11.2, 11.3, 11.4**

  - [x] 7.5 Write property test for edge distance
    - **Property 28: Edge distance is continuous through corners and translation-invariant**
    - Add this test to `src/passes/portalBorder.test.ts`. Run `npm run build` and `npm test`. Commit `src/passes/portalBorder.test.ts` with the message "passes: property test for border edge distance".
    - **Validates: Requirements 11.1, 11.3**

  - [x] 7.6 Write property test for the plate offset
    - **Property 29: Plate offset is bounded and changes only with the twos index**
    - Create `src/passes/portalPlate.test.ts` and leave `filmMath.test.ts` unmodified. Run `npm run build` and `npm test`. Commit `src/passes/portalPlate.test.ts` with the message "passes: property test for portal plate offset".
    - **Validates: Requirements 11.5**

  - [x] 7.7 Implement `PortalCompositePass` and `portal_composite.frag.glsl` (not wired)
    - Create `src/shaders/portal_composite.frag.glsl` as in the design:
      - The feed is sampled with the exact `feed.frag.glsl` expression, and `targets.grade` is read with `texelFetch` at the same pixel.
      - The border layers are drawn in this order: white #FFFFFF glow, cyan copy at `p - uOffset`, red copy at `p + uOffset`, white core on top.
      - `uScale == 0` outputs the pure feed.
    - Create `src/passes/PortalCompositePass.ts`:
      - `init` builds the program from `fullscreen.vert.glsl` and `withIncludes(portal_composite.frag.glsl, point_in_quad.glsl)`.
      - `enabled` returns `frame.portal.state !== 'closed'`.
      - `render` uses `portalGlCorners`, a cached `filmFrame(frame.twos).offset`, `GlState.begin(gl, null, 'off', frame.size)`, the video on unit 0, grade on unit 1, and the `PALETTE_VEC3` colours (`printRed`, `cyan`, `white`). Afterwards it unbinds unit 1 and leaves `TEXTURE0` active.
      - Implement `resize(_w, _h)` and `dispose()`.
    - Do not add the pass to the Pipeline yet. Leave all existing shader files unchanged.
    - Run `npm run build` and `npm test`. Commit `src/passes/PortalCompositePass.ts` and `src/shaders/portal_composite.frag.glsl` with the message "passes: add portal composite pass and shader".
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.8, 10.9, 11.1, 11.2, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9, 14.5_

  - [x] 7.8 Add `hintKind`, `HINT_FRAME` and the frame icon to `src/ui/Hints.ts` (additive)
    - Add the pure `hintKind(portal, screenVisible)` function, the screen-reader-only `HINT_FRAME` label, and a `FRAME_SVG` icon (two L shapes forming a rectangle, `hint-icon` class) next to the existing fist and palm code. Do not change the current behaviour yet.
    - Write `src/ui/Hints.test.ts` covering all 8 combinations of portal state and screen visibility.
    - Run `npm run build` and `npm test`. Commit `src/ui/Hints.ts` and `src/ui/Hints.test.ts` with the message "ui: add frame-gesture hint icon and hint selection".
    - _Requirements: 14.6_

- [x] 8. Switch over to the Portal and remove the old trigger path
  - [x] 8.1 Switch over in one atomic change (these edits only compile together)
    - `src/passes/Pass.ts`: remove `Mode`, `TransitionSnapshot`, `mode`, `burstStartMs`, `transition`, `step`, `stepTimeSec` and `targets.normal`. Keep the other field types unchanged.
    - `src/passes/Pipeline.ts`: rewrite with injectable `PipelinePasses`, the `normal` / `comicScene` / `portal` lists, `lastTwos`, `wasActive`, and `lastBackgroundEffect` scheduling as in the design. Remove `monster`, `transitioning`, `listFor`, `beginShatter`, `shatter`, `lastMode`, the second `FeedPass`, and the `Mode` and `generateWedges` imports. Rewrite the class comment.
    - Comic passes: change only `enabled()`. `ComicBackgroundPass`, `ComicFigurePass` and `ComicGradePass` return `true` (parameter renamed `_frame`). `SkullPass` returns `this.ready && frame.face.valid`.
    - `src/gesture/GestureDetector.ts`: rewrite the class to `update(hands, nowMs): FrameGestureResult`, following the design's run-length rule. Keep `selectHands` and `NO_HANDS`. Add no events and no `rearm()`. Delete the fist / open-palm tests by replacing `src/gesture/GestureDetector.test.ts` with a minimal Frame_Gesture smoke test (the full tests come in 8.2).
    - `src/ui/Hints.ts`: remove `HINT_FIST`, `HINT_PALM`, `FIST_SVG`, `PALM_SVG` and the `hint-fist` / `hint-palm` toggling. Use `setPortalState` / `setScreenVisible` with `hintKind`.
    - `src/ui/DebugOverlay.ts`: drop the `gesture` and `mode` fields and the `GestureClass` / `ModeState` imports. Add `lPoseCount`, `frameGesture`, `portal`, and an exported pure `formatStats(fps, f)` with the `L-pose`, `Frame` and `Portal` lines. Leave the skeleton, head, face and mask drawing unchanged.
    - `src/app/App.ts`:
      - Remove `driver`, `mode`, `clock`, `gestureClass`, the `onChange` / `beginShatter` block, the Space key branch and `targets.normal`.
      - Add `portal = new PortalController()`.
      - Set up the frame loop as in the design: `selectHands` with `inference.hasHands` and `HAND_STALE_MS`, then `gestures.update`, then `portal.update`, then `hints.setPortalState`, then `FrameState.portal = view`, then the debug fields.
      - Leave the B and D keys unchanged.
    - Delete `src/passes/ShatterPass.ts`, `src/passes/PresentPass.ts`, `src/shaders/shatter.frag.glsl`, `src/shaders/present.frag.glsl`, `src/shatter/ShatterDriver.ts`, `src/shatter/timeline.ts`, `src/shatter/wedges.ts`, `src/shatter/wedges.test.ts`, `src/mode/ModeController.ts`, `src/mode/ModeController.test.ts`, `src/mode/TransitionDriver.ts`, `src/app/SteppedClock.ts`, `src/gesture/classify.ts` and `src/gesture/classify.test.ts`. Remove the then-empty `src/shatter/` and `src/mode/` folders.
    - `src/app/config.ts`: remove `FIST_HOLD_MS`, `OPEN_PALM_HOLD_MS`, `TRIGGER_COOLDOWN_MS`, `RETURN_COOLDOWN_MS`, `STEP_RATE`, `SHATTER_CRACK_MS` and `SHATTER_SEPARATE_MS`.
    - Keep `src/app/rng.ts`, `fullscreen.vert.glsl`, `primaryHand.ts` and its test, `HandTracker.ts`, `InferenceScheduler.ts` and `Recorder.ts` unchanged.
    - Run `npm run build` (zero type and unused errors) and `npm test`. Commit every edited path and every deleted path by name (`git add <edited files>` and `git rm <deleted files>`) with the message "portal: replace fist trigger, monster mode and shatter with the frame-gesture portal".
    - _Requirements: 3.4, 3.5, 3.6, 4.7, 10.7, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8, 12.9, 13.8, 13.9, 13.10, 14.6, 14.7, 14.8, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.9, 15.10, 15.11_

  - [x] 8.2 Write property test for the Frame_Gesture run-length model
    - **Property 3: Frame_Gesture matches the run-length model**
    - Replace the smoke test in `src/gesture/GestureDetector.test.ts`. Use time steps that include 0, `FRAME_HOLD_MS − 1` and `FRAME_HOLD_MS`. Add example tests:
      - A backwards `nowMs` update with two L_Poses starts a new run at its own `nowMs` and reports not active.
      - A failing update clears the run (3.3).
    - The file must not mention fist, open palm, `trigger`, `return`, `rearm()` or `GestureMode`.
    - Run `npm run build` and `npm test`. Commit `src/gesture/GestureDetector.test.ts` with the message "gesture: property test for frame-gesture hold detection".
    - **Validates: Requirements 3.1, 3.2, 3.3, 3.8, 3.9**

  - [x] 8.3 Write property test for the Pipeline schedule
    - **Property 30: Pipeline schedule**
    - Create `src/passes/Pipeline.test.ts` with spy passes injected through `PipelinePasses`. Frame intervals run from 6 ms to 40 ms, with legal portal state sequences, random background toggles and random resizes.
    - Run `npm run build` and `npm test`. Commit `src/passes/Pipeline.test.ts` with the message "passes: property test for pipeline portal schedule".
    - **Validates: Requirements 10.7, 12.1, 12.2, 12.3, 12.4, 12.7, 13.9, 13.10**

  - [x] 8.4 Write unit tests for the comic pass `enabled()` rules and `formatStats`
    - Create `src/passes/comicEnabled.test.ts`. Construct the passes without `init` and use a stub frame. `ComicBackgroundPass`, `ComicFigurePass` and `ComicGradePass` return true. `SkullPass` returns false when it is not ready or when `face.valid` is false.
    - Create `src/ui/DebugOverlay.test.ts`. The `formatStats` output contains the L-pose, Frame and Portal lines, keeps the FPS and timing lines, and has no Gesture or Mode line.
    - Run `npm run build` and `npm test`. Commit `src/passes/comicEnabled.test.ts` and `src/ui/DebugOverlay.test.ts` with the message "tests: comic pass enabled rules and debug stats lines".
    - _Requirements: 12.8, 12.9, 14.7_

  - [x] 8.5 Write the Pipeline closed-state example test
    - Add an example to `src/passes/Pipeline.test.ts`: closed frames call only the feed spy for both `backgroundEffect` values, and the comic scene and composite spies are never called.
    - Run `npm run build` and `npm test`. Commit `src/passes/Pipeline.test.ts` with the message "passes: example test for closed portal pipeline".
    - _Requirements: 10.7, 13.10_

- [x] 9. Checkpoint: switch-over complete
  - Ensure all tests pass, ask the user if questions arise.
  - `npm run build` exits 0 and `npm test` passes. `primaryHand.test.ts` and the other kept tests are unmodified (`git diff --stat` on them is empty).

- [x] 10. Cleanup and verification
  - [x] 10.1 Clean comments and add the removal search test
    - Remove every remaining mention of the 15.12 terms from comments under `src/`.
    - Add `readdirSync` (and `statSync` if needed) to `src/node-fs.d.ts`.
    - Create `src/removal.test.ts` (`// @vitest-environment node`). It walks `src/` and runs a case-sensitive search for every term in 15.12 (`ShatterPass`, `ShatterDriver`, `PresentPass`, `SteppedClock`, `ModeController`, `ModeState`, `TransitionDriver`, `ImmediateDriver`, `GestureClass`, `GestureMode`, `GestureEvent`, `classify(`, `rearm(`, `beginShatter`, `burstStartMs`, `stepTimeSec`, `targets.normal`, `FIST_HOLD_MS`, `OPEN_PALM_HOLD_MS`, `TRIGGER_COOLDOWN_MS`, `RETURN_COOLDOWN_MS`, `SHATTER_CRACK_MS`, `SHATTER_SEPARATE_MS`, `STEP_RATE`). It must skip its own file, for example by building the term list from fragments, so that the test file itself does not match.
    - Check that `git diff --stat` shows no change to existing shader files, `HandTracker.ts`, `InferenceScheduler.ts` or `Recorder.ts`.
    - Run `npm run build` and `npm test`. Commit the edited source files, `src/node-fs.d.ts` and `src/removal.test.ts` by name with the message "portal: remove stale references and add removal search test".
    - _Requirements: 10.1, 14.8, 14.9, 15.11, 15.12_

  - [x] 10.2 Adapt the real-photo harness and render portal stills
    - If `$env:TEMP\noircheck` exists, update its scripts (`run.mjs`, `vite.config.mjs` and any helpers) outside the repo, because they relied on the removed Monster mode. The harness should drive the portal from still photos (`p1.jpg`, `p2.jpg`, `p3.jpg`): inject a fixed `PortalView` (or synthetic two-hand L_Pose landmarks) into `FrameState`, then render Normal, portal open with the background on, and portal open with the background off.
    - Check the PNGs by looking at them:
      - The comic image appears only inside the quad.
      - The white border is continuous through the corners.
      - The red / cyan fringes point the same way as the comic image's fringes.
      - The skull is clipped at the portal edge.
      - The closed view is identical to the Normal feed.
    - If the harness folder does not exist, skip this task and say so in the task report.
    - Run `npm run build` and `npm test` in the repo. Commit only the repo files changed while fixing problems found here, if any, with a descriptive message. Never commit the harness files.
    - _Requirements: 10.2, 10.9, 11.1, 11.6, 11.9, 12.6, 13.10_

- [x] 11. Final checkpoint
  - Ensure all tests pass, ask the user if questions arise.
  - `npm run build` exits 0, `npm test` passes, and the removal search test is green.

## Notes

- All tasks are required, including the test tasks. The user asked for everything to be done.
- Task 8.1 is deliberately one atomic task. `FrameState.mode`, the Pipeline, App, GestureDetector, Hints, DebugOverlay and the deleted files depend on each other, and splitting them would leave a broken build. Tasks 2.4, 7.1, 7.7 and 7.8 move as much additive work as possible ahead of it to keep it small.
- Manual verification: the agent cannot run a live camera check. Task 10.2 uses the still-photo harness at `$env:TEMP\noircheck` instead, adapted outside the repo for the removed Monster mode. The user should still check these on the target laptop:
  - Performance: median ≥ 30 fps and hand tracking median ≥ 20 Hz over 10 s with the portal open (1.4, 1.5).
  - The Recorder output (13.1 to 13.7).
  - That Space does nothing (15.3).
  - The network log and storage (14.1 to 14.3).
  - That `assertBaseline` stays quiet during open, close and resize.
- Each task references requirement criteria for traceability. Property tests reference the design's Correctness Properties 1 to 31.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "2.1", "3.1", "4.1"] },
    { "id": 2, "tasks": ["2.2", "2.4", "3.2", "4.2", "5.1"] },
    { "id": 3, "tasks": ["2.3", "3.3", "4.3", "5.2", "7.1", "7.2", "7.8"] },
    { "id": 4, "tasks": ["3.4", "4.4", "5.3", "7.3", "7.6", "7.7"] },
    { "id": 5, "tasks": ["3.5", "4.5", "5.4", "7.4"] },
    { "id": 6, "tasks": ["3.6", "4.6", "5.5", "7.5"] },
    { "id": 7, "tasks": ["3.7", "4.7", "5.6"] },
    { "id": 8, "tasks": ["3.8", "5.7"] },
    { "id": 9, "tasks": ["3.9"] },
    { "id": 10, "tasks": ["3.10"] },
    { "id": 11, "tasks": ["3.11"] },
    { "id": 12, "tasks": ["3.12"] },
    { "id": 13, "tasks": ["8.1"] },
    { "id": 14, "tasks": ["8.2", "8.3", "8.4"] },
    { "id": 15, "tasks": ["8.5"] },
    { "id": 16, "tasks": ["10.1"] },
    { "id": 17, "tasks": ["10.2"] }
  ]
}
```
