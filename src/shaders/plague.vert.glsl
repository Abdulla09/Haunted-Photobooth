#version 300 es
precision highp float;
// Procedural plague doctor mask (public/models/plague.*, passes/maskAsset.ts):
// the generic mask transform (as pumpkin.vert.glsl) plus the per-vertex seam
// block. Positions cm in model space (canonical face space), CCW front faces.
// uFit maps into canonical face space, uFace (the mirrored face matrix) into
// MediaPipe's camera space, cm (view = identity); uProj is the face projection.
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;   // unorm16: x = ambient openness, y = per part (see plague.frag.glsl)
layout(location = 3) in vec3 aSeam; // unorm16: across, along, seam id / ids (decoded with uSeamRange)
uniform mat4 uFace;
uniform mat4 uFit;
uniform mat3 uFitNormal;   // inverse transpose of uFit
uniform mat3 uFaceNormal;  // inverse transpose of uFace
uniform mat4 uProj;
uniform vec4 uSeamRange;   // across lo, across span, along lo, along span (cm)
out vec3 vNView;
out vec3 vPosView;
out vec3 vPosModel;
out vec3 vNModel;
out vec2 vUv;
out vec3 vSeam;     // across cm, along cm, seam id / ids
void main() {
  vec4 pv = uFace * (uFit * vec4(aPos, 1.0));
  vNView = uFaceNormal * (uFitNormal * aNormal);
  vPosView = pv.xyz;
  vPosModel = aPos;
  vNModel = aNormal;
  vUv = aUv;
  vSeam = vec3(uSeamRange.x + aSeam.x * uSeamRange.y, uSeamRange.z + aSeam.y * uSeamRange.w, aSeam.z);
  gl_Position = uProj * pv;
}
