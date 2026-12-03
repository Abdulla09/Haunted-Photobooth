# Requirements Document

## Introduction

The Portal gesture is the only way to show the halftone comic effect in the Haunted Photobooth. The app always runs in Normal_Mode and shows the plain mirrored camera feed. The user forms a rectangular frame with both hands (each hand an L shape: thumb and index extended, middle, ring and pinky curled). The area inside the frame shows the live comic render (comic background, comic figure, skull, print grade); everything outside stays the plain mirrored camera feed. Dropping the frame closes the portal.

This change of plan removes the previous trigger path completely:

- Fist and open-palm detection (`src/gesture/classify.ts`, the fist / open-palm hold timers, `trigger` / `return` events and `rearm()` in `GestureDetector`).
- The full-screen Monster mode switch: `ModeController` (states `normal`, `transitioning`, `monster`), `TransitionDriver` / `ImmediateDriver`, `PresentPass` (which only presented `targets.grade` in Monster mode) and the Space key shortcut that dispatched `trigger` / `return`.
- The Shatter transition: `ShatterPass`, `src/shaders/shatter.frag.glsl`, and `src/shatter/` (`ShatterDriver`, `timeline`, `wedges`), plus `SteppedClock`, which only drove the Shatter timeline.
- The tests of the removed code and the `CONFIG` keys used only by it.

Grounding in the current code (verified with grep):

- `HandTracker` already runs HandLandmarker with `NUM_HANDS = 2` and publishes all tracked hands in `HandResult.hands`. It also publishes `HandResult.landmarks`, the hand chosen by `primaryHandIndex`. After the removal, `HandResult.landmarks` is read only by `DebugOverlay` (hand skeleton drawing). To keep two-hand tracking exactly as it is, `HandTracker`, `HandResult` and `primaryHandIndex` (with `primaryHand.test.ts`) stay unchanged; the Portal reads `HandResult.hands`.
- `classify()` is used only by `GestureDetector`, `App` (debug gesture label) and `DebugOverlay` (the `GestureClass` type). It is deleted with its test; the Frame_Pose_Classifier is a new function that applies the same tip-versus-PIP distance-to-wrist test.
- `ShatterPass` is used only by `Pipeline`; `shatter.frag.glsl` only by `ShatterPass`; `src/shatter/*` only by `ShatterPass`, `Pipeline` and `App`; `TransitionDriver` only by `ModeController`, its test and `ShatterDriver`; `present.frag.glsl` only by `PresentPass`; `SteppedClock` and `CONFIG.STEP_RATE` only by `App` to advance the Shatter driver. `src/app/rng.ts` stays because `filmMath.ts` uses it. `fullscreen.vert.glsl` stays because other passes use it.
- `Pipeline` renders the Comic_Scene (`ComicBackgroundPass`, `ComicFigurePass`, `SkullPass` into `targets.monster`, then `ComicGradePass` into `targets.grade`) on twos at 12 fps. Today the four Comic_Scene passes gate themselves with `frame.mode !== 'normal'` in `enabled()`. Because the mode field is removed, those four `enabled()` checks are the only change inside existing comic pass files: the Pipeline alone decides when the Comic_Scene runs.
- `Hints` shows a fist icon in Normal mode and a palm icon in Monster mode, driven by `ModeController`. With the fist removed, the hint shows a frame-gesture icon instead, driven by the Portal_Controller.
- `Recorder` captures the Output_Canvas through `captureStream`, so the portal is recorded if it is drawn to the Output_Canvas.

Out of scope: the existing haunted-photobooth spec, the comic pass shaders, the Recorder, the background toggle (B key and button) behaviour, the debug toggle (D key), and HandTracker output.

## Glossary

- **App**: The Haunted Photobooth browser application (`src/app/App.ts`) that owns the per-frame loop.
- **Normal_Mode**: The only display state of the App after this change. Outside the Portal (and everywhere while the Portal is closed) the Output_Canvas shows the plain mirrored camera feed.
- **Hand_Tracker**: The existing MediaPipe HandLandmarker wrapper in `src/inference/HandTracker.ts`.
- **Inference_Scheduler**: The existing time-sliced inference loop in `src/inference/InferenceScheduler.ts`.
- **Gesture_Detector**: The existing hold-timer state machine in `src/gesture/GestureDetector.ts`, rewritten by this feature to detect only the Frame_Gesture.
- **Frame_Pose_Classifier**: A new pure function that decides whether one hand's 21 landmarks form an L_Pose.
- **L_Pose**: A hand pose with the thumb extended, the index finger extended, and the middle, ring and pinky fingers curled, using a tip-versus-PIP distance-to-wrist test (the same test the deleted `classify()` used).
- **Frame_Gesture**: Two tracked hands, each in L_Pose, held for at least Frame_Hold_Ms.
- **Frame_Hold_Ms**: The configured hold time for the Frame_Gesture, stored in `CONFIG`; default 300 ms, accepted range 100 ms to 1000 ms inclusive.
- **Portal_Close_Cooldown_Ms**: The configured minimum time between a Portal close and the next Portal open, stored in `CONFIG`; default 300 ms, accepted range 0 ms to 2000 ms.
- **Hand_Stale_Ms**: The existing App constant `HAND_STALE_MS` (500 ms); a hand sample older than this is treated as no hands.
- **Corner_Points**: The four landmarks that define the Portal: index tip (landmark 8) and thumb tip (landmark 4) of each of the two hands.
- **Mirror_Transform**: The mapping from unmirrored normalized landmark coordinates (x right, y down) to Screen_Space: `x_screen = 1 - x`, `y_screen = y`.
- **Screen_Space**: Normalized mirrored display coordinates in [0, 1] x [0, 1], x to the right, y down, matching the existing `personCenter` convention.
- **GL_Space**: Output_Canvas pixel coordinates with the origin at the bottom-left and y up.
- **Corner_Orderer**: A new pure function that sorts the four Corner_Points into Convex_Order.
- **Convex_Order**: An ordering of four points such that consecutive edges form a simple (non-self-intersecting) quadrilateral with a consistent winding direction.
- **Cycle_Aligner**: A new pure function (`alignCycle`) that takes the Convex_Order corners of the current frame and the previous smoothed Portal_Quad and returns the cyclic rotation of the current corners (winding direction unchanged, no reflection) with the least summed squared distance to the previous smoothed Portal_Quad; ties keep rotation 0, and with no previous smoothed Portal_Quad it returns the corners unchanged.
- **Corner_Smoother**: A new per-corner filter (One Euro filter) that smooths the Portal_Quad corners over time.
- **Quad_Validator**: A new pure function that rejects Degenerate_Quads.
- **Degenerate_Quad**: A quadrilateral whose area is below Min_Quad_Area, whose shortest-side-to-longest-side ratio is below Min_Aspect_Ratio, or whose edges self-intersect.
- **Min_Quad_Area**: The configured minimum Portal_Quad area as a fraction of the Screen_Space area, stored in `CONFIG`; default 0.02, accepted range 0.001 to 0.25 inclusive.
- **Min_Aspect_Ratio**: The configured minimum ratio of the shortest Portal_Quad side to the longest side, stored in `CONFIG`; default 0.25, accepted range 0.05 to 1.0 inclusive.
- **Portal_Quad**: The smoothed, validated, convex-ordered four corners in Screen_Space that define the Portal for the current frame.
- **Portal**: The region inside the Portal_Quad (scaled by Portal_Scale) where the Monster_Render is shown.
- **Portal_Controller**: A new state machine that owns the Portal lifecycle (closed, opening, open, closing), the Grace_Period, and Portal_Scale.
- **Grace_Period**: 200 ms (configurable in `CONFIG`) during which an open Portal stays open with its last Portal_Quad after the Frame_Gesture stops being detected.
- **Portal_Scale**: A value in [0, 1] that scales the Portal_Quad about its centroid; 0 means fully closed and 1 means fully open.
- **Portal_Anim_Ms**: The duration of the open and close scale animation, 150 ms (configurable in `CONFIG`).
- **Point_In_Quad_Test**: The test that decides whether a pixel is inside the scaled Portal_Quad, implemented identically in TypeScript (for tests) and in GLSL (for rendering).
- **Comic_Scene**: The existing `Pipeline.comicScene` pass list: `ComicBackgroundPass`, `ComicFigurePass`, `SkullPass`, `ComicGradePass`.
- **Monster_Render**: The contents of `targets.grade` after the Comic_Scene has run (the graded comic image with the skull).
- **Normal_Feed**: The plain mirrored camera feed as drawn by `FeedPass`.
- **Portal_Composite_Pass**: A new render pass in `src/passes/` with its shader in `src/shaders/` that composites the Monster_Render inside the Portal and the Normal_Feed outside it, and draws the Portal_Border.
- **Portal_Border**: A thin glowing white (#FFFFFF) line along the edges of the scaled Portal_Quad with a slight red / cyan offset (print cyan #22B8D8 and print red #BE121D) matching the ComicGradePass misregistration.
- **Pipeline**: The existing pass sequencer in `src/passes/Pipeline.ts`.
- **Frame_State**: The existing per-frame `FrameState` interface in `src/passes/Pass.ts`.
- **Twos_Clock**: The existing 12 fps frame index from `src/passes/twos.ts` (`twosIndex`, `shouldRenderTwos`).
- **Background_Toggle**: The existing background-effect setting, toggled by the B key and the `BackgroundToggle` button and persisted by `backgroundPref`; on shows the comic background, off shows the plain mirrored camera image under the shared colour grade.
- **Recorder**: The existing Output_Canvas recorder in `src/recorder/Recorder.ts`.
- **Hints**: The existing icon-only hint element (`#hint`, `src/ui/Hints.ts`) outside the Output_Canvas.
- **Debug_Overlay**: The existing debug overlay (`src/ui/DebugOverlay.ts`), toggled with the D key and never recorded.
- **Output_Canvas**: The WebGL2 canvas that the App draws to and the Recorder captures.
- **Removed_Code**: The files and symbols deleted by Requirement 15.

## Requirements

### Requirement 1: Two-hand tracking within budget

**User Story:** As a user, I want both of my hands tracked every inference tick, so that the app can recognise a frame made with two hands without slowing down.

#### Acceptance Criteria

1. WHEN the Hand_Tracker completes an inference call, THE Hand_Tracker SHALL publish in `HandResult.hands` one entry of 21 landmarks for each tracked hand, with between 0 and 2 entries, in tracker order, and with an empty `HandResult.hands` and a null `HandResult.landmarks` when no hand is tracked.
2. WHILE the hand model is loaded and the camera video has a decoded frame, THE Inference_Scheduler SHALL run hand tracking exactly once on every inference tick, before the single segmentation or face slot of that tick.
3. THE Inference_Scheduler SHALL set the tick period to at least 1.5 times the sum of the measured average hand tracking cost (with up to 2 hands) and the costliest available slot model, bounded to the range 30 ms to 100 ms.
4. WHILE the Portal is open with two hands visible in the camera, THE App SHALL render the Output_Canvas at a median of at least 30 frames per second over a 10 second window on the target mid-range laptop with an integrated GPU.
5. WHILE the Portal is open with two hands visible in the camera, THE Inference_Scheduler SHALL keep the hand tracking rate at a median of at least 20 Hz over a 10 second window on the target mid-range laptop with an integrated GPU.
6. WHEN the Hand_Tracker publishes a result with one or more tracked hands, THE Hand_Tracker SHALL set `HandResult.landmarks` to the hand selected by `primaryHandIndex` (the hand with the highest handedness score, ties to the first in tracker order), unchanged from the current behaviour, for use by the Debug_Overlay hand skeleton only.
7. IF hand tracking throws on 3 consecutive inference calls, THEN THE Inference_Scheduler SHALL disable hand tracking, stop publishing hand results, report the hand model as unavailable, and keep the segmentation and face models running.

### Requirement 2: L_Pose classification

**User Story:** As a user, I want each hand's L shape to be recognised reliably, so that my two-handed frame is detected.

#### Acceptance Criteria

1. WHEN a hand with at least 21 landmarks satisfies all of the following, using the 2D Euclidean distance over the normalized x and y coordinates only (z ignored) and strict inequalities, THE Frame_Pose_Classifier SHALL classify the hand as L_Pose: (a) the index tip (landmark 8) is farther from the wrist (landmark 0) than the index PIP (landmark 6); (b) the middle tip (12), ring tip (16) and pinky tip (20) are each closer to the wrist than their PIPs (10, 14 and 18 respectively); (c) the thumb tip (landmark 4) is farther from the pinky MCP (landmark 17) than the thumb IP (landmark 3).
2. WHEN a hand's landmarks fail any one of conditions (a), (b) or (c) of criterion 2.1, including the case where a compared pair of distances is exactly equal, THE Frame_Pose_Classifier SHALL classify the hand as not L_Pose.
3. IF a hand has fewer than 21 landmarks, THEN THE Frame_Pose_Classifier SHALL classify the hand as not L_Pose and return normally without throwing an exception.
4. IF all four finger tips (8, 12, 16, 20) are closer to the wrist than their PIPs, or all four are farther from the wrist than their PIPs, THEN THE Frame_Pose_Classifier SHALL classify the hand as not L_Pose (a curled fist or a flat open hand is never an L_Pose).
5. IF any x or y coordinate of landmarks 0, 3, 4, 6, 8, 10, 12, 14, 16, 17, 18 or 20 is NaN or infinite, THEN THE Frame_Pose_Classifier SHALL classify the hand as not L_Pose and return normally without throwing an exception.
6. THE Frame_Pose_Classifier SHALL return the same result for the same landmark input on every call, SHALL leave the input landmark array unmodified, and SHALL base its result only on landmarks 0, 3, 4, 6, 8, 10, 12, 14, 16, 17, 18 and 20, independent of the hand's left or right label, call order and the landmarks beyond index 20.
7. THE Frame_Pose_Classifier SHALL be a pure function in `src/gesture/` with no dependency on the deleted `classify()` function or the `GestureClass` type.

### Requirement 3: Frame_Gesture detection

**User Story:** As a user, I want the frame gesture to require a short deliberate hold, so that the portal does not flicker open by accident.

#### Acceptance Criteria

1. WHEN the Gesture_Detector receives an update in which the hand list contains exactly two hands that the Frame_Pose_Classifier both classifies as L_Pose, and every update since the Frame_Gesture hold timer last restarted also had both hands in L_Pose, and the elapsed time from the hold timer start to the injected `nowMs` of the current update is greater than or equal to Frame_Hold_Ms, THE Gesture_Detector SHALL report the Frame_Gesture as active on that update.
2. WHILE the Frame_Gesture is active, THE Gesture_Detector SHALL keep reporting the Frame_Gesture as active on every update in which the hand list still contains exactly two hands that are both classified as L_Pose, with no re-latching and no hold restart.
3. IF an update has fewer or more than two hands in the hand list, or either hand is not classified as L_Pose (including a hand with fewer than 21 landmarks), THEN THE Gesture_Detector SHALL clear the current run of two-L_Pose updates and report the Frame_Gesture as not active on that update, so that the hold is measured from the `nowMs` of the first update of the next run of two-L_Pose updates. IF the injected `nowMs` is lower than the `nowMs` of the previous update (or is not a number), THEN THE Gesture_Detector SHALL report the Frame_Gesture as not active on that update and SHALL start a new run at that update's `nowMs` when the update shows two L_Pose hands, or clear the run otherwise.
4. WHEN the App starts a display frame, THE App SHALL pass `HandResult.hands` from the latest hand sample to the Gesture_Detector as the hand list, or an empty hand list when no sample exists or the sample is older than Hand_Stale_Ms.
5. THE Gesture_Detector SHALL take only the hand list and the injected `nowMs` as update inputs, with no mode parameter, and SHALL report exactly one of active or not active for the Frame_Gesture on every update.
6. THE Gesture_Detector SHALL emit no `trigger` or `return` events and SHALL expose no `rearm()` method.
7. THE Gesture_Detector SHALL read Frame_Hold_Ms from `CONFIG`, with a default of 300 ms and an accepted range of 100 ms to 1000 ms inclusive.
8. WHEN an update arrives with the elapsed hold time below Frame_Hold_Ms (for example Frame_Hold_Ms minus 1 ms) while both hands are in L_Pose, THE Gesture_Detector SHALL report the Frame_Gesture as not active on that update.
9. FOR ALL sequences of hand lists and non-decreasing `nowMs` values, THE Gesture_Detector SHALL report the Frame_Gesture as active on exactly the updates where the current run of consecutive two-L_Pose updates started at least Frame_Hold_Ms earlier (model-based property against a reference run-length model).

### Requirement 4: Portal open conditions and reopen cooldown

**User Story:** As a user, I want the portal to open only for a held, valid frame and not to re-open instantly after closing, so that it feels deliberate.

#### Acceptance Criteria

1. WHILE the Portal is closed, WHEN a Portal_Controller update finds all of the following true: the Gesture_Detector reports the Frame_Gesture as active on that update, the Quad_Validator accepts the convex-ordered, smoothed Portal_Quad of that same update, and either no close time is recorded or the update's injected `nowMs` minus the recorded close time is greater than or equal to Portal_Close_Cooldown_Ms, THE Portal_Controller SHALL set the Portal state to opening in that same update, with Portal_Scale 0 at that `nowMs`, and start the open animation of Requirement 9.1.
2. WHILE the Portal is closed, IF on an update the Frame_Gesture is not active, or the Quad_Validator rejects the Portal_Quad, or a close time is recorded and the update's `nowMs` minus that close time is strictly less than Portal_Close_Cooldown_Ms, THEN THE Portal_Controller SHALL keep the Portal state closed and Portal_Scale at exactly 0 on that update, and SHALL NOT use that update's corners as the Portal_Quad for rendering.
3. WHEN the Portal state becomes closed by the close animation of Requirement 9.6, THE Portal_Controller SHALL record the injected `nowMs` of that update as the close time, replacing any earlier recorded close time, and SHALL NOT set the Portal state to opening on that same update or on any later update whose `nowMs` minus the close time is strictly less than Portal_Close_Cooldown_Ms (with Portal_Close_Cooldown_Ms of 0, the earliest reopen is the next update after the close).
4. THE App SHALL store Portal_Close_Cooldown_Ms in `CONFIG` as a number of milliseconds with a default of 300 ms and an accepted range of 0 ms to 2000 ms inclusive; IF the configured value is below 0 ms or above 2000 ms, THEN THE Portal_Controller SHALL use the nearest bound (0 ms or 2000 ms), and IF the configured value is not a finite number, THEN THE Portal_Controller SHALL use the 300 ms default.
5. IF the Gesture_Detector keeps reporting the Frame_Gesture as active and the Quad_Validator keeps accepting the Portal_Quad on every update from the close through the end of Portal_Close_Cooldown_Ms, THEN THE Portal_Controller SHALL set the Portal state to opening on the first update whose `nowMs` minus the recorded close time is greater than or equal to Portal_Close_Cooldown_Ms, without requiring the Frame_Gesture to go inactive and its Frame_Hold_Ms hold to restart.
6. WHEN the App starts, THE Portal_Controller SHALL start in the closed state with Portal_Scale 0 and no recorded close time, so that the first update meeting the Frame_Gesture and Quad_Validator conditions of criterion 4.1 opens the Portal with no Portal_Close_Cooldown_Ms delay.
7. IF the hand model is reported as unavailable (Requirement 1.7, or the hand model fails to load at startup), THEN THE App SHALL pass an empty hand list to the Gesture_Detector on every display frame, THE Portal_Controller SHALL keep the Portal state closed and Portal_Scale at 0 (or, if the Portal was opening or open when the hand model became unavailable, close it through the Grace_Period and close animation of Requirements 9.3 and 9.5), and THE App SHALL keep showing the Normal_Feed on the whole Output_Canvas with no error text, icon or overlay drawn on the Output_Canvas.

### Requirement 5: Corner extraction and mirroring

**User Story:** As a user, I want the portal corners to sit exactly on my fingertips on screen, so that the effect looks attached to my hands.

#### Acceptance Criteria

1. WHEN the Frame_Gesture is active and the App starts a display frame, THE Portal_Controller SHALL take the four Corner_Points from the most recent `HandResult.hands` available at the start of that frame: the index tip (landmark 8) and the thumb tip (landmark 4) of each of the two tracked hands, using only each landmark's normalized x and y and ignoring z.
2. THE Portal_Controller SHALL convert each Corner_Point to Screen_Space with the Mirror_Transform (`x_screen = 1 - x`, `y_screen = y`) before the Corner_Orderer runs. Coordinates outside [0, 1] SHALL be passed through unclamped.
3. FOR ALL points with finite coordinates in [0, 1] x [0, 1], applying the Mirror_Transform twice SHALL return the original point within 1e-12 on each coordinate (round-trip property).
4. THE Portal_Composite_Pass SHALL convert Screen_Space corners to GL_Space with the same video-to-canvas mapping that `FeedPass` uses to place the mirrored video on the Output_Canvas. Width and height SHALL be the Output_Canvas drawing-buffer size in pixels for the current frame, including the first frame after a resize. When the Output_Canvas and the video share an aspect ratio, the mapping reduces to `x_px = x_screen * width`, `y_px = (1 - y_screen) * height`.
5. WHEN a Corner_Point is converted to GL_Space, THE Portal_Composite_Pass SHALL place it within 1 Output_Canvas pixel of the position where `FeedPass` draws the same video point on the Output_Canvas.
6. FOR ALL Screen_Space points in [0, 1] x [0, 1] and all Output_Canvas sizes from 1 x 1 to 4096 x 4096 pixels, converting to GL_Space and back SHALL return the original point within 1e-6 on each Screen_Space coordinate (round-trip property).

### Requirement 6: Corner ordering

**User Story:** As a developer, I want the four corners always ordered into a convex loop, so that the portal never renders as a bow-tie.

#### Acceptance Criteria

1. WHEN the Corner_Orderer is called with exactly four Screen_Space points, THE Corner_Orderer SHALL return a new list of those same four points as a permutation in Convex_Order. The winding SHALL give a strictly positive signed area under the shoelace formula in Screen_Space coordinates (x right, y down), which appears clockwise on screen. The first point SHALL be the point with the smallest y_screen, with ties broken by the smallest x_screen.
2. FOR ALL sets of four points in convex position (each point is a vertex of the convex hull of the four and no three points are collinear), THE Corner_Orderer SHALL return a quadrilateral whose four edges do not self-intersect and whose four consecutive edge cross products (edge i × edge i+1, indices taken modulo 4) are all strictly positive.
3. FOR ALL inputs of four points, THE Corner_Orderer SHALL return a multiset of points equal to the input multiset, with each coordinate bit-identical to its input value, and SHALL leave the input list and its points unmodified (invariant).
4. FOR ALL permutations of the same four points, THE Corner_Orderer SHALL return the identical sequence of points, including the same first point as defined in criterion 6.1 (confluence).
5. WHEN new Corner_Points are available for a frame, THE Corner_Orderer SHALL order them in that same frame, and THE Cycle_Aligner SHALL then rotate them cyclically, before the Corner_Smoother receives them, so that the Corner_Smoother receives only Convex_Order corners (a cyclic rotation of a Convex_Order keeps the same winding and stays simple).
6. IF the four input points are not in convex position (one point lies inside or on the triangle formed by the other three, three or more points are collinear, or two or more points coincide), THEN THE Corner_Orderer SHALL return a permutation of the input without throwing, still satisfying criteria 6.3 and 6.4. Rejection of the resulting quadrilateral SHALL be left to the Quad_Validator (Requirement 8).
7. IF any input coordinate is NaN or infinite, THEN THE Corner_Orderer SHALL return a permutation of the input without throwing, and the Quad_Validator SHALL reject the resulting Portal_Quad under criterion 8.4.

### Requirement 7: Corner smoothing

**User Story:** As a user, I want the portal edges steady, so that small tracking noise does not make the frame jitter.

#### Acceptance Criteria

1. THE Corner_Smoother SHALL filter each of the four corner positions (positions 0 to 3 of the Corner_Orderer output after the Cycle_Aligner has rotated it) independently, so that a change of which corner the Corner_Orderer puts first does not blend any corner toward its neighbour. It SHALL filter the x and y coordinates of each corner in Screen_Space independently with a One Euro filter whose minimum cutoff (Hz), beta and derivative cutoff (Hz) are read from `CONFIG`. It SHALL take the elapsed time between updates only from the injected `nowMs`.
2. WHEN the Corner_Smoother receives its first update after construction or after a reset, THE Corner_Smoother SHALL return the input corners unchanged (absolute difference at most 1e-9 per coordinate).
3. WHEN the Corner_Smoother receives the same input point on every update for a corner, THE Corner_Smoother SHALL return that point, within 1e-9 per coordinate, on every update, the first included (fixed-point property).
4. FOR ALL finite input sequences with strictly increasing `nowMs`, THE Corner_Smoother SHALL return each output coordinate of each corner within the closed range [minimum, maximum] of the input values received for that coordinate and corner since the last reset (no overshoot).
5. WHILE the input for a corner holds a fixed point plus independent uniform noise of amplitude ±0.005 Screen_Space units, updated at 30 Hz for 300 updates with the `CONFIG` default parameters, THE Corner_Smoother SHALL produce output coordinates whose standard deviation over updates 31 to 300 is at most 50% of the input standard deviation over the same updates.
6. WHEN the Portal state becomes closed by the close animation of Requirement 9.6, THE Corner_Smoother SHALL discard its filter state for all four corners, so that the first update after the next opening returns the new raw corners as in criterion 7.2.
7. IF an update's `nowMs` is less than or equal to the `nowMs` of the previous accepted update, THEN THE Corner_Smoother SHALL return the previous output corners unchanged and leave its filter state unchanged.
8. IF any input corner coordinate is not a finite number, THEN THE Corner_Smoother SHALL leave its filter state unchanged and return the unfiltered input corners, so that the Quad_Validator rejects the Portal_Quad under criterion 8.4.

### Requirement 8: Degenerate quad rejection

**User Story:** As a user, I want impossible or tiny frames ignored, so that the portal only appears for a real rectangle made with my hands.

#### Acceptance Criteria

1. IF the absolute area of the convex-ordered Portal_Quad, computed in Screen_Space where the full Screen_Space area equals 1.0, is strictly less than Min_Quad_Area, THEN THE Quad_Validator SHALL reject the Portal_Quad, where Min_Quad_Area defaults to 0.02 and accepts configured values from 0.001 to 0.25 inclusive (a Portal_Quad whose area equals Min_Quad_Area is not rejected by this criterion).
2. IF the ratio of the shortest to the longest of the four Portal_Quad side lengths, each measured as the Euclidean distance between consecutive corners in Screen_Space, is strictly less than Min_Aspect_Ratio, THEN THE Quad_Validator SHALL reject the Portal_Quad, where Min_Aspect_Ratio defaults to 0.25 and accepts configured values from 0.05 to 1.0 inclusive (a ratio equal to Min_Aspect_Ratio is not rejected by this criterion).
3. IF either pair of non-adjacent Portal_Quad edges intersects, or any of the four consecutive edge cross products is zero or has a sign different from the other three, THEN THE Quad_Validator SHALL reject the Portal_Quad.
4. IF any of the eight Portal_Quad coordinates is NaN, positive infinity or negative infinity, THEN THE Quad_Validator SHALL reject the Portal_Quad without evaluating criteria 8.1 to 8.3.
5. WHILE the Portal is closed, IF the Quad_Validator rejects the Portal_Quad, THEN THE Portal_Controller SHALL keep the Portal state closed and Portal_Scale at 0 for that frame, even when the Frame_Gesture is active.
6. WHILE the Portal is open, IF the Quad_Validator rejects the Portal_Quad, THEN THE Portal_Controller SHALL treat that frame as a tracking drop: it SHALL keep displaying the last accepted Portal_Quad, start the Grace_Period of Requirement 9 if one is not already running, and begin closing only after the Grace_Period (200 ms by default) passes with no accepted Portal_Quad and active Frame_Gesture.
7. WHEN the Corner_Smoother produces smoothed corners for a frame, THE Quad_Validator SHALL evaluate those convex-ordered, smoothed corners before the Portal_Controller uses them to open the Portal or update the Portal_Quad.
8. WHEN a Portal_Quad meets none of the rejection conditions in criteria 8.1 to 8.4, THE Quad_Validator SHALL accept it and return the same four corners in the same order with unchanged coordinates.
9. IF the Quad_Validator rejects a Portal_Quad, THEN THE Portal_Controller SHALL leave the last accepted Portal_Quad unchanged and SHALL NOT use any corner of the rejected Portal_Quad for rendering.

### Requirement 9: Portal lifecycle and grace period

**User Story:** As a user, I want the portal to survive brief tracking drops and close cleanly when I drop my hands, so that it feels stable but responsive.

#### Acceptance Criteria

1. WHEN the Portal opens, THE Portal_Controller SHALL set the Portal state to opening with Portal_Scale equal to 0 at the opening `nowMs`, increase Portal_Scale monotonically (never decreasing between updates) until it equals exactly 1 at the first update whose `nowMs` is at least the opening `nowMs` plus Portal_Anim_Ms (150 ms by default), and then set the Portal state to open, scaling the Portal_Quad about its centroid (the mean of its four corners).
2. WHILE the Portal is opening or open and the Frame_Gesture is active with a Portal_Quad accepted by the Quad_Validator, THE Portal_Controller SHALL replace the Portal_Quad with the current smoothed corners on every update call.
3. WHILE the Portal is opening or open and the Frame_Gesture is not active or the Quad_Validator rejects the Portal_Quad, THE Portal_Controller SHALL keep the last accepted Portal_Quad unchanged, measure the Grace_Period (200 ms by default) from the `nowMs` of the first update in the current run of failing updates, and continue any opening animation towards Portal_Scale 1.
4. WHEN the Frame_Gesture is active with an accepted Portal_Quad at an update whose `nowMs` is no more than the Grace_Period after the start of the current run of failing updates, THE Portal_Controller SHALL keep the Portal state opening or open without lowering Portal_Scale, resume updating the Portal_Quad as in criterion 9.2, and discard the running Grace_Period so that a later drop starts a new full Grace_Period.
5. WHEN an update arrives whose `nowMs` is more than the Grace_Period after the start of the current run of failing updates, with no update in that run having an active Frame_Gesture and an accepted Portal_Quad, THE Portal_Controller SHALL set the Portal state to closing, keep the last accepted Portal_Quad, and decrease Portal_Scale monotonically from its current value until it equals exactly 0 at the first update whose `nowMs` is at least the closing start `nowMs` plus Portal_Anim_Ms.
6. WHEN the close animation reaches Portal_Scale 0, THE Portal_Controller SHALL set the Portal state to closed in that same update. This close starts the Portal_Close_Cooldown_Ms of criterion 4.3 and the Corner_Smoother reset of criterion 7.6.
7. IF the Frame_Gesture becomes active with an accepted Portal_Quad while the Portal state is closing, THEN THE Portal_Controller SHALL continue the close animation to Portal_Scale 0 and the closed state, and SHALL NOT reopen the Portal before Portal_Close_Cooldown_Ms has elapsed after the close.
8. THE Portal_Controller SHALL take time only from the injected `nowMs`, reading no other clock, so that two runs with identical sequences of inputs and `nowMs` values produce identical sequences of Portal states, Portal_Scale values and Portal_Quads.
9. IF an update receives a `nowMs` that is not a finite number or is less than the previous update's `nowMs`, THEN THE Portal_Controller SHALL treat the elapsed time for that update as 0 ms, leaving the Portal state, Portal_Scale, the Grace_Period start and the animation start times unchanged.
10. FOR ALL input sequences, THE Portal_Controller SHALL keep Portal_Scale within [0, 1] (invariant), with Portal_Scale equal to 0 whenever the Portal state is closed and equal to 1 whenever the Portal state is open.

### Requirement 10: Portal compositing

**User Story:** As a user, I want to see the comic-book world only inside my hand frame, so that it looks like a portal into a halftone comic.

#### Acceptance Criteria

1. THE Portal_Composite_Pass SHALL be a new RenderPass in its own file under `src/passes/`, with its GLSL in its own file under `src/shaders/`, and SHALL leave every existing shader file unchanged.
2. WHILE the Portal is open or animating, THE Portal_Composite_Pass SHALL draw each Output_Canvas pixel whose centre passes the Point_In_Quad_Test from the Monster_Render pixel at the same Output_Canvas position, with no offset, scaling or flipping, and SHALL draw every other pixel with the same value that `FeedPass` produces for that pixel. Pixels covered by the Portal_Border of Requirement 11 are the only exception.
3. WHEN the Portal_Composite_Pass runs, THE Portal_Composite_Pass SHALL receive as shader uniforms the four Portal_Quad corners for the current display frame, already scaled by the current Portal_Scale about the Portal_Quad centroid and converted to GL_Space with the current Output_Canvas width and height (including the first frame after a resize).
4. THE Point_In_Quad_Test SHALL classify a pixel centre as inside when the signed edge-function value of that pixel centre is greater than or equal to 0 for all four edges of the convex Portal_Quad, after the signs are normalised by the quad's winding direction, so that clockwise and counter-clockwise corner orders give the same result and points exactly on an edge count as inside.
5. FOR ALL convex Portal_Quads with corners in [-width, 2·width] x [-height, 2·height] GL_Space pixels and all sample points in the same range, the TypeScript Point_In_Quad_Test (`pointInQuad`, double precision) SHALL return exactly the same result as a statement-for-statement TypeScript transcription of the GLSL Point_In_Quad_Test formula evaluated in double precision, for every sample point farther than 1e-4 pixels from all edge lines of the quad (model-based property). FOR the same quads with Output_Canvas sizes up to 1280 x 720 pixels, the same transcription with every intermediate value rounded to float32 (`Math.fround`, modelling GLSL highp float) SHALL return the same result as `pointInQuad` for every sample point farther than 1e-2 pixels from all edge lines. The GLSL source and the transcription SHALL be kept in sync by a test that compares the GLSL source text with a canonical copy.
6. FOR ALL convex Portal_Quads with nonzero area, the Point_In_Quad_Test SHALL return inside for the quad centroid and outside for every point outside the axis-aligned bounding box of the quad.
7. WHILE the Portal is closed, THE Pipeline SHALL render with the Normal pass list only (`FeedPass` to the default framebuffer) and SHALL not run the Portal_Composite_Pass, so that every Output_Canvas pixel is identical to the output the current code produces in Normal mode for the same camera frame.
8. IF Portal_Scale is 0 while the Portal is animating, THEN THE Portal_Composite_Pass SHALL draw the Normal_Feed for every Output_Canvas pixel, with no Monster_Render pixel visible.
9. IF part of the scaled Portal_Quad lies outside the Output_Canvas, THEN THE Portal_Composite_Pass SHALL composite only the Output_Canvas pixels whose centres pass the Point_In_Quad_Test, with no error and no change to the Portal state.

### Requirement 11: Portal border

**User Story:** As a user, I want a thin glowing comic-style edge on the portal, so that the frame reads clearly and matches the print look.

#### Acceptance Criteria

1. WHILE the Portal is open or animating and Portal_Scale is greater than 0, THE Portal_Composite_Pass SHALL draw the Portal_Border along all four edges of the scaled Portal_Quad, continuous through the four corners with no gap between adjacent edges.
2. THE Portal_Composite_Pass SHALL draw the Portal_Border core centred on each edge of the scaled Portal_Quad, with a total width between 2 and 4 Output_Canvas pixels measured perpendicular to the edge and full border opacity across that width.
3. THE Portal_Composite_Pass SHALL keep the Portal_Border core width and glow width in Output_Canvas pixels the same for every Portal_Quad size, every Portal_Scale value greater than 0 and every Output_Canvas resolution.
4. THE Portal_Composite_Pass SHALL draw an antialiased glow outside the core on both sides of each edge, with opacity that decreases monotonically from full opacity at the core boundary to 0 at most 8 Output_Canvas pixels beyond the core boundary, and SHALL leave every pixel farther than (half the core width + 8) Output_Canvas pixels from all four edges unchanged by the Portal_Border.
5. THE Portal_Composite_Pass SHALL draw a red (#BE121D) copy of the Portal_Border shifted by the red-plate misregistration offset that ComicGradePass uses for the current Twos_Clock index, and a cyan (#22B8D8) copy shifted by the negative of that offset, so that the two copies are at most 3.2 Output_Canvas pixels apart (each offset at most 1.6 pixels) and the offset changes only when the Twos_Clock index changes.
6. THE Portal_Composite_Pass SHALL draw the Portal_Border on top of the composited result, covering both the Monster_Render pixels inside the Portal and the Normal_Feed pixels outside it.
7. WHILE the Portal is closed or Portal_Scale equals 0, THE Portal_Composite_Pass SHALL draw no Portal_Border pixels.
8. THE Portal_Composite_Pass SHALL draw the Portal_Border with no text and no glyphs.
9. THE Portal_Composite_Pass SHALL draw the Portal_Border core and the glow in white #FFFFFF, layered glow first, then the cyan copy, then the red copy, then the white core on top, so that the red and cyan copies show as fringes beside the white core.

### Requirement 12: Live comic content inside the Portal

**User Story:** As a user, I want the inside of the portal to be live and on twos, so that I see myself with the skull head moving through the frame.

#### Acceptance Criteria

1. WHILE the Portal_Controller state is opening, open or closing, THE Pipeline SHALL run the Comic_Scene (`ComicBackgroundPass`, `ComicFigurePass` and `SkullPass` into `targets.monster`, then `ComicGradePass` into `targets.grade`) using the existing pass instances, pass order and shaders.
2. WHILE the Portal_Controller state is opening, open or closing, THE Pipeline SHALL run the Comic_Scene only on display frames where at least one of these holds: `shouldRenderTwos` reports a Twos_Clock index different from the index of the last Comic_Scene render, the Portal_Controller state changed from closed to opening in this frame, the Output_Canvas was resized since the previous frame, or the Background_Toggle setting changed since the previous frame. On all other display frames THE Pipeline SHALL leave `targets.grade` unchanged, so that over any 1 second window with no resize, background toggle or Portal open, the Comic_Scene runs 12 times (±1).
3. WHILE the Portal_Controller state is opening, open or closing, THE Portal_Composite_Pass SHALL run once on every display frame, after any Comic_Scene render in that frame, using the current frame's scaled Portal_Quad corners and the current camera frame for the Normal_Feed outside the Portal.
4. WHILE the Portal_Controller state is closed, THE Pipeline SHALL run none of the Comic_Scene passes, starting from the first display frame after the Portal_Controller state becomes closed.
5. WHILE the Portal_Controller state is opening, open or closing, THE SkullPass SHALL fit the skull to the tracked face in 3D with the same fitting inputs and output as the current SkullPass produces for the same face landmarks and Output_Canvas size.
6. WHILE the Portal_Controller state is opening, open or closing, THE Portal_Composite_Pass SHALL show skull pixels from the Monster_Render on the Output_Canvas only at pixels where the Point_In_Quad_Test passes, and show the Normal_Feed (no skull pixels) at every other pixel, including when the tracked face lies partly or fully outside the Portal.
7. WHEN the Portal_Controller state changes from closed to opening, THE Pipeline SHALL run the Comic_Scene in that same display frame before the Portal_Composite_Pass, whatever the Twos_Clock index, so that the first frame with Portal_Scale above 0 shows a Monster_Render made from that frame's camera image and contains no pixels from an earlier Portal session or from uninitialised targets.
8. IF no face is tracked while the Portal_Controller state is opening, open or closing, THEN THE Pipeline SHALL keep running the Comic_Scene on the schedule of criterion 12.2, and the Portal SHALL show the comic background and comic figure with no skull, matching the current Comic_Scene no-face output, with no error shown and no skull held from an earlier frame.
9. WHEN the Comic_Scene runs, THE Pipeline SHALL run each Comic_Scene pass whose `enabled()` returns true, where `ComicBackgroundPass`, `ComicFigurePass` and `ComicGradePass` report enabled on every Comic_Scene run and `SkullPass` reports enabled only when its skull asset is loaded and a face is tracked, with no dependence on a mode field.

### Requirement 13: Recording and background toggle

**User Story:** As a user, I want my recordings to include the portal and the background toggle to keep working, so that the saved clip matches what I saw and I can choose the portal background.

#### Acceptance Criteria

1. WHILE the Recorder is recording and the Portal is open or animating, THE Recorder SHALL capture each recorded frame from the Output_Canvas after the Portal_Composite_Pass has drawn that display frame. Each captured frame SHALL contain the same Monster_Render inside the scaled Portal_Quad, the same Normal_Feed outside it, and the same Portal_Border (including the red / cyan offset copies) as the displayed frame, differing only by video encoding loss.
2. WHILE the Recorder is recording, THE Recorder SHALL push frames at most once every 33 ms, the same as the current Recorder, whether the Portal is closed, opening, open or closing.
3. WHEN the Portal opens, closes, or changes Portal_Scale during an active recording, THE Recorder SHALL continue the same recording without stopping, restarting or splitting it, and SHALL produce one file covering the full configured recording duration (`CONFIG.RECORD_DURATION_MS`).
4. WHILE the Recorder is recording and the Portal is open or animating, THE Recorder SHALL capture only the Output_Canvas and SHALL exclude all DOM overlays and UI controls from the recorded frames.
5. WHILE the Recorder is recording, THE Portal_Composite_Pass SHALL draw the same output it draws when the Recorder is not recording, with no recording-specific marks, overlays or text added to the Portal or the Portal_Border.
6. THE Recorder SHALL hold recording data only in browser memory and SHALL save it only as a single local file download when the recording ends. Portal recordings SHALL send no recording data, camera frames or Portal data over the network.
7. IF the recording fails or the saved file would be empty while the Portal is open or animating, THEN THE Recorder SHALL enter its existing error state with an error indication that the recording could not be saved, and the Portal_Controller SHALL keep its current Portal state and Portal_Scale unchanged.
8. WHEN the user presses the B key (with no Ctrl, Meta or Alt modifier and not a key repeat) or clicks the `BackgroundToggle` button, THE App SHALL flip the Background_Toggle setting, persist the setting with `backgroundPref` and update the button state, as the current code does, in every Portal state.
9. WHILE the Portal is opening, open or closing, THE Comic_Scene SHALL draw the comic background inside the Portal when the Background_Toggle is on, and the plain mirrored camera image under the shared colour grade when the Background_Toggle is off, with the change visible from the first display frame after the toggle.
10. WHILE the Portal is closed, THE App SHALL keep the Output_Canvas identical to the Normal_Feed for both Background_Toggle values.

### Requirement 14: Privacy and UI constraints

**User Story:** As a user, I want the portal to respect the app's privacy and visual rules, so that my camera data stays on my device and the scene stays text-free.

#### Acceptance Criteria

1. THE App SHALL perform all Portal detection (Frame_Pose_Classifier, Gesture_Detector Frame_Gesture), corner ordering, smoothing, validation and rendering (Portal_Composite_Pass, Portal_Border) inside the browser tab, using only the locally served MediaPipe models and WebGL2.
2. WHILE the Frame_Hold_Ms hold timer is running or the Portal is opening, open or closing, THE App SHALL issue zero network requests beyond those the App already issues when the Portal feature is absent, so that no camera frames, landmarks, Portal_Quad corners or Portal state leave the browser, as checked in the browser's network log.
3. THE App SHALL write no camera frames, landmarks, Portal_Quad corners or Portal state to persistent browser storage (local storage, IndexedDB, cookies or cache storage); Portal data SHALL exist only in memory and SHALL be discarded when the page is closed or reloaded.
4. THE App SHALL add zero new visible DOM elements (buttons, icons, labels, overlays or indicators) for the Portal feature, and the Portal SHALL be controlled only by the Frame_Gesture.
5. THE Portal_Composite_Pass SHALL draw no text, numbers, glyphs or icons on the Output_Canvas in any Portal state (closed, opening, open, closing).
6. WHILE the Portal is closed and no full-screen screen (permission, WebGL-missing or context-lost) is visible, THE Hints element SHALL show a single icon depicting two hands forming a frame, with a screen-reader-only label and no visible text, and WHILE the Portal is opening, open or closing or a full-screen screen is visible, THE Hints element SHALL be empty.
7. WHILE the Debug_Overlay is visible, THE Debug_Overlay SHALL show the number of tracked hands in L_Pose, the Frame_Gesture state and the Portal state in place of the removed gesture-class and mode lines, and keep its FPS, timing, mask, hand skeleton, head and face drawings unchanged.
8. THE App SHALL keep all existing passes, shaders, UI controls, the B key, the D key and the Recorder unchanged, except for: the removals listed in Requirement 15, the Comic_Scene `enabled()` change of criterion 12.9, the Frame_State field removals of criterion 15.6, the Pipeline and Gesture_Detector changes, the Hints and Debug_Overlay changes of criteria 14.6 and 14.7, the new `CONFIG` entries, and the App wiring of the Portal_Controller described in this document.
9. WHEN `npm test` (Vitest, single run) executes after the change, THE test suite SHALL pass with every remaining existing test file unmodified, the tests of Removed_Code deleted as listed in criterion 15.7, and new tests for the Portal feature added.

### Requirement 15: Removal of fist gesture, Monster mode switch and Shatter transition

**User Story:** As a developer, I want the old fist trigger, the full-screen Monster mode and the Shatter transition removed completely, so that the portal is the only trigger and no dead code remains.

#### Acceptance Criteria

1. THE Gesture_Detector SHALL detect no fist and no open palm, SHALL emit no `trigger` or `return` events, SHALL take no mode parameter in `update()` (criterion 3.5), and SHALL expose no `rearm()` method, `GestureEvent` type or `GestureMode` type; `src/gesture/classify.ts` (`classify()`, `GestureClass`) SHALL be deleted, and no remaining file under `src/` SHALL import from `src/gesture/classify`.
2. THE App SHALL run in Normal_Mode only: `src/mode/ModeController.ts` (`ModeController`, `ModeState`, `ModeEvent`, `ChangeListener`, `BurstListener`) and `src/mode/TransitionDriver.ts` (`TransitionDriver`, `DriverCallbacks`, `Point`, `ImmediateDriver`) SHALL be deleted, leaving no file in `src/mode/`. In every Portal state (closed, opening, open, closing), every Output_Canvas pixel outside the scaled Portal_Quad and the Portal_Border SHALL show the Normal_Feed (criteria 10.2 and 10.7), so that no code path shows the Monster_Render full screen.
3. THE App SHALL remove the Space key branch of its key handler (the branch that dispatched `trigger` and `return` and called `preventDefault()`), so that a Space keydown, with or without key repeat, leaves the Output_Canvas content, the Portal state and Portal_Scale unchanged in every Portal state, and the App does not call `preventDefault()` on it. The B key and D key handling SHALL stay unchanged (criterion 13.8).
4. THE Pipeline SHALL contain no Shatter or Monster-mode passes. `src/passes/ShatterPass.ts`, `src/shaders/shatter.frag.glsl`, `src/passes/PresentPass.ts` and `src/shaders/present.frag.glsl` SHALL be deleted. The `Pipeline` members `monster`, `transitioning`, `listFor`, `beginShatter`, the `shatter` field, the `lastMode` field and the mode-change re-render logic in `render()` SHALL also be removed, together with the second `FeedPass` instance that rendered into `targets.normal` and the `Mode` and `generateWedges` imports. These files have no users outside the Removed_Code. `src/shaders/fullscreen.vert.glsl` SHALL be kept.
5. THE App SHALL contain no Shatter timing code. `src/shatter/ShatterDriver.ts`, `src/shatter/timeline.ts`, `src/shatter/wedges.ts` and `src/app/SteppedClock.ts` (`SteppedClock`, `ClockTick`) SHALL be deleted, leaving no file in `src/shatter/`, and the App fields and calls that used them (the Shatter driver, the stepped clock and the `timeline` evaluation) SHALL be removed. `src/app/rng.ts` SHALL be kept unchanged because `src/passes/filmMath.ts` uses `mulberry32`.
6. THE Frame_State SHALL drop the fields used only by Removed_Code: `mode` (and the `Mode` type), `burstStartMs`, `transition` (and `TransitionSnapshot`), `step`, `stepTimeSec`, and `targets.normal`, and SHALL keep all its other fields (`gl`, `nowMs`, `twos`, `backgroundEffect`, `size`, `textures`, `maskVersion`, `personCenter`, `head`, `face`, `hasSegmenter`, `targets.monster`, `targets.grade`) with unchanged types. THE App SHALL allocate, resize and dispose only the `targets.monster` and `targets.grade` render targets, plus any target added by the Portal_Composite_Pass design.
7. THE repository SHALL delete the tests of Removed_Code: `src/gesture/classify.test.ts`, the fist / open-palm hold tests in `src/gesture/GestureDetector.test.ts`, `src/mode/ModeController.test.ts` and `src/shatter/wedges.test.ts`. Frame_Gesture tests placed at `src/gesture/GestureDetector.test.ts` count as new tests under criterion 14.9 and SHALL reference no fist, open palm, `trigger`, `return`, `rearm()` or `GestureMode`. `src/gesture/primaryHand.test.ts` SHALL be kept unmodified because `primaryHandIndex` stays in use.
8. THE `CONFIG` object in `src/app/config.ts` SHALL drop the keys used only by Removed_Code (`FIST_HOLD_MS`, `OPEN_PALM_HOLD_MS`, `TRIGGER_COOLDOWN_MS`, `RETURN_COOLDOWN_MS`, `STEP_RATE`, `SHATTER_CRACK_MS` and `SHATTER_SEPARATE_MS`). It SHALL keep `RECORD_DURATION_MS` (5000), `MAX_CANVAS_WIDTH` (1280) and `MASK_SIZE` (256) with these current values, and SHALL add only the Portal entries defined in this document (Frame_Hold_Ms, Portal_Close_Cooldown_Ms, Min_Quad_Area, Min_Aspect_Ratio, Grace_Period, Portal_Anim_Ms and the Corner_Smoother parameters).
9. THE Hints element SHALL contain no fist or open-palm icon and no fist or open-palm label. `HINT_FIST`, `HINT_PALM`, `FIST_SVG`, `PALM_SVG` and the `hint-fist` / `hint-palm` class toggling SHALL be removed from `src/ui/Hints.ts`, and `Hints` SHALL take its state from the Portal_Controller instead of `ModeController`, with the behaviour of criterion 14.6.
10. THE Debug_Overlay SHALL import neither `GestureClass` nor `ModeState`, and its per-frame input SHALL have no `gesture` or `mode` field; the replacement lines are defined in criterion 14.7.
11. WHEN `npm run build` (`tsc` with `noUnusedLocals` and `noUnusedParameters` enabled in `tsconfig.json`, followed by `vite build`) runs after the removal, THE build SHALL exit with code 0, report zero type errors and zero unused-local or unused-parameter errors, and produce a bundle that imports no Removed_Code file.
12. FOR ALL files remaining under `src/`, a case-sensitive text search for `ShatterPass`, `ShatterDriver`, `PresentPass`, `SteppedClock`, `ModeController`, `ModeState`, `TransitionDriver`, `ImmediateDriver`, `GestureClass`, `GestureMode`, `GestureEvent`, `classify(`, `rearm(`, `beginShatter`, `burstStartMs`, `stepTimeSec`, `targets.normal`, `FIST_HOLD_MS`, `OPEN_PALM_HOLD_MS`, `TRIGGER_COOLDOWN_MS`, `RETURN_COOLDOWN_MS`, `SHATTER_CRACK_MS`, `SHATTER_SEPARATE_MS` and `STEP_RATE` SHALL find zero matches, including in comments.
