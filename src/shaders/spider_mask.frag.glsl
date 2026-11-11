#version 300 es
precision highp float;

// Spider-Man mask, comic cel shading in the model's own colours. One key
// light from the upper left (view space).
//   head (uPart 0): albedo from the baseColor texture (red fabric, its thin
//     dark web lines pushed to ink), 3 cel steps on dot(n, L): shadow 0.45
//     (slightly toward navy), mid 0.8 with dark red halftone dots, lit 1.0;
//     ~2 px soft steps (fwidth); thin ink rim where the surface turns away
//     from the viewer (fresnel).
//   glass (uPart 1): flat white, a soft grey cel shadow on the lower half of
//     each lens, a small specular glint.
//   frames (uPart 2): flat black with a hard graphite glint.
// Output is opaque (MSAA-resolved and composited premultiplied).
// halftone.glsl is inserted after the header.

uniform highp int uPart;  // highp: shared with the vertex shader
uniform vec3 uColor;       // flat part colour (sRGB)
uniform vec3 uRed;         // dominant mask red
uniform vec3 uInk;
uniform vec3 uNavy;
uniform vec3 uLightDir;    // normalized, view space
uniform float uCell;       // halftone period, output px
uniform float uEyeY;       // lens centre height, canonical cm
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
const vec3  LENS_SHADOW = vec3(0.72, 0.75, 0.82);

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
  vec3 h = normalize(uLightDir + toEye);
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
    // Lower half of each lens in soft shadow (canonical y below the lens centre).
    float lower = 1.0 - smoothstep(uEyeY - 0.5, uEyeY + 0.1, vPosFace.y);
    col = mix(uColor, LENS_SHADOW, lower * 0.85);
    float spec = pow(max(dot(n, h), 0.0), 90.0);
    col = mix(col, vec3(1.0), smoothstep(0.35, 0.5, spec));
  } else {
    float spec = pow(max(dot(n, h), 0.0), 40.0);
    col = mix(uColor, vec3(0.32), smoothstep(0.45, 0.55, spec));
  }

  outColor = vec4(col, 1.0);
}
