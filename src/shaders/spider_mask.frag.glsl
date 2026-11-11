#version 300 es
precision highp float;

// Spider-Man mask, comic cel shading in the model's own colours. One key
// light from the upper left (view space).
//   head (uPart 0): albedo from the baseColor texture (red fabric, its thin
//     dark web lines pushed to ink), 3 cel steps on dot(n, L): shadow 0.45
//     (slightly toward navy), mid 0.8 with dark red halftone dots, lit 1.0;
//     ~2 px soft steps (fwidth); thin ink rim where the surface turns away
//     from the viewer (fresnel).
//   glass (uPart 1): flat white #FFFFFF, a soft grey cel shadow on the lower
//     half of each lens, a small hard-edged glint up and inward over a thin
//     pale-cyan crescent (no ink).
//   frames (uPart 2): solid ink.
// Output is opaque (MSAA-resolved and composited premultiplied).
// halftone.glsl is inserted after the header.

uniform highp int uPart;  // highp: shared with the vertex shader
uniform vec3 uRed;         // dominant mask red
uniform vec3 uInk;
uniform vec3 uNavy;
uniform vec3 uLightDir;    // normalized, view space
uniform float uCell;       // halftone period, output px
uniform vec2 uLensC;       // lens centre (|x| after the squeeze, y), canonical cm
uniform sampler2D uTex;
in vec3 vNView;
in vec3 vPosView;
in vec3 vPosFace;
in vec2 vUv;
out vec4 outColor;

const float T_SHADOW = 0.12;     // dot(n, L) below: shadow tone
const float T_LIT = 0.6;         // above: lit tone
const float TONE_SHADOW = 0.45;
const float TONE_MID = 0.8;
const float SHADOW_NAVY = 0.22;  // shadow tint toward navy
const float HT_DOT = 0.62;       // dot colour = albedo * this (dark red)
const float HT_TONE = 0.78;      // paper share of the midtone screen (small dots)
const float STEP_SOFT = 1.0;     // half-width of a step in fwidth units
const float TEX_MIX = 0.45;      // share of the texture's own fabric shading vs the flat dominant red
const vec2  WEB = vec2(0.30, 0.50); // redness below WEB.x = line, above WEB.y = fabric
const vec2  RIM = vec2(0.14, 0.3);  // facing ratio: ink below .x, none above .y
const vec3  LENS_SHADOW = vec3(0.70, 0.73, 0.80); // soft grey, slightly cool
const float LENS_TILT = 0.35;    // shadow line rises toward the outside, cm per cm
const float SHADOW_Y = 0.2;      // shadow line this far below the lens centre, cm
const float SHADOW_SOFT = 0.12;  // half-width of its soft edge, cm
const vec2  GLINT_OFF = vec2(-0.45, 0.85); // glint centre from the lens centre (inward, up), cm
const vec2  GLINT_R = vec2(0.50, 0.22);    // glint radii along / across GLINT_AXIS, cm
const vec2  GLINT_AXIS = vec2(0.866, 0.5); // long axis rises toward the outside, like the lens
const float GLINT_RIM = 1.15;    // rim ellipse radius, glint radii ...
const vec2  GLINT_RIM_SHIFT = vec2(0.12, -0.6); // ... offset below the glint: a cool crescent under it
const vec3  GLINT_RIM_COL = vec3(0.55, 0.76, 0.88); // pale print cyan

float celStep(float d, float t) {
  float aa = max(fwidth(d) * STEP_SOFT, 1e-4);
  return smoothstep(t - aa, t + aa, d);
}

void main() {
  vec2 px = gl_FragCoord.xy;
  vec3 n = normalize(vNView);
  if (!gl_FrontFacing) n = -n;
  vec3 toEye = normalize(-vPosView);
  float d = dot(n, uLightDir);
  float facing = dot(n, toEye);
  vec3 col;

  if (uPart == 0) {
    vec3 tex = texture(uTex, vUv).rgb;
    float redness = tex.r - max(tex.g, tex.b);
    float line = 1.0 - smoothstep(WEB.x, WEB.y, redness);
    vec3 albedo = mix(uRed, tex, TEX_MIX);
    float s1 = celStep(d, T_SHADOW);
    float s2 = celStep(d, T_LIT);
    vec3 shadow = mix(albedo * TONE_SHADOW, uNavy, SHADOW_NAVY);
    vec3 mid = albedo * TONE_MID;
    vec3 midPrint = mix(albedo * HT_DOT, mid, htCoverage(HT_TONE, px, uCell));
    col = mix(shadow, midPrint, s1);
    col = mix(col, albedo, s2);
    col = mix(col, uInk, line);
    col = mix(uInk, col, smoothstep(RIM.x, RIM.y, facing));
  } else if (uPart == 1) {
    // Flat white; the lower half of each lens in a soft grey cel shadow
    // (canonical y below the lens centre, tilted up toward the outside like the lens).
    vec2 q = vec2(abs(vPosFace.x), vPosFace.y) - uLensC;
    float yl = q.y - LENS_TILT * q.x;
    float lower = 1.0 - smoothstep(-SHADOW_SOFT, SHADOW_SOFT, yl + SHADOW_Y);
    col = mix(vec3(1.0), LENS_SHADOW, lower);
    // Glint: a hard-edged white ellipse up and inward over a thin cool
    // print-cyan crescent below it, so it reads on the white glass.
    vec2 dq = q - GLINT_OFF;
    vec2 g = vec2(dot(dq, GLINT_AXIS), dot(dq, vec2(-GLINT_AXIS.y, GLINT_AXIS.x))) / GLINT_R;
    float r = length(g);
    float aa = max(fwidth(r), 1e-4);
    float rr = length((g - GLINT_RIM_SHIFT) / GLINT_RIM);
    float rim = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, rr);
    float core = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, r);
    col = mix(col, GLINT_RIM_COL, rim);
    col = mix(col, vec3(1.0), core);
  } else {
    col = uInk;
  }

  outColor = vec4(col, 1.0);
}
