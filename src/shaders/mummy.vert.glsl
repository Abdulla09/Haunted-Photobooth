#version 300 es
precision highp float;
// Procedural mummy head wrap (public/models/mummy.*, passes/mummyMath.ts):
// positions cm in the mirrored canonical face space (model = canonical, no
// fit), CCW front faces. Each vertex moves by the weighted offsets of its 4
// bound landmarks (uDelta: 468 x 1 RGBA32F, xyz = model-space offset of the
// live landmark from its rigid rest position; mummyMath.liveDeltas), then
// uFace (the mirrored face matrix) into camera space, cm; uProj is the face
// projection. Normals: uFaceNormal (the offsets are small, normals unchanged).
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in uvec4 aJoints;
layout(location = 4) in vec4 aWeights; // unorm16
uniform mat4 uFace;
uniform mat3 uFaceNormal;
uniform mat4 uProj;
uniform highp sampler2D uDelta;
uniform vec3 uNeckTop;    // neck pivot, canonical cm
uniform vec2 uHangRange;  // rest y: hang starts, full
out vec3 vNView;
out vec3 vPosView;
out vec3 vPosModel; // rest model-space position (the strip field lives on the rest surface)
out vec3 vNModel;
out vec2 vUv;
out float vHang;  // 0 rigid with the head .. 1 hanging upright
void main() {
  vec3 off = aWeights.x * texelFetch(uDelta, ivec2(int(aJoints.x), 0), 0).xyz
           + aWeights.y * texelFetch(uDelta, ivec2(int(aJoints.y), 0), 0).xyz
           + aWeights.z * texelFetch(uDelta, ivec2(int(aJoints.z), 0), 0).xyz
           + aWeights.w * texelFetch(uDelta, ivec2(int(aJoints.w), 0), 0).xyz;
  // The neck and its flared base hang from the neck pivot (neck_base.glsl): rigid with the head
  // above uHangRange.x, upright on the shoulders below uHangRange.y.
  vec3 p = aPos + off;
  float w = 1.0 - smoothstep(uHangRange.y, uHangRange.x, aPos.y);
  vec4 pv = vec4(neckHang(uFace, p, uNeckTop, w), 1.0);
  vNView = mix(normalize(uFaceNormal * aNormal), aNormal, w);
  vPosView = pv.xyz;
  vPosModel = aPos;
  vNModel = aNormal;
  vUv = aUv;
  vHang = w;
  gl_Position = uProj * pv;
}
