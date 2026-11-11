#version 300 es
precision highp float;

// Spider-Man mask mesh (public/models/spider_mask.*, passes/maskAsset.ts):
// positions cm in model space, CCW front faces. uFit maps into canonical
// face space, uFace (the mirrored face matrix) into MediaPipe's camera
// space, cm (view = identity); uProj is the face projection. The model's
// head is narrow for its lens spacing, so the whole mesh (every part, so the
// lenses stay in their sockets) is squeezed toward the centre line on its
// front (maskFit.eyeWarp): x *= s(z), s = mix(1, uWarp.x, smoothstep(uWarp.y,
// uWarp.z, z)) in canonical space. Normals: uFitNormal, the squeeze's
// inverse-transpose Jacobian, then uFaceNormal.

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;   // unorm16, glTF convention (v down)

uniform mat4 uFace;
uniform mat4 uFit;
uniform mat3 uFitNormal;   // inverse transpose of uFit
uniform mat3 uFaceNormal;  // inverse transpose of uFace
uniform mat4 uProj;
uniform vec4 uWarp;        // front squeeze k, ramp z0, z1 (canonical cm), unused

out vec3 vNView;    // view-space normal (x right, y up, z toward the viewer)
out vec3 vPosView;  // view-space position, cm
out vec3 vPosFace;  // canonical face-space position (after the squeeze), cm
out vec2 vUv;

void main() {
  vec4 pf = uFit * vec4(aPos, 1.0);
  float span = uWarp.z - uWarp.y;
  float u = clamp((pf.z - uWarp.y) / span, 0.0, 1.0);
  float s = 1.0 + (uWarp.x - 1.0) * u * u * (3.0 - 2.0 * u);
  float dsdz = (uWarp.x - 1.0) * 6.0 * u * (1.0 - u) / span;
  // J = [[s, 0, x ds/dz], [0, 1, 0], [0, 0, 1]]; J^-T n = (nx / s, ny, nz - x ds/dz nx / s).
  vec3 nf = uFitNormal * aNormal;
  nf = vec3(nf.x / s, nf.y, nf.z - pf.x * dsdz * nf.x / s);
  pf.x *= s;
  vec4 pv = uFace * pf;
  vPosView = pv.xyz;
  vNView = uFaceNormal * nf;
  vPosFace = pf.xyz;
  vUv = aUv;
  gl_Position = uProj * pv;
}
