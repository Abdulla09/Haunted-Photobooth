#version 300 es
precision highp float;

// Fabric mask mesh (passes/maskMesh.ts): positions are output px (x right,
// y DOWN, z = landmark z * width, smaller = closer), normals are view space
// (x right, y up, z toward the viewer), aWeb the face-local web coordinates
// (cm, origin at the nose bridge). Orthographic: the landmarks already are
// the projected face.

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec3 aWeb;

uniform vec2 uResolution;  // output px

out vec3 vNormal;
out vec2 vUv;
out vec3 vWeb;

void main() {
  vNormal = aNormal;
  vUv = aUv;
  vWeb = aWeb;
  vec2 ndc = vec2(aPos.x / uResolution.x * 2.0 - 1.0, 1.0 - aPos.y / uResolution.y * 2.0);
  gl_Position = vec4(ndc, clamp(aPos.z / uResolution.x, -0.99, 0.99), 1.0);
}
