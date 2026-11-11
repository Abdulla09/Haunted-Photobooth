#version 300 es
precision highp float;

// Spider-Man mask mesh (public/models/spider_mask.*, passes/maskAsset.ts):
// positions cm in model space, CCW front faces. uFit maps into canonical
// face space, uFace (the mirrored face matrix) into MediaPipe's camera
// space, cm (view = identity); uProj is the face projection. The model's
// head is narrow for its lens spacing, so the lens parts (uPart != 0) are
// moved toward the centre line (centroid |x| uLens.x -> uLens.y; inner side
// scaled by uLens.y / uLens.x, outer side narrowed by uLens.z) and toward the viewer by uLens.w in canonical space, which lets the head stay large while the
// lenses sit over the user's eyes. Normals use uNormalMat (inverse
// transpose of uFace * uFit).

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;   // unorm16, glTF convention (v down)

uniform mat4 uFace;
uniform mat4 uFit;
uniform mat3 uNormalMat;
uniform mat4 uProj;
uniform highp int uPart;
uniform vec4 uLens;       // canonical cm: fitted lens centroid |x|, target |x|, width factor, forward lift

out vec3 vNView;    // view-space normal (x right, y up, z toward the viewer)
out vec3 vPosView;  // view-space position, cm
out vec3 vPosFace;  // canonical face-space position, cm
out vec2 vUv;

void main() {
  vec4 pf = uFit * vec4(aPos, 1.0);
  if (uPart != 0) {
    float ax = abs(pf.x);
    // Inside the centroid: scaled toward the centre line (never crosses it); outside: shifted and narrowed.
    pf.x = sign(pf.x) * (ax < uLens.x ? ax * (uLens.y / uLens.x) : uLens.y + (ax - uLens.x) * uLens.z);
    pf.z += uLens.w;
  }
  vec4 pv = uFace * pf;
  vPosView = pv.xyz;
  vNView = uNormalMat * aNormal;
  vPosFace = pf.xyz;
  vUv = aUv;
  gl_Position = uProj * pv;
}
