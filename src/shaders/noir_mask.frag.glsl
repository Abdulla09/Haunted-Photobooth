#version 300 es
precision highp float;

// Spider-Noir fabric mask on the tracked face mesh. One hard key light from
// the upper left; 3-step toon on the smooth mesh normal (d = dot(n, L)):
// black for surfaces turned away (far cheek side, under the nose, under the
// chin, the silhouette), a dark coal halftone over the face front whose dots
// grow with d (the light falls off gradually across the face), and a steel
// halftone on the lit cheek / nose side. ~2 px soft steps (fwidth); a small
// extra light on the muzzle.
// Web: face-local coordinates (vWeb, cm, origin at the nose bridge, see
// maskMesh.webCoords) unrolled on a vertical cylinder around the face, so
// the pattern follows the real surface without the canonical UV unwrap's
// stretch. Straight radials from the bridge over 360 deg, smooth rings that
// sag slightly toward the centre between the radials, ~1.3 px lines (widths
// from the screen gradient of the web coordinates). Ink lines on the lit
// fabric (the halftone cleared to the flat tone in a ~2 px band so they
// read), steel lines at ~0.3 alpha on the dark fabric.
// Output is opaque (MSAA-resolved and composited premultiplied).
// halftone.glsl is inserted after the header.

uniform vec3 uLightDir;    // normalized, view space
uniform float uCell;       // halftone period, output px
uniform vec3 uBlack;
uniform vec3 uInk;
uniform vec3 uCoal;
uniform vec3 uGraphite;
uniform vec3 uSteel;
uniform vec3 uSilver;
in vec3 vNormal;
in vec2 vUv;
in vec3 vWeb;
out vec4 outColor;

// --- Toon (d = dot(n, L)): a camera-facing front is ~0.5, the lit cheek ~0.73, the far cheek ~0.05,
// the far side ~-0.35, under the nose ~-0.3. ---
const float T_COAL   = 0.0;            // black below
const float T_STEEL  = 0.57;           // steel above
const vec2  COAL_TONE = vec2(0.055, 0.135);  // coal halftone mean grey from T_COAL up to T_STEEL
const vec2  STEEL_TONE = vec2(0.36, 0.44);   // steel halftone mean grey from T_STEEL up to STEEL_FULL
const float STEEL_FULL = 0.8;
const float STEP_SOFT = 1.0;           // half-width of a step in fwidth units (~2 px)
const vec2  MUZZLE_C = vec2(0.5, 0.33); // muzzle centre (UV)
const vec2  MUZZLE_R = vec2(0.22, 0.13);
const float MUZZLE_BIAS = 0.1;
const float EDGE_DARK = 0.18;          // n.z below this turns black (silhouette)
// --- Web (cm on the unrolled cylinder) ---
const float CYL_R = 11.0;              // cylinder radius ...
const float CYL_D = 11.2;              // ... its axis this far behind the nose bridge
const int   WEB_SPOKES = 14;
const float WEB_STEP = 0.44879895;     // 2 pi / 14
const float WEB_PHASE = 0.0;           // spokes at 0 / 180 deg: none runs straight down the nose midline
const float WEB_SAG = 0.08;
const float WEB_R_MIN = 0.55;          // no lines right at the centre
const float WEB_RINGS[6] = float[6](1.2, 2.25, 3.6, 5.3, 7.4, 10.0);
const float WEB_RING_GAP = 1.05;       // smallest ring spacing (for the crowding fade)
const float WEB_HALF_PX = 0.65;        // ~1.3 px lines
const float WEB_HALO_PX = 2.0;         // the screen is cleared to the flat tone this far from a line
const float WEB_MIN_SPACING_PX = 3.5;  // fade where the lines crowd together (grazing sides)
const float WEB_ALPHA_LIT = 0.85;
const float WEB_ALPHA_DARK = 0.3;
const float PI = 3.14159265;

void main() {
  vec2 px = gl_FragCoord.xy;
  vec3 n = normalize(vNormal);

  // --- Toon shading ---
  vec2 mq = (vUv - MUZZLE_C) / MUZZLE_R;
  // The muzzle lift only raises the coal tone, never into steel (no stray islands on the lips).
  float d0 = dot(n, uLightDir);
  float d = max(d0, min(d0 + MUZZLE_BIAS * exp(-dot(mq, mq)), T_STEEL - 0.04));
  float aa = max(fwidth(d) * STEP_SOFT, 1e-4);
  float edge = smoothstep(EDGE_DARK - 0.06, EDGE_DARK + 0.06, n.z);
  float s1 = smoothstep(T_COAL - aa, T_COAL + aa, d) * edge;
  float s2 = smoothstep(T_STEEL - aa, T_STEEL + aa, d) * edge;
  float coalT = mix(COAL_TONE.x, COAL_TONE.y, smoothstep(T_COAL, T_STEEL, d));
  float steelT = mix(STEEL_TONE.x, STEEL_TONE.y, smoothstep(T_STEEL, STEEL_FULL, d));
  vec3 coalP = htPrint(uBlack, uGraphite, coalT, px, uCell);
  vec3 steelP = htPrint(uCoal, uSilver, steelT, px, uCell);
  vec3 col = mix(uBlack, coalP, s1);
  col = mix(col, steelP, s2);

  // --- Web on the unrolled cylinder ---
  vec2 q = vec2(CYL_R * atan(vWeb.x, vWeb.z + CYL_D), vWeb.y);
  vec2 qx = dFdx(q);
  vec2 qy = dFdy(q);
  float r = length(q);
  float th = atan(q.y, q.x);
  // Nearest radial (a straight line through the centre).
  float k = floor(th / WEB_STEP - WEB_PHASE + 0.5);
  float a = (k + WEB_PHASE) * WEB_STEP;
  vec2 perp = vec2(-sin(a), cos(a));
  float fr = dot(q, perp);
  float gr = max(length(vec2(dot(perp, qx), dot(perp, qy))), 1e-7);
  float dRad = abs(fr) / gr;
  // Nearest ring, sagging toward the centre between the radials.
  float ph = fract(th / WEB_STEP - WEB_PHASE);
  float sag = 1.0 - WEB_SAG * sin(PI * ph);
  float rs = r / sag;
  float dr = 1e9;
  for (int i = 0; i < 6; i++) dr = min(dr, abs(rs - WEB_RINGS[i]));
  vec2 rad = r > 1e-6 ? q / r : vec2(0.0, 1.0);
  float gg = max(length(vec2(dot(rad, qx), dot(rad, qy))), 1e-7);
  float dRing = dr * sag / gg;
  float dpx = min(dRad, dRing);
  // Fade where neighbouring lines get too close in px (grazing sides), and at the very centre.
  float spacing = min(r * WEB_STEP / gr, WEB_RING_GAP / gg);
  float fade = smoothstep(WEB_MIN_SPACING_PX, 2.0 * WEB_MIN_SPACING_PX, spacing)
             * smoothstep(WEB_R_MIN, WEB_R_MIN + 0.4, r) * edge;
  float line = (1.0 - smoothstep(WEB_HALF_PX - 0.5, WEB_HALF_PX + 0.5, dpx)) * fade;
  // The dots would swallow a thin line: printed fabric goes to its flat tone right around it.
  float halo = (1.0 - smoothstep(WEB_HALO_PX - 0.5, WEB_HALO_PX + 0.5, dpx)) * fade * s1;
  col = mix(col, mix(vec3(coalT), vec3(steelT), s2), halo);
  col = mix(col, mix(uInk, uGraphite, 0.3), line * WEB_ALPHA_LIT * s2);
  col = mix(col, uSteel, line * WEB_ALPHA_DARK * (1.0 - s2));

  outColor = vec4(col, 1.0);
}
