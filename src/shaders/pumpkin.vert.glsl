#version 300 es
precision highp float;
// Procedural jack-o'-lantern (public/models/pumpkin.*, passes/maskAsset.ts):
// positions cm in model space (canonical face space), CCW front faces.
// uFit maps into canonical face space, uFace (the mirrored face matrix) into
// MediaPipe's camera space, cm (view = identity); uProj is the face
// projection. Normals: uFitNormal then uFaceNormal.
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;   // unorm16: x = ambient openness, y = groove (shell) / cut face (interior)
uniform mat4 uFace;
uniform mat4 uFit;
uniform mat3 uFitNormal;   // inverse transpose of uFit
uniform mat3 uFaceNormal;  // inverse transpose of uFace
uniform mat4 uProj;
out vec3 vNView;    // view-space normal (x right, y up, z toward the viewer)
out vec3 vPosView;  // view-space position, cm
out vec3 vPosModel; // model-space position, cm
out vec3 vNModel;   // model-space normal
out vec2 vUv;
void main() {
  vec4 pv = uFace * (uFit * vec4(aPos, 1.0));
  vNView = uFaceNormal * (uFitNormal * aNormal);
  vPosView = pv.xyz;
  vPosModel = aPos;
  vNModel = aNormal;
  vUv = aUv;
  gl_Position = uProj * pv;
}
