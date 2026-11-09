# Tech rules
- Vite + TypeScript, vanilla (no framework)
- MediaPipe Tasks Vision (@mediapipe/tasks-vision): HandLandmarker, ImageSegmenter (selfie model), FaceLandmarker and PoseLandmarker (lite), GPU delegate
- Raw WebGL2 and GLSL for all rendering, including 3D meshes
- Rendering is a sequence of named passes, each in its own file under src/passes/
- Shaders live in src/shaders/*.glsl
- Target 30fps on a mid-range laptop with integrated GPU
- All processing is client-side. Camera data never leaves the browser.
- Deploy target: AWS Amplify (static hosting)
