#version 300 es
precision highp float;

// Spider-Noir popped trench-coat collar (vertex stage: noir_hat.vert.glsl,
// whose "hat" varyings carry collar space here). Same look as the fedora:
// one hard key light from the upper left (view space), hard cel step, lit
// wool from coal to silver printed through the shared screen-space halftone,
// solid black below the terminator. The lining (material 1: inner face,
// bottom edge) is solid black. Thin rim on silhouette edges facing up-left
// (key side) and up-right (back light). Opaque output; the pass composites
// it premultiplied. halftone.glsl is inserted after the header.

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
const float WEAVE_AMOUNT = 0.04;               // +-4% tone noise on the wool
const float WEAVE_SCALE  = 3.0;                // noise cells per cm
const vec2  RIM_BACK     = vec2(0.6, 0.8);     // back light: up-right (normalized)
const vec2  RIM_KEY      = vec2(-0.6, 0.8);    // key side: up-left (normalized)
const float RIM_START    = 0.84;               // fresnel (1 - n.v) where the rim starts
const float RIM_FULL     = 0.93;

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
  if (vMat > 0.5) {
    outColor = vec4(uBlack, 1.0); // lining: solid black
    return;
  }
  vec2 px = gl_FragCoord.xy;
  vec3 n = normalize(vNView);
  vec3 v = normalize(-vPosView);

  float d = dot(n, uLightDir);
  float aa = max(fwidth(d) * 0.75, 1e-4);
  float lit = smoothstep(uTerminator - aa, uTerminator + aa, d);
  float u = clamp((d - uTerminator) / (1.0 - uTerminator), 0.0, 1.0);
  float k = 1.0 + WEAVE_AMOUNT * (2.0 * valueNoise(vPosHat * WEAVE_SCALE) - 1.0);
  vec3 target = mix(uCoal, uSilver, u) * k;
  vec3 printed = htPrint(mix(uBlack, uGraphite, u), mix(uCoal, uPaper, u), target.g, px, uCell);
  vec3 color = mix(uBlack, printed, lit);

  float fres = 1.0 - clamp(dot(n, v), 0.0, 1.0);
  float faa = max(fwidth(fres), 1e-3);
  float edge = smoothstep(RIM_START - faa, RIM_FULL + faa, fres);
  vec2 nxy = n.xy / max(length(n.xy), 1e-4);
  float facing = smoothstep(0.35, 0.8, max(dot(nxy, RIM_BACK), dot(nxy, RIM_KEY)));
  color = mix(color, uSilver, edge * facing);

  outColor = vec4(color, 1.0);
}
