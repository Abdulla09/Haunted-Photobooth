#version 300 es
precision highp float;

// Sculpted mask mesh (public/models/noir_mask.*, passes/maskAsset.ts):
// positions cm in model space, CCW front faces. View = identity: uModel =
// face matrix * fit (rigid + uniform scale) maps straight into MediaPipe's
// (mirrored) camera space, cm; uProj is the face projection (same as the
// hat). uFit alone maps to canonical face space (muzzle placement).

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;   // unorm16, glTF convention (v down)

uniform mat4 uModel;
uniform mat4 uFit;
uniform mat4 uProj;

out vec3 vNView;    // view-space normal (x right, y up, z toward the viewer)
out vec3 vPosView;  // view-space position, cm
out vec3 vPosFace;  // canonical face-space position, cm
out vec2 vUv;

void main() {
  vec4 pv = uModel * vec4(aPos, 1.0);
  vPosView = pv.xyz;
  vNView = mat3(uModel) * aNormal;
  vPosFace = (uFit * vec4(aPos, 1.0)).xyz;
  vUv = aUv;
  gl_Position = uProj * pv;
}
