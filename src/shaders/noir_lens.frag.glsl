#version 300 es
precision highp float;

// Spider-Noir goggles, both in one fullscreen pass, premultiplied.
// Lens space (per lens): origin = lens centre (passes/lensMath.ts), x toward
// the OUTER side along the eye line, y up, unit = the lens y radius; x is
// divided by LENS_ASPECT * yaw foreshortening and y by the squint scale, so
// the lens is the unit circle.
// Chunky black goggle cups around round lenses (the cup thicker and larger
// on the outer side), a short black bridge over the nose and a black strap
// from each outer cup toward the ear (face-oval side landmark), all with a
// faint steel edge toward the key light. The glass is matte light grey with
// one soft brighter diagonal reflection stripe (~40 deg) across the upper
// part and a slightly darker lower-right rim area printed through a faint
// halftone. No white, no glow.
// halftone.glsl is inserted after the header.

uniform vec4 uLensA[2];   // centre px (xy), unit x axis toward the outer side (zw)
uniform vec4 uLensB[2];   // unit y axis (xy), y radius px (z), foreshortening (w)
uniform float uLensH[2];  // squint height scale
uniform vec2 uStrap[2];   // strap end px per lens
uniform float uLensAspect; // x / y radius ratio
uniform float uCell;      // halftone period, output px
uniform vec3 uBlack;
uniform vec3 uGraphite;
uniform vec3 uSteel;
uniform vec3 uPaper;
out vec4 outColor;

// --- Cups, bridge, straps (lens radii) ---
const float INNER_RIM  = 0.07;              // dark rim just inside the cup
const float CUP_IN     = 0.17;              // cup thickness on the nose side ...
const float CUP_OUT    = 0.32;              // ... and on the outer side
const float BRIDGE_HALF = 0.13;             // bridge half-thickness
const float BRIDGE_RAISE = 0.12;            // bridge above the centre line
const float STRAP_HALF = 0.24;              // strap half-thickness at the cup
const float STRAP_HALF_END = 0.17;          // ... and at the ear
const float EDGE_HL_PX = 1.2;               // faint steel edge toward the light
const vec2  LIGHT_SCREEN = vec2(-0.6, 0.8); // key light direction on screen (upper left)
// --- Glass ---
const vec3  GLASS      = vec3(0.7686);      // #C4C4C4 matte
const vec3  GLASS_DARK = vec3(0.6039);      // #9A9A9A lower-right rim area
const vec3  GLASS_DARK_INK = vec3(0.48);    // halftone ink of the darker part
const float STRIPE_ANGLE = 0.6981317;       // 40 deg
const float STRIPE_OFFSET = 0.36;           // stripe centre toward the upper left, lens radii
const float STRIPE_HALF = 0.25;             // 25% of the lens width
const float STRIPE_SOFT = 0.07;

// Signed distance (px, negative inside) to a capsule a-b with radii ra, rb (linear).
float sdCapsule(vec2 p, vec2 a, vec2 b, float ra, float rb) {
  vec2 ba = b - a;
  float t = clamp(dot(p - a, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(p - a - ba * t) - mix(ra, rb, t);
}

// Lens-space coordinates of px for lens i (unit circle = lens), plus the radius px in .z.
vec3 lensSpace(int i, vec2 px) {
  vec4 a = uLensA[i];
  vec4 b = uLensB[i];
  vec2 d = px - a.xy;
  float rad = max(b.z, 1e-3);
  vec2 p = vec2(dot(d, a.zw), dot(d, b.xy)) / rad;
  p.x /= uLensAspect * b.w;
  p.y /= uLensH[i];
  return vec3(p, rad);
}

// Cup outer radius (lens units) in direction p (thicker toward the outer side, +x).
float cupRadius(vec2 p) {
  float c = p.x / max(length(p), 1e-4);
  return 1.0 + mix(CUP_IN, CUP_OUT, smoothstep(-0.4, 1.0, c));
}

void main() {
  vec2 px = gl_FragCoord.xy;
  vec3 l0 = lensSpace(0, px);
  vec3 l1 = lensSpace(1, px);
  float rad = 0.5 * (l0.z + l1.z);

  // Black parts as one signed distance field (px): cups, bridge, straps.
  // Lens-space distances are scaled back by the y radius (approximate px).
  float r0 = length(l0.xy), r1 = length(l1.xy);
  float d = min((r0 - cupRadius(l0.xy)) * l0.z, (r1 - cupRadius(l1.xy)) * l1.z);
  vec4 a0 = uLensA[0], a1 = uLensA[1];
  vec4 b0 = uLensB[0], b1 = uLensB[1];
  vec2 in0 = a0.xy - a0.zw * b0.z * b0.w * uLensAspect * 0.8 + b0.xy * BRIDGE_RAISE * b0.z;
  vec2 in1 = a1.xy - a1.zw * b1.z * b1.w * uLensAspect * 0.8 + b1.xy * BRIDGE_RAISE * b1.z;
  d = min(d, sdCapsule(px, in0, in1, BRIDGE_HALF * rad, BRIDGE_HALF * rad));
  for (int i = 0; i < 2; i++) {
    vec4 a = uLensA[i];
    vec4 b = uLensB[i];
    vec2 outer = a.xy + a.zw * b.z * b.w * uLensAspect * 0.9;
    vec2 e = uStrap[i];
    // The strap runs outward only (no strap when the end is not beyond the cup).
    if (dot(e - outer, a.zw) > 0.0) d = min(d, sdCapsule(px, outer, e, STRAP_HALF * b.z, STRAP_HALF_END * b.z));
  }
  float aaD = max(fwidth(d), 1e-3) * 0.75;
  float black = 1.0 - smoothstep(-aaD, aaD, d);
  // Faint steel edge on the black parts where the outline faces the key light.
  vec2 gd = vec2(dFdx(d), dFdy(d));
  vec2 nrm = length(gd) > 1e-5 ? normalize(gd) : vec2(0.0, 1.0);
  float facing = smoothstep(0.3, 0.85, dot(nrm, LIGHT_SCREEN));
  float edgeLine = smoothstep(-EDGE_HL_PX - aaD, -EDGE_HL_PX + aaD, d) * facing;
  vec3 frameCol = mix(uBlack, mix(uGraphite, uSteel, facing), edgeLine);

  // Glass of the nearer lens at this pixel.
  vec3 l = r0 < r1 ? l0 : l1;
  int li = r0 < r1 ? 0 : 1;
  float r = length(l.xy);
  float aa = max(fwidth(r), 1e-4) * 0.75;
  float inGlass = 1.0 - smoothstep(1.0 - INNER_RIM - aa, 1.0 - INNER_RIM + aa, r);
  // Screen-space lens coordinates (y up), so the reflection follows the key light.
  vec4 la = uLensA[li];
  vec4 lb = uLensB[li];
  vec2 s = (px - la.xy) / l.z;
  s.x /= uLensAspect * lb.w;
  vec2 sn = vec2(-sin(STRIPE_ANGLE), cos(STRIPE_ANGLE)); // stripe normal, toward the upper left
  float sd = abs(dot(s, sn) - STRIPE_OFFSET);
  float stripe = 1.0 - smoothstep(STRIPE_HALF - STRIPE_SOFT, STRIPE_HALF + STRIPE_SOFT, sd);
  vec2 dir = r > 1e-4 ? s / max(length(s), 1e-4) : vec2(0.0);
  float darkAmt = smoothstep(0.45, 0.92, r) * smoothstep(-0.2, 0.75, dot(dir, normalize(vec2(0.7, -0.7))));
  vec3 darkGlass = htPrint(GLASS_DARK_INK, GLASS, GLASS_DARK.g, px, uCell);
  vec3 glass = mix(GLASS, darkGlass, darkAmt);
  glass = mix(glass, uPaper, stripe * (1.0 - 0.6 * darkAmt));

  vec3 col = mix(frameCol, glass, inGlass);
  float alpha = max(black, inGlass);
  outColor = vec4(col * alpha, alpha);
}
