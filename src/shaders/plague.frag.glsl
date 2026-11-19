#version 300 es
precision highp float;

// Procedural plague doctor mask, comic shading: flat cel bands, fine
// 45-degree halftone dots (darker dots of the same hue) in the midtones,
// thin ink on the silhouette (the grade adds the print misregistration).
// uPart: 0 leather (hood, face plate, beak, seams), 1 brass (lens cups,
//   rims, rivets), 2 glass (the lenses).
//   leather: dark brown-black #2A1C14 -> #4A3222 lit in three bands with a
//     subtle procedural grain (model-space value noise); the stitched seam
//     ridges (vUv.y ~ 1) a lighter worn brown on their lit side;
//   brass: #B8862B in three bands with a hard bright glint, rivets a touch
//     brighter (vUv.y = 1);
//   glass: opaque dark green-black with a faint reflection gradient, a strong
//     curved white highlight (an arc on the light side of the dome, vUv.y =
//     radial distance from the lens centre) and a small second glint.
// vUv.x = ambient openness (crevices darker). Output is premultiplied (opaque).
// htCoverage: halftone.glsl (inserted after the header).

uniform highp int uPart;
uniform vec3 uLightDir;   // normalized, view space
uniform float uCell;      // halftone cell, output px
uniform mat3 uFitNormal;  // model -> canonical normals (lens axes to view space)
uniform mat3 uFaceNormal; // canonical -> view normals
in vec3 vNView;
in vec3 vPosView;
in vec3 vPosModel;
in vec3 vNModel;
in vec2 vUv;
out vec4 outColor;

const vec3 INK = vec3(0.039, 0.039, 0.063);       // #0A0A10
const vec3 LE_HI = vec3(0.290, 0.196, 0.133);     // #4A3222 lit leather
const vec3 LE_MID = vec3(0.220, 0.145, 0.098);    // #382519
const vec3 LE_LO = vec3(0.165, 0.110, 0.078);     // #2A1C14
const vec3 LE_DEEP = vec3(0.098, 0.063, 0.047);   // #19100C crevices
const vec3 LE_SHEEN = vec3(0.420, 0.300, 0.210);  // #6B4D36 worn sheen / seams
const vec3 BR_HI = vec3(0.886, 0.706, 0.333);     // #E2B455
const vec3 BR_MID = vec3(0.722, 0.525, 0.169);    // #B8862B
const vec3 BR_LO = vec3(0.478, 0.329, 0.094);     // #7A5418
const vec3 BR_GLINT = vec3(1.0, 0.957, 0.792);    // #FFF4CA
const vec3 GL_DARK = vec3(0.035, 0.067, 0.051);   // #09110D
const vec3 GL_REFL = vec3(0.110, 0.208, 0.169);   // #1C352B reflection gradient
const vec3 WHITE = vec3(1.0);

const float WRAP = 0.3;
/** Lens axes in model space: turned out 14 degrees (build-procedural-plague.mjs LENSES). */
const vec3 AXIS_L = vec3(0.2417, 0.0400, 0.9695);
const vec3 AXIS_R = vec3(-0.2417, 0.0400, 0.9695);

// Three flat bands with halftone dots of `dots` across the middle band.
vec3 celBands(float t, vec3 hi, vec3 mid, vec3 lo, vec3 dots, vec2 bands) {
  vec2 px = gl_FragCoord.xy;
  if (t > bands.y) return hi;
  if (t < bands.x) return lo;
  float k = (t - bands.x) / (bands.y - bands.x);
  return mix(dots, mid, htCoverage(mix(0.55, 1.0, k), px, uCell));
}

// Ink on the silhouette: where the surface turns away from the viewer.
float rimInk(vec3 n, vec3 v, float th) {
  float ndv = dot(n, v);
  float aa = max(fwidth(ndv), 1e-3);
  return 1.0 - smoothstep(th - aa, th + aa, ndv);
}

float hash3(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
// Value noise, 0..1.
float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}

void main() {
  vec3 n = normalize(vNView);
  vec3 v = normalize(-vPosView);
  float ao = clamp(vUv.x, 0.0, 1.0);
  if (!gl_FrontFacing) {
    outColor = vec4(LE_DEEP, 1.0);
    return;
  }
  float dl = dot(n, uLightDir);
  float diff = max((dl + WRAP) / (1.0 + WRAP), 0.0);
  vec3 h = normalize(uLightDir + v);
  float ndh = max(dot(n, h), 0.0);
  vec3 col;
  float ink = 0.17;

  if (uPart == 2) {
    // Opaque glass: dark, a faint gradient brightening away from the light, two glints.
    vec3 axM = vPosModel.x > 0.0 ? AXIS_L : AXIS_R;
    vec3 ax = normalize(uFaceNormal * (uFitNormal * axM));
    float r = clamp(vUv.y, 0.0, 1.0);
    vec3 radial = n - ax * dot(n, ax);
    vec2 dir = length(radial.xy) > 1e-4 ? normalize(radial.xy) : vec2(0.0);
    vec2 toL = normalize(uLightDir.xy);
    float side = dot(dir, toL); // 1 on the light side of the dome
    col = mix(GL_DARK, GL_REFL, smoothstep(0.1, 0.9, r) * smoothstep(0.2, -0.8, side));
    // Curved highlight: an arc band on the light side.
    float aaR = max(fwidth(r), 1e-3);
    float band = smoothstep(0.5 - aaR, 0.5 + aaR, r) * (1.0 - smoothstep(0.74 - aaR, 0.74 + aaR, r));
    float aaS = max(fwidth(side), 1e-3);
    float arc = band * smoothstep(0.55 - aaS, 0.55 + aaS, side);
    // Small round glint further in, and a sharp specular spot.
    vec2 gp = dir * r;
    float glint = 1.0 - smoothstep(0.13 - aaR, 0.13 + aaR, length(gp - toL * 0.3));
    float spot = smoothstep(0.975, 0.985, ndh);
    col = mix(col, WHITE, max(max(arc, glint), spot));
    col = mix(col, INK, rimInk(n, v, 0.12));
    outColor = vec4(col, 1.0);
    return;
  }
  if (uPart == 1) {
    float t = diff * mix(0.6, 1.0, ao) + 0.08 * clamp(vUv.y, 0.0, 1.0);
    col = celBands(t, BR_HI, BR_MID, BR_LO, BR_LO, vec2(0.32, 0.62));
    float g = pow(ndh, 60.0);
    col = mix(col, BR_GLINT, smoothstep(0.42, 0.52, g));
    col = mix(col, INK, rimInk(n, v, 0.22));
    outColor = vec4(col, 1.0);
    return;
  }
  // Leather.
  float grain = vnoise(vPosModel * 2.6) * 0.65 + vnoise(vPosModel * 7.5) * 0.35;
  float seam = smoothstep(0.35, 0.8, clamp(vUv.y, 0.0, 1.0));
  float t = diff * mix(0.5, 1.0, ao) + 0.09 * (grain - 0.5);
  col = celBands(t, LE_HI, LE_MID, LE_LO, LE_LO * 0.82, vec2(0.34, 0.64));
  if (ao < 0.32) col = LE_DEEP;
  // Seams: lighter on their lit side.
  col = mix(col, LE_SHEEN, seam * smoothstep(0.35, 0.5, t));
  // A soft worn sheen from the key light, cel-edged.
  float sh = pow(ndh, 18.0) * ao;
  col = mix(col, LE_SHEEN, 0.7 * smoothstep(0.42, 0.55, sh + 0.12 * (grain - 0.5)));
  col = mix(col, INK, rimInk(n, v, ink));
  outColor = vec4(col, 1.0);
}
