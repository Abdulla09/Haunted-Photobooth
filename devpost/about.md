## Inspiration

Every Halloween party has a photo corner: a printed backdrop, a box of plastic masks, and a queue of people waiting for someone to hold the phone. I wanted to put that whole booth in a browser tab, and I wanted the way you start it to feel like a small magic trick.

Directors frame a shot by holding up both hands in an L. I liked the idea that the same gesture could cut a window into the room, so that inside the rectangle between your fingertips you become something else while everything outside stays normal. The catch is that real-time hand, face and body tracking is hard to get right in a browser, and a gesture that responds a beat too late stops feeling like magic.

## What it does

Haunted Photobooth turns your webcam into a mirror. Hold up both hands in an L shape (index fingers up, thumbs pointing at each other) and a portal opens between your four fingertips. Move your hands and the portal follows them, stretching and tilting as you go. Drop your hands and it closes.

Inside the portal you are a comic-book monster:

- Your head becomes one of four 3D masks fitted to your face: a skull with a spine, a pumpkin head, a plague doctor or a mummy. The skull's jaw opens when you open your mouth.
- Behind you is one of six backgrounds: a yellow comic sunburst, a moonlit night, graveyard fog, hellfire, a cursed analog TV, or your own room.
- Your body is redrawn as a comic panel with flat colour, halftone dots, ink outlines and a slight red and cyan print misregistration, animated at 12 fps like hand-drawn animation.

You can record a 5, 10 or 15 second clip with a countdown and save it. On an iPhone or iPad the clip saves as an MP4 straight to Photos through the share sheet.

Nothing is uploaded. Tracking, rendering and recording all run on your own device, so the camera image never leaves the browser.

## Try it

1. Open the app and allow camera access.
2. Hold up both hands in an L, about shoulder width apart, and keep them still for a moment.
3. Pick a mask and a background from the buttons on the right.
4. Press record, pull a face, and save your clip.

If you get stuck, the **?** button in the corner shows the gesture as an animation.

Keyboard shortcuts:

- `R` or `Space`: start or stop recording
- `M`: next mask
- `B`: next background
- `T`: clip length (5, 10 or 15 s)
- `D`: debug overlay with tracking stats

To run it locally:

```bash
git clone https://github.com/Abdulla09/Haunted-Photobooth.git
cd Haunted-Photobooth
npm install
npm run dev
```

## How I built it

I came up with the idea, wrote down what I wanted in Kiro specs and steering files, and tested and tuned every step on camera. Kiro wrote the code. The app is vanilla TypeScript and Vite, with no UI framework and no backend. Everything in the diagrams below runs inside one browser tab.

![How Haunted Photobooth fits together](https://raw.githubusercontent.com/Abdulla09/Haunted-Photobooth/main/devpost/diagrams/architecture.png)

There are five stages. The **camera** gives a mirrored video stream. The **inference** stage runs three MediaPipe Tasks Vision models on it. Their output goes into **latest results**, one slot per model that only ever holds the newest answer. **Every display frame**, the portal controller and the render pipeline read those slots and draw the picture. The **output** canvas is what you see, and the recorder captures straight from it.

### Two loops that never wait for each other

![One frame, step by step](https://raw.githubusercontent.com/Abdulla09/Haunted-Photobooth/main/devpost/diagrams/frame-sequence.png)

Running three vision models on every frame is too much for a laptop GPU, so the app runs two separate loops.

The **inference loop** runs once per new camera frame. HandLandmarker runs every time, on a 480 px copy of the frame, because the portal has to react instantly. Then the scheduler adds at most one heavy model per tick, the FaceLandmarker (on a 320 px copy) or the selfie segmenter, whichever is more overdue. Each of those ends up at about 10 Hz. If a model fails to load, or fails three times in a row, the scheduler switches it off and the rest of the app keeps working.

The **render loop** runs on `requestAnimationFrame`. It never waits for a model; it reads whatever is newest in the slots and draws. A slow face model never makes the portal stutter, and the portal edge always moves at full display rate.

### The portal gesture

![The portal gesture as a state machine](https://raw.githubusercontent.com/Abdulla09/Haunted-Photobooth/main/devpost/diagrams/portal-states.png)

The portal starts with a pose check on each hand. A hand counts as an L when the index finger and thumb are extended and the middle, ring and pinky fingers are curled, measured by comparing each fingertip's distance from the wrist with its middle joint's. The check has hysteresis: it takes two of the three fingers clearly curled to start an L, but one half-curled finger is enough to keep it. Both hands have to hold the L for 160 ms, and up to 110 ms of lost tracker frames is forgiven.

The four corners of the portal are the two index fingertips and the two thumb tips. They are mirrored to match what you see, put in clockwise order, smoothed with a One Euro filter (which removes jitter when you hold still without adding lag when you move), and checked for size and shape so a tiny or squashed quad never opens.

The portal itself is a small state machine: closed, opening, open, closing. It opens and closes with a 150 ms ease-out, keeps a 250 ms grace period before closing so a brief tracking glitch doesn't snap it shut, and waits 300 ms after closing before it can open again. Time is passed in from outside, so the whole controller is deterministic and the property tests can drive it frame by frame.

### Rendering the comic world

![What happens on every display frame](https://raw.githubusercontent.com/Abdulla09/Haunted-Photobooth/main/devpost/diagrams/render-pipeline.png)

All rendering is raw WebGL2 and GLSL, split into passes, each in its own file under `src/passes/` with its shaders in `src/shaders/`.

- While the portal is **closed**, only the feed pass runs and draws the plain mirror.
- While it is **open**, four passes draw the comic scene into an offscreen texture: the background (sunburst, moonlit night, fog, hellfire, cursed TV or your room), the figure (your body in flat colour bands, halftone dots and ink lines, using the person mask to tell you from the room), the 3D mask, and the print grade (grain, vignette and the red and cyan misregistration).
- The comic scene is drawn **on twos**: only when the 12 fps clock ticks, when the portal opens, or when you pick a new mask or background. In between, the last comic image is held, which gives the stepped look of hand-drawn animation and saves GPU time.
- The **portal composite** runs every display frame. It draws the camera feed outside the quad, the held comic image inside, and the white border with its red and cyan edges. The "is this pixel inside the portal" test exists in both TypeScript and GLSL, and a property test checks they always agree.

The masks are real 3D meshes. Kiro wrote a procedural Node script for each one (skull, pumpkin, plague doctor, mummy) that builds the geometry and writes it to `public/models/` as a small JSON header plus a binary buffer. The only borrowed geometry is the front of the mummy wrap, which is built on MediaPipe's open-source canonical face mesh (Apache-2.0). The FaceLandmarker's head matrix places the mask on your head every frame, and the skull's lower jaw opens with yours.

### Recording

The recorder copies the output canvas into an even-sized 2D canvas at 30 fps, because H.264 rejects odd sizes, and records it with `MediaRecorder`. On Safari and iOS it asks for MP4/H.264 first, so the clip can go straight into Photos; other browsers get WebM. When the clip ends you get a preview with share, download and discard buttons.

## How Kiro shaped the build

### Specs

Two specs. `haunted-photobooth` has 18 EARS-style requirements, a design and 19 tasks over six phases. `portal-gesture` has 24 requirements and 11 tasks. Kiro worked through the tasks one commit at a time. When I replaced the whole trigger system, the second spec listed every file, class and config key that had to go, so nothing was left half removed.

### Steering

`tech.md` holds the technical rules (vanilla TS, raw WebGL2, one pass per file, 30 fps, nothing leaves the browser). `design.md` holds the art direction, down to the palette's hex codes and how the halftone dots and ink lines should look. Every new mask and background came out in the same style without me restating it, and Kiro never reached for a framework or a 3D library.

### Property tests from the specs

The design documents in the specs define correctness properties, and Kiro turned them into property-based tests with fast-check. The repo has 381 tests in 52 files, and 29 of those files use property tests. They cover the portal's corner ordering, its open and close state machine, the screen-to-GL coordinate round trip, and a check that the TypeScript and GLSL versions of "is this pixel inside the portal" always agree.

## Challenges I ran into

### The idea changed twice

The first version was an anime ghost scene: hold a fist and the screen shattered into Monster mode, show an open palm to go back. Kiro built all of it from the first spec. Then I redesigned the look into noir, then into a skull in a comic panel. Last, I swapped the fist and the full-screen switch for the portal, so you see your room and the haunted version at the same time. Writing the `portal-gesture` spec before touching code made that rewrite safe, and a test now searches the source to prove none of the removed code came back.

### Making a gesture feel instant

The first portal needed a 300 ms hold and closed whenever the tracker lost a single frame. After testing it on camera and asking Kiro for changes, the hold is now 160 ms, and up to 110 ms of missing tracker frames no longer breaks it. The L-shape classifier uses hysteresis: it needs two of three curled fingers to start, and one half-curled finger is enough to keep going. Landmark distances are corrected for the camera's aspect ratio, and a One Euro filter smooths the corners with about half the lag of my first tuning.

### Saving video on Apple devices

Safari 18.4 can record WebM, but the Photos app can't save it. The recorder now asks for MP4/H.264 first on Safari and iOS, draws frames into an even-sized canvas because H.264 rejects odd dimensions, and calls the share sheet synchronously inside the tap, because iOS blocks it otherwise.

### Keeping the person recognisable

A mask that hides who you are makes a bad photo. Hair and ears around the mask are treated as background, the masks' necklines are feathered into your shoulders, and the colour grade lifts shadows toward navy so the head stands out against the scene.

## Accomplishments that I'm proud of

- A two-hand portal that tracks in real time in an ordinary browser tab.
- Four procedural 3D masks generated by the project's own scripts, including a skull whose jaw moves with yours.
- Recording that works on desktop and saves to Photos on iPhone and iPad.
- Over 180 commits, two specs and 381 tests, with no server and no uploads.

## What I learned

Specs earn their keep when the plan changes. Throwing away the fist trigger and the shatter transition would have left dead code all over the project without a written list of what had to go and tests to enforce it. I also learned that how a gesture feels depends on milliseconds and hysteresis much more than on the classifier, and that writing exact hex codes into a steering file keeps a visual style consistent better than any prompt.

## Why it runs in the browser

A photo booth points a camera at people's faces, often at parties and often at children. Keeping everything on the device means there is no account, no upload and nothing to delete afterwards. You open a link and it works, and the only file that ever exists is the clip you choose to save.

## What's next for Haunted Photobooth

More masks and backgrounds, a mode where two people each get their own portal, and still photos with a printable photo-strip layout for real parties.
