#version 300 es
precision highp float;

// Spider-Noir felt fedora. One hard key light from the upper left (view
// space), hard cel step: below the terminator solid black, lit felt from
// coal to silver printed through the shared halftone screen in screen
// pixels (same screen as the figure, so it never swims with the mesh). The
// band is darker (max graphite) with a tight, faint specular highlight. A
// thin back-light rim on up / right facing silhouette edges. The brim
// underside is always black. Opaque output (alpha 1); the pass composites it
// premultiplied. halftone.glsl is inserted after the header.

uniform vec3 uLightDir;   // normalized, view space
uniform float uTerminator;
uniform float uCell;      // halftone period, output px
uniform vec3 uBlack;
uniform vec3 uInk;
uniform vec3 uCoal;
uniform vec3 uGraphite;
uniform vec3 uSteel;
uniform vec3 uSilver;
uniform vec3 uPaper;

in vec3 vNView;
in vec3 vPosView;
in vec3 vNHat;
in vec3 vPosHat;
flat in float vMat;
out vec4 outColor;

// --- Tunables ---
const float FIBRE_AMOUNT   = 0.03;              // +-3% tone noise on the felt
const float FIBRE_SCALE    = 2.2;               // noise cells per cm (and 3x finer octave)
const float UNDERSIDE_Y    = -0.35;             // hat-space normal y below this: underside, black
const float BAND_SPEC_POW  = 90.0;
const float BAND_SPEC_MIX  = 0.25;              // silver highlight at 25%
const vec2  RIM_DIR        = vec2(0.6, 0.8);    // back light: up and to the right (normalized)
const float RIM_START      = 0.86;              // fresnel (1 - n.v) where the rim starts
const float RIM_FULL       = 0.94;

float hash3(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float valueNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x),
                 mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x),
                 mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}

void main() {
  vec2 px = gl_FragCoord.xy;
  vec3 n = normalize(vNView);
  vec3 v = normalize(-vPosView);
  bool band = vMat > 0.5;
  bool under = normalize(vNHat).y < UNDERSIDE_Y;

  // Key light, crisp terminator.
  float d = dot(n, uLightDir);
  float aa = max(fwidth(d) * 0.75, 1e-4);
  float lit = under ? 0.0 : smoothstep(uTerminator - aa, uTerminator + aa, d);
  float u = clamp((d - uTerminator) / (1.0 - uTerminator), 0.0, 1.0);

  vec3 color;
  if (band) {
    vec3 target = mix(uCoal, uGraphite, u);
    vec3 printed = htPrint(mix(uBlack, uInk, u), mix(uCoal, uSteel, u), target.g, px, uCell);
    vec3 h = normalize(uLightDir + v);
    float spec = pow(max(dot(n, h), 0.0), BAND_SPEC_POW);
    float saa = max(fwidth(spec), 1e-3);
    float specMask = smoothstep(0.5 - saa, 0.5 + saa, spec);
    printed = mix(printed, uSilver, BAND_SPEC_MIX * specMask);
    color = mix(uBlack, printed, lit);
  } else {
    float fibre = valueNoise(vPosHat * FIBRE_SCALE) * 0.65 + valueNoise(vPosHat * FIBRE_SCALE * 3.0) * 0.35;
    float k = 1.0 + FIBRE_AMOUNT * (2.0 * fibre - 1.0);
    vec3 target = mix(uCoal, uSilver, u) * k;
    vec3 printed = htPrint(mix(uBlack, uGraphite, u), mix(uCoal, uPaper, u), target.g, px, uCell);
    color = mix(uBlack, printed, lit);
  }

  // Thin rim on silhouette edges facing up / right.
  if (!under) {
    float fres = 1.0 - clamp(dot(n, v), 0.0, 1.0);
    float faa = max(fwidth(fres), 1e-3);
    float edge = smoothstep(RIM_START - faa, RIM_FULL + faa, fres);
    vec2 nxy = n.xy / max(length(n.xy), 1e-4);
    float facing = smoothstep(0.35, 0.8, dot(nxy, RIM_DIR));
    color = mix(color, uSilver, edge * facing);
  }

  outColor = vec4(color, 1.0);
}
