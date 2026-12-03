# Demo video plan (under 3 minutes)

Judges only watch the first 3 minutes. Aim for 2:30 so nothing gets cut.

## Before you record

- Open http://localhost:5173 in Chrome (or your deployed URL) and allow the camera.
- Light your face from the front, use a plain wall behind you, and stand so your hands fit in the frame.
- Close other tabs and apps so the app runs smoothly.
- Record your screen with **Win + Alt + R** (Xbox Game Bar) or OBS Studio. For voice, plug in a headset mic if you have one.
- Speak slowly. It's fine to record each scene separately and join them in Clipchamp (built into Windows).

## Shot list and what to say

| Time | On screen | What to say |
| --- | --- | --- |
| 0:00 to 0:15 | The app open as a plain mirror. Then hold up both hands in an L and the portal opens. | "This is Haunted Photobooth. It's a Halloween photo booth that runs in your browser, and you open it with your hands." |
| 0:15 to 0:40 | Move your hands: the portal stretches and tilts and follows you. Drop your hands, it closes. Open it again. | "Frame a shot like a director, with both hands in an L, and a portal opens between your fingertips. Inside it you're a comic-book monster. Outside it, you're still in your room." |
| 0:40 to 1:10 | Click through the four masks. Open and close your mouth with the skull so the jaw moves. | "There are four 3D masks: a skull, a pumpkin, a plague doctor and a mummy. They follow your head, and the skull's jaw moves with yours. They are built by procedural scripts in the project, which Kiro wrote from my specs." |
| 1:10 to 1:30 | Click through the six backgrounds. | "And six backgrounds, from a comic sunburst to a cursed analog TV." |
| 1:30 to 1:55 | Pick 5 s, press record, show the countdown, pull faces in the portal, show the preview and the save button. | "You can record a 5, 10 or 15 second clip and save it. On an iPhone it goes straight into Photos." |
| 1:55 to 2:15 | Show the architecture diagram (devpost/gallery/02-architecture.png), then press D for the debug overlay. | "Everything runs on your device: MediaPipe for hands, face and body, and raw WebGL2 shaders for the comic look. Nothing is uploaded." |
| 2:15 to 2:35 | Show Kiro with the two specs and the steering files open. | "I built it spec-first in Kiro. Two specs, two steering files for the tech rules and the art direction, and 381 tests, many of them property tests." |
| 2:35 to 2:45 | Back to the portal, wave, drop your hands. | "Haunted Photobooth. Frame a portal and step into the haunt." |

## Upload to YouTube

1. Go to studio.youtube.com, click **Create > Upload videos**, and pick your file.
2. Title: `Haunted Photobooth: Kiroween 2026 demo`.
3. Description: paste your elevator pitch and the GitHub link.
4. Answer **No, it's not made for kids**.
5. On the **Visibility** step choose **Public**. Devpost rejects private and unlisted videos.
6. Copy the link (`https://youtu.be/...`) into Devpost's Demo video URL box.

## Gallery screenshots to add

The files in devpost/gallery/ are already 3:2 and under 5 MB: the thumbnail and the four diagrams. Add 3 or 4 real screenshots taken with **Win + Shift + S** while the app is running:

- the portal open with the skull and the sunburst background
- the portal open with another mask and background (plague doctor in graveyard fog, for example)
- the recording countdown or the clip preview
- the help screen that shows the gesture

Crop each one to 3:2 (for example 1500×1000) before uploading.
