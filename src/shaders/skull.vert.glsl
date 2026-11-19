#version 300 es
precision highp float;
// Procedural skull mesh (public/models/skull.*, passes/maskAsset.ts):
// positions cm in model space, CCW front faces. The mandible and the lower
// teeth (uJaw != 0) first rotate about the x axis through uHinge (model cm)
// by uJaw radians (positive opens: chin down and back), normals with them.
// uFit maps into canonical face space, uFace (the mirrored face matrix) into
// MediaPipe's camera space, cm (view = identity); uProj is the face
// projection. Normals: uFitNormal then uFaceNormal.
// The cervical spine (uSpine != 0) blends per vertex between the head
// transform and uBody (spineBlend.ts: upright, a fraction of the yaw / roll)
// with the weight smoothstep over model y from uSpineY.x (top) to .y (bottom).
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;   // unorm16: x = ambient openness, y = recess depth
uniform mat4 uFace;
uniform mat4 uFit;
uniform mat3 uFitNormal;   // inverse transpose of uFit
uniform mat3 uFaceNormal;  // inverse transpose of uFace
uniform mat4 uProj;
uniform vec3 uHinge;       // jaw hinge, model cm
uniform float uJaw;        // jaw rotation, radians (0 for the cranium and upper teeth)
uniform int uSpine;        // 1 for the spine part
uniform mat4 uBody;        // model -> camera at the bottom of the spine
uniform mat3 uBodyNormal;  // its normal matrix
uniform vec2 uSpineY;      // spine top, bottom (model y, cm)
out vec3 vNView;    // view-space normal (x right, y up, z toward the viewer)
out vec3 vPosView;  // view-space position, cm
out vec3 vPosModel; // model-space position before the jaw rotation (procedural detail sticks to the bone), cm
out vec2 vUv;
out float vSpineT;  // 0 at the top of the spine .. 1 at its bottom (0 elsewhere)
void main() {
  float c = cos(uJaw), s = sin(uJaw);
  mat3 jaw = mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); // columns: rotation about +x
  vec3 p = uHinge + jaw * (aPos - uHinge);
  vec4 pv = uFace * (uFit * vec4(p, 1.0));
  vec3 n = uFaceNormal * (uFitNormal * (jaw * aNormal));
  vSpineT = 0.0;
  if (uSpine != 0) {
    float t = clamp((uSpineY.x - aPos.y) / (uSpineY.x - uSpineY.y), 0.0, 1.0);
    float w = t * t * (3.0 - 2.0 * t);
    pv = mix(pv, uBody * vec4(aPos, 1.0), w);
    n = mix(n, uBodyNormal * aNormal, w);
    vSpineT = t;
  }
  vPosView = pv.xyz;
  vNView = n;
  vPosModel = aPos;
  vUv = aUv;
  gl_Position = uProj * pv;
}
