#version 300 es
precision highp float;

// Procedural jack-o'-lantern, comic shading: flat cel bands, fine 45-degree
// halftone dots (darker dots of the same hue) in the midtones, thin ink on
// the silhouette (the grade adds the print misregistration).
// uPart: 0 shell (outer skin), 1 interior (inner wall + cut faces), 2 stem.
//   shell: saturated orange (#F07A12) in three bands, the rib grooves
//     (vUv.y = groove 0..1) darkening to #C2490A with a thin dark crease, a
//     subtle cel waxy specular from the key light (upper left);
//   interior: lit only by the candle inside (uCandle, model cm; uFlicker.x
//     brightness, .y sideways sway, changing on twos): the inner wall in
//     candle bands from a hot pale yellow through #FFD21E and #F6A313 down to
//     a deep ember, brightest low and at the back near the candle; the cut
//     faces of the carving (vUv.y ~ 1) a paler flesh orange, warmed by the
//     candle on the side that faces it;
//   stem: green-brown (#4B5B21 at the foot to #6B4A22 on the curl), banded.
// vUv.x = ambient openness (crevices darker). Output is premultiplied (opaque).
// htCoverage: halftone.glsl (inserted after the header).

uniform highp int uPart;
uniform vec3 uLightDir;   // normalized, view space
uniform vec3 uCandle;     // model cm
uniform vec2 uFlicker;    // x: brightness (~0.8-1.1), y: sway -1..1
uniform float uCell;      // halftone cell, output px
in vec3 vNView;
in vec3 vPosView;
in vec3 vPosModel;
in vec3 vNModel;
in vec2 vUv;
out vec4 outColor;

const vec3 INK = vec3(0.039, 0.039, 0.063);       // #0A0A10
const vec3 OR_HI = vec3(1.0, 0.604, 0.18);        // #FF9A2E lit skin
const vec3 OR_MID = vec3(0.941, 0.478, 0.071);    // #F07A12
const vec3 OR_LO = vec3(0.761, 0.286, 0.039);     // #C2490A grooves / shadow
const vec3 OR_DEEP = vec3(0.48, 0.15, 0.024);     // crease line
const vec3 WAX = vec3(1.0, 0.86, 0.6);            // waxy highlight
const vec3 HOT = vec3(1.0, 0.95, 0.66);           // hot pale yellow at the flame
const vec3 YEL = vec3(1.0, 0.824, 0.118);         // #FFD21E
const vec3 ORY = vec3(0.965, 0.639, 0.075);       // #F6A313
const vec3 DOT = vec3(0.886, 0.455, 0.055);       // #E2740E halftone dots of the glow
const vec3 EMBER = vec3(0.62, 0.22, 0.04);        // far, dim inner wall
const vec3 FLESH_HI = vec3(1.0, 0.76, 0.40);      // pale flesh, candle side
const vec3 FLESH = vec3(0.965, 0.62, 0.28);       // #F69E48
const vec3 FLESH_LO = vec3(0.87, 0.47, 0.16);
const vec3 STEM_G = vec3(0.294, 0.357, 0.129);    // #4B5B21
const vec3 STEM_B = vec3(0.420, 0.290, 0.133);    // #6B4A22

const float WRAP = 0.35;

// Three flat bands with halftone dots of `dots` across the middle band.
vec3 celBands(float t, vec3 hi, vec3 mid, vec3 lo, vec3 dots, vec2 bands) {
  vec2 px = gl_FragCoord.xy;
  if (t > bands.y) return hi;
  if (t < bands.x) return lo;
  float k = (t - bands.x) / (bands.y - bands.x); // 0 dark side .. 1 light side of the band
  return mix(dots, mid, htCoverage(mix(0.55, 1.0, k), px, uCell));
}

// Ink on the silhouette: where the surface turns away from the viewer.
float rimInk(vec3 n, vec3 v) {
  float ndv = dot(n, v);
  float aa = max(fwidth(ndv), 1e-3);
  return 1.0 - smoothstep(0.17 - aa, 0.17 + aa, ndv);
}

void main() {
  vec3 n = normalize(vNView);
  vec3 v = normalize(-vPosView);
  float ao = clamp(vUv.x, 0.0, 1.0);
  if (!gl_FrontFacing) {
    outColor = vec4(EMBER * 0.5, 1.0); // never visible through a closed wall; dark if it is
    return;
  }
  vec3 col;
  if (uPart == 1) {
    // Candle light, model space: inverse-square-ish falloff, half wrapped
    // (the hollow fills with bounce light), brighter low and at the back.
    vec3 c = uCandle + vec3(0.35 * uFlicker.y, 0.0, 0.0);
    vec3 L = c - vPosModel;
    float d = length(L);
    float facing = 0.45 + 0.55 * max(dot(normalize(vNModel), L / max(d, 1e-3)), 0.0);
    float I = uFlicker.x * (0.5 + facing * 1.4 / (1.0 + (d / 10.0) * (d / 10.0)));
    I += 0.18 * smoothstep(2.0, -9.0, vPosModel.y) + 0.12 * smoothstep(-2.0, -12.0, vPosModel.z);
    I *= mix(0.75, 1.0, ao);
    if (vUv.y > 0.5) {
      // Cut faces: paler flesh, candle side brightest.
      float t = 0.55 * I + 0.25 * max(dot(n, uLightDir), 0.0);
      col = t > 0.5 ? FLESH_HI : t > 0.28 ? FLESH : FLESH_LO;
    } else {
      if (I > 1.3) col = HOT;
      else if (I > 0.62) col = YEL;
      else if (I > 0.24) col = celBands(I, ORY, ORY, DOT, DOT, vec2(0.24, 0.62));
      else col = EMBER;
    }
    outColor = vec4(col, 1.0);
    return;
  }

  float dl = dot(n, uLightDir);
  float diff = max((dl + WRAP) / (1.0 + WRAP), 0.0);
  float t = diff * mix(0.55, 1.0, ao);
  if (uPart == 2) {
    float brown = clamp(smoothstep(11.0, 13.2, vPosModel.y) + smoothstep(1.2, 3.2, vPosModel.x), 0.0, 1.0);
    vec3 base = mix(STEM_G, STEM_B, brown);
    col = celBands(t, base * 1.45, base, base * 0.55, base * 0.62, vec2(0.3, 0.62));
  } else {
    float g = clamp(vUv.y, 0.0, 1.0);
    t *= 1.0 - 0.35 * smoothstep(0.3, 0.9, g); // the groove turns away and is shadowed
    col = celBands(t, OR_HI, OR_MID, OR_LO, OR_LO, vec2(0.3, 0.6));
    col = mix(col, OR_LO, 0.75 * smoothstep(0.55, 0.8, g));
    col = mix(col, OR_DEEP, smoothstep(0.86, 0.97, g));
    // Subtle waxy highlight: a soft-edged cel spot.
    vec3 h = normalize(uLightDir + v);
    float sp = pow(max(dot(n, h), 0.0), 40.0) * ao * (1.0 - g);
    col = mix(col, WAX, 0.55 * smoothstep(0.45, 0.6, sp));
  }
  col = mix(col, INK, rimInk(n, v));
  outColor = vec4(col, 1.0);
}
