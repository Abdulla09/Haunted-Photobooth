#version 300 es
precision highp float;
// Procedural jack-o'-lantern (public/models/pumpkin.*, passes/maskAsset.ts):
// positions cm in model space (canonical face space), CCW front faces.
// The jaw first rotates about the x axis through uHinge (model cm) by uJaw
// radians (positive opens: chin down and back); with uJawByUv = 1 (the pulp)
// each vertex rotates by uJaw * aUv.y instead (its jaw weight), so strands
// spanning the mouth stretch. uJaw = 0 leaves a part rigid.
// uFit maps into canonical face space, uFace (the mirrored face matrix) into
// MediaPipe's camera space, cm (view = identity); uProj is the face
// projection. Normals: uFitNormal then uFaceNormal.
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;   // unorm16: x = ambient openness, y = wall coordinate (wall parts) / jaw weight (pulp)
uniform mat4 uFace;
uniform mat4 uFit;
uniform mat3 uFitNormal;   // inverse transpose of uFit
uniform mat3 uFaceNormal;  // inverse transpose of uFace
uniform mat4 uProj;
uniform vec3 uHinge;       // jaw hinge, model cm
uniform float uJaw;        // jaw rotation, radians
uniform int uJawByUv;      // 1: scale the rotation by aUv.y
// Stump (uHang = 1): below uHangRange.x (canonical y) it hangs from the neck pivot uNeckTop
// (canonical cm) without the head's rotation, fully below uHangRange.y (neck_base.glsl neckHang).
uniform int uHang;
uniform vec3 uNeckTop;
uniform vec2 uHangRange;
out vec3 vNView;    // view-space normal (x right, y up, z toward the viewer)
out vec3 vPosView;  // view-space position, cm
out vec3 vPosModel; // model-space position before the jaw rotation, cm
out vec3 vNModel;   // model-space normal before the jaw rotation
out vec2 vUv;
out float vJaw;     // this vertex's jaw rotation, radians
void main() {
  float a = uJaw * (uJawByUv == 1 ? aUv.y : 1.0);
  float c = cos(a), s = sin(a);
  mat3 jaw = mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); // columns: rotation about +x
  vec3 p = uHinge + jaw * (aPos - uHinge);
  vec4 pv = uFace * (uFit * vec4(p, 1.0));
  vNView = uFaceNormal * (uFitNormal * (jaw * aNormal));
  if (uHang == 1) {
    vec3 pc = (uFit * vec4(p, 1.0)).xyz;
    float w = 1.0 - smoothstep(uHangRange.y, uHangRange.x, pc.y);
    pv = vec4(neckHang(uFace, pc, uNeckTop, w), 1.0);
    vec3 nc = normalize(uFitNormal * aNormal);
    vNView = mix(normalize(uFaceNormal * nc), nc, w);
  }
  vPosView = pv.xyz;
  vPosModel = aPos;
  vNModel = aNormal;
  vUv = aUv;
  vJaw = a;
  gl_Position = uProj * pv;
}
