#version 300 es
precision highp float;

// Fedora / head proxy vertex shader. View = identity: uModel maps the mesh
// straight into MediaPipe's (mirrored) camera space, cm; uProj is the face
// projection (63 deg vfov, output aspect, near 1, far 10000). uModel is
// rigid with a uniform scale, so its upper 3x3 transforms normals.

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in float aMat;

uniform mat4 uModel;
uniform mat4 uProj;

out vec3 vNView;    // view-space normal (x right, y up, z toward the viewer)
out vec3 vPosView;  // view-space position
out vec3 vNHat;     // hat-space normal (underside test)
out vec3 vPosHat;   // hat-space position (fibre noise)
flat out float vMat;

void main() {
  vec4 pv = uModel * vec4(aPos, 1.0);
  vPosView = pv.xyz;
  vNView = mat3(uModel) * aNormal;
  vNHat = aNormal;
  vPosHat = aPos;
  vMat = aMat;
  gl_Position = uProj * pv;
}
