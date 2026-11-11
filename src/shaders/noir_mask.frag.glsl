#version 300 es
precision highp float;

// Spider-Noir fabric on the sculpted mask mesh. One hard key light from the
// upper left; 3-step toon on the mesh normal (d = dot(n, L)): solid black
// for surfaces turned away and the silhouette, a dark coal halftone over the
// front, a steel halftone on the lit side, ~2 px soft steps (fwidth). The
// muzzle (canonical face space) gets a little extra light.
// Web: the line mask baked from the model's texture (noir_mask_web.png,
// lines = 1, mipmapped linear). On the lit fabric the lines are darker than
// the fabric (ink / graphite, the halftone cleared to its flat tone in a
// slightly wider band so they read); on the dark fabric they are slightly
// lighter (steel at low alpha). The goggles cover the web around the eyes.
// Output is opaque (MSAA-resolved and composited premultiplied).
// halftone.glsl is inserted after the header.

uniform vec3 uLightDir;    // normalized, view space
uniform float uCell;       // halftone period, output px
uniform sampler2D uWeb;
uniform vec3 uBlack;
uniform vec3 uInk;
uniform vec3 uCoal;
uniform vec3 uGraphite;
uniform vec3 uSteel;
uniform vec3 uSilver;
in vec3 vNView;
in vec3 vPosView;
in vec3 vPosFace;
in vec2 vUv;
out vec4 outColor;

const float T_COAL = 0.02;             // black below
const float T_STEEL = 0.62;            // steel above
const vec2  COAL_TONE = vec2(0.05, 0.13);
const vec2  STEEL_TONE = vec2(0.34, 0.44);
const float STEEL_FULL = 0.85;
const float STEP_SOFT = 1.0;           // half-width of a step in fwidth units (~2 px)
const vec3  MUZZLE_C = vec3(0.0, -5.0, 6.5);   // canonical cm
const vec3  MUZZLE_R = vec3(3.5, 2.6, 3.0);
const float MUZZLE_BIAS = 0.12;
const float EDGE_DARK = 0.2;           // facing ratio below this turns black (silhouette)
const float WEB_LO = 0.3;
const float WEB_HI = 0.65;
const float WEB_HALO_BIAS = 1.6;       // mip bias of the wider "clear" band
const float WEB_ALPHA_LIT = 0.85;
const float WEB_ALPHA_DARK = 0.32;

void main() {
  vec2 px = gl_FragCoord.xy;
  vec3 n = normalize(vNView);
  if (!gl_FrontFacing) n = -n;
  vec3 toEye = normalize(-vPosView);

  // --- Toon shading ---
  vec3 mq = (vPosFace - MUZZLE_C) / MUZZLE_R;
  float d0 = dot(n, uLightDir);
  // The muzzle lift only raises the coal tone, never into steel.
  float d = max(d0, min(d0 + MUZZLE_BIAS * exp(-dot(mq, mq)), T_STEEL - 0.04));
  float aa = max(fwidth(d) * STEP_SOFT, 1e-4);
  float edge = smoothstep(EDGE_DARK - 0.08, EDGE_DARK + 0.08, dot(n, toEye));
  float s1 = smoothstep(T_COAL - aa, T_COAL + aa, d) * edge;
  float s2 = smoothstep(T_STEEL - aa, T_STEEL + aa, d) * edge;
  float coalT = mix(COAL_TONE.x, COAL_TONE.y, smoothstep(T_COAL, T_STEEL, d));
  float steelT = mix(STEEL_TONE.x, STEEL_TONE.y, smoothstep(T_STEEL, STEEL_FULL, d));
  vec3 coalP = htPrint(uBlack, uGraphite, coalT, px, uCell);
  vec3 steelP = htPrint(uCoal, uSilver, steelT, px, uCell);
  vec3 col = mix(uBlack, coalP, s1);
  col = mix(col, steelP, s2);

  // --- Web ---
  float w = texture(uWeb, vUv).r;
  float line = smoothstep(WEB_LO, WEB_HI, w) * edge;
  float halo = smoothstep(0.08, 0.25, texture(uWeb, vUv, WEB_HALO_BIAS).r) * edge * s1;
  col = mix(col, mix(vec3(coalT), vec3(steelT), s2), halo);
  col = mix(col, mix(uInk, uGraphite, 0.3), line * WEB_ALPHA_LIT * s2);
  col = mix(col, uSteel, line * WEB_ALPHA_DARK * (1.0 - s2));

  outColor = vec4(col, 1.0);
}
