#version 300 es
precision highp float;
// Procedural stalker head (public/models/stalker.*, passes/maskAsset.ts):
// positions cm in canonical face space, CCW front faces. The jaw part
// (uJaw != 0) first rotates about the x axis through uHinge (model cm) by
// uJaw radians (positive opens: chin down and back), normals with it. uFit
// maps into canonical face space, uFace (the mirrored face matrix) into
// MediaPipe's camera space, cm (view = identity); uProj is the face projection.
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;   // unorm16: x = ambient openness, y = surface tag / eye radial
uniform mat4 uFace;
uniform mat4 uFit;
uniform mat3 uNormalMat;   // uFaceNormal * uFitNormal
uniform mat4 uProj;
uniform vec3 uHinge;
uniform float uJaw;
out vec3 vNView;
out vec3 vPosView;
out vec3 vPosModel; // before the jaw rotation, cm
out vec2 vUv;
void main() {
  float c = cos(uJaw), s = sin(uJaw);
  mat3 jaw = mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c);
  vec3 p = uHinge + jaw * (aPos - uHinge);
  vec4 pv = uFace * (uFit * vec4(p, 1.0));
  vNView = uNormalMat * (jaw * aNormal);
  vPosView = pv.xyz;
  vPosModel = aPos;
  vUv = aUv;
  gl_Position = uProj * pv;
}
