#version 300 es
precision highp float;

// Spider-Noir fabric mask on the tracked face mesh. One hard key light from
// the upper left; 3-step toon on the smooth mesh normal: black below the
// terminator, coal through the halftone, steel through the halftone at the
// peak, ~2 px soft steps (fwidth), a small extra light on the muzzle.
// Web printed in UV space: radial lines from the nose bridge (uWebCenter)
// over 360 deg, crossed by rings that sag toward the centre between the
// radials; widths in screen px from the analytic screen gradient of the web
// coordinates, so the lines stay ~1.4 px and wrap with the surface. Ink /
// graphite lines on the lit fabric (the halftone cleared to the flat tone
// in a ~2 px band around them so they read), faint graphite / steel lines
// on black.
// Output is opaque (MSAA-resolved and composited premultiplied).
// halftone.glsl is inserted after the header.

uniform vec3 uLightDir;    // normalized, view space
uniform float uCell;       // halftone period, output px
uniform vec2 uWebCenter;   // UV of the nose bridge
uniform vec3 uBlack;
uniform vec3 uInk;
uniform vec3 uCoal;
uniform vec3 uGraphite;
uniform vec3 uSteel;
uniform vec3 uSilver;
in vec3 vNormal;
in vec2 vUv;
out vec4 outColor;

// --- Toon (dot(n, L)); a camera-facing front is 0.506 (coal), the lit cheek ~0.72 (steel), the shadow cheek ~0.16 (black). ---
const float T_COAL   = 0.4;            // black below
const float T_STEEL  = 0.63;           // steel above
const float STEP_SOFT = 1.0;           // half-width of a step in fwidth units (~2 px)
const vec2  MUZZLE_C = vec2(0.5, 0.33); // muzzle centre (UV)
const vec2  MUZZLE_R = vec2(0.22, 0.13);
const float MUZZLE_BIAS = 0.14;
const float EDGE_DARK = 0.18;          // n.z below this turns black (silhouette)
// --- Web (q = UV offset from the bridge, v stretched to roughly isotropic cm) ---
const float WEB_V_SCALE = 1.36;
const int   WEB_SPOKES = 14;
const float WEB_STEP = 0.44879895;     // 2 pi / 14
const float WEB_PHASE = 0.0;           // spoke at 0 deg: none runs straight down the nose midline
const float WEB_SAG = 0.1;
const float WEB_R_MIN = 0.035;         // no lines right at the centre
const float WEB_RINGS[6] = float[6](0.075, 0.14, 0.23, 0.35, 0.5, 0.69);
const float WEB_HALF_PX = 0.7;         // ~1.4 px lines
const float WEB_HALO_PX = 2.2;         // on lit fabric the screen is cleared to the flat tone this far from a line
const float WEB_MIN_SPACING_PX = 3.5;  // fade where the lines crowd together (grazing sides)
const float WEB_ALPHA_LIT = 0.85;
const float WEB_ALPHA_DARK = 0.25;
const float PI = 3.14159265;

void main() {
  vec2 px = gl_FragCoord.xy;
  vec3 n = normalize(vNormal);

  // --- Toon shading ---
  vec2 mq = (vUv - MUZZLE_C) / MUZZLE_R;
  // The muzzle lift only raises shadow toward coal, never into steel (no stray islands on the lips).
  float d0 = dot(n, uLightDir);
  float d = max(d0, min(d0 + MUZZLE_BIAS * exp(-dot(mq, mq)), T_STEEL - 0.04));
  float aa = max(fwidth(d) * STEP_SOFT, 1e-4);
  float edge = smoothstep(EDGE_DARK - 0.06, EDGE_DARK + 0.06, n.z);
  float s1 = smoothstep(T_COAL - aa, T_COAL + aa, d) * edge;
  float s2 = smoothstep(T_STEEL - aa, T_STEEL + aa, d) * edge;
  vec3 coalP = htPrint(uBlack, uGraphite, uCoal.g, px, uCell);
  vec3 steelP = htPrint(uCoal, uSilver, uSteel.g, px, uCell);
  vec3 col = mix(uBlack, coalP, s1);
  col = mix(col, steelP, s2);

  // --- Web ---
  vec2 q = (vUv - uWebCenter) * vec2(1.0, WEB_V_SCALE);
  vec2 qx = dFdx(q);
  vec2 qy = dFdy(q);
  float r = length(q);
  float th = atan(q.y, q.x);
  // Nearest radial.
  float k = floor(th / WEB_STEP - WEB_PHASE + 0.5);
  float a = (k + WEB_PHASE) * WEB_STEP;
  vec2 perp = vec2(-sin(a), cos(a));
  float fr = dot(q, perp);
  float gr = length(vec2(dot(perp, qx), dot(perp, qy)));
  float dRad = abs(fr) / max(gr, 1e-7);
  // Nearest ring, sagging toward the centre between the radials.
  float ph = fract(th / WEB_STEP - WEB_PHASE);
  float sag = 1.0 - WEB_SAG * sin(PI * ph);
  float rs = r / sag;
  float dr = 1e9;
  for (int i = 0; i < 6; i++) dr = min(dr, abs(rs - WEB_RINGS[i]));
  vec2 rad = r > 1e-6 ? q / r : vec2(0.0, 1.0);
  float gg = length(vec2(dot(rad, qx), dot(rad, qy)));
  float dRing = dr * sag / max(gg, 1e-7);
  float dpx = min(dRad, dRing);
  // Fade where neighbouring radials are too close in px, and at the very centre.
  float spacing = r * WEB_STEP / max(gr, 1e-7);
  float fade = smoothstep(WEB_MIN_SPACING_PX, 2.0 * WEB_MIN_SPACING_PX, min(spacing, 0.065 / max(gg, 1e-7)))
             * smoothstep(WEB_R_MIN, WEB_R_MIN + 0.02, r);
  float line = (1.0 - smoothstep(WEB_HALF_PX - 0.5, WEB_HALF_PX + 0.5, dpx)) * fade;
  // The dots would swallow a thin dark line: lit fabric goes to its flat tone right around it.
  float halo = (1.0 - smoothstep(WEB_HALO_PX - 0.5, WEB_HALO_PX + 0.5, dpx)) * fade * s1;
  col = mix(col, mix(uCoal, uSteel, s2), halo);
  vec3 litLine = mix(uInk, uGraphite, s2);
  col = mix(col, litLine, line * WEB_ALPHA_LIT * s1);
  col = mix(col, mix(uGraphite, uSteel, 0.4), line * WEB_ALPHA_DARK * (1.0 - s1));

  outColor = vec4(col, 1.0);
}
