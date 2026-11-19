#version 300 es
precision highp float;

// Procedural skull mesh (public/models/skull.*, passes/maskAsset.ts):
// positions cm in model space, CCW front faces. The mandible and the lower
// teeth (uJaw != 0) first rotate about the x axis through uHinge (model cm)
// by uJaw radians (positive opens: chin down and back), normals with them.
// uFit maps into canonical face space, uFace (the mirrored face matrix) into
// MediaPipe's camera space, cm (view = identity); uProj is the face
// projection. Normals: uFitNormal then uFaceNormal.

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

out vec3 vNView;    // view-space normal (x right, y up, z toward the viewer)
out vec3 vPosView;  // view-space position, cm
out vec3 vPosModel; // model-space position before the jaw rotation (procedural detail sticks to the bone), cm
out vec2 vUv;

void main() {
  float c = cos(uJaw), s = sin(uJaw);
  mat3 jaw = mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); // columns: rotation about +x
  vec3 p = uHinge + jaw * (aPos - uHinge);
  vec4 pv = uFace * (uFit * vec4(p, 1.0));
  vPosView = pv.xyz;
  vNView = uFaceNormal * (uFitNormal * (jaw * aNormal));
  vPosModel = aPos;
  vUv = aUv;
  gl_Position = uProj * pv;
}
