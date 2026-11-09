#version 300 es
precision highp float;

// Spider-Noir background: the real room defocused and crushed to near black.
// Inputs are the mirrored luminance blurred at 1/4 res (uLum) and a wider
// bokeh blur at 1/8 res (uWide). Bright regions rise to graphite / steel and
// take a light halftone, light sources bloom softly up to silver, and a thin
// haze falls below the lights and drifts on the stepped clock. Opaque.
// uv: x right, y up. halftone.glsl is inserted after the header.

uniform sampler2D uLum;   // 1/4 res, blurred, GL orientation
uniform sampler2D uWide;  // 1/8 res, wide blur
uniform vec2 uResolution;
uniform float uStepTime;
uniform float uCell;      // halftone period, output px
uniform vec3 uBlack;
uniform vec3 uCoal;
uniform vec3 uGraphite;
uniform vec3 uSteel;
uniform vec3 uSilver;
in vec2 vUv;
out vec4 outColor;

// --- Tunables ---
const float WIDE_MIX = 0.35;          // share of the wide blur in the base image (bokeh softness)
const vec2  CRUSH = vec2(0.08, 0.6);  // luminance black -> coal
const vec2  BRIGHT = vec2(0.55, 0.98); // luminance -> graphite / steel (lit walls top out near graphite)
const float BRIGHT_MAX = 0.8;          // share of the bright tone reached at full brightness
const float HT_STRENGTH = 0.25;       // halftone mix in the brightest midtones
const float BLOOM_THRESHOLD = 0.92;   // wide-blur luminance where lights start to glow (real lamps only)
const float BLOOM_KNEE = 0.06;        // half-width of the soft threshold
const float BLOOM_GAIN = 0.6;
const float HAZE_MAX = 0.06;          // max added light
const float HAZE_FOG = 0.25;          // fog share away from the lights
const vec2  FOG_DRIFT = vec2(0.012, 0.004); // height units per second

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float lightAt(vec2 uv) {
  return smoothstep(BLOOM_THRESHOLD - BLOOM_KNEE, BLOOM_THRESHOLD + BLOOM_KNEE, texture(uWide, uv).r);
}

void main() {
  vec2 uv = vUv;
  float aspect = uResolution.x / uResolution.y;
  vec2 P = vec2(uv.x * aspect, uv.y); // height units

  float l = texture(uLum, uv).r;
  float w = texture(uWide, uv).r;
  float lb = mix(l, w, WIDE_MIX);

  // a. Crush: most of the room black..coal, bright regions up to graphite / steel.
  float bright = smoothstep(BRIGHT.x, BRIGHT.y, lb);
  vec3 col = mix(uBlack, uCoal, smoothstep(CRUSH.x, CRUSH.y, lb));
  col = mix(col, mix(uGraphite, uSteel, bright * bright), bright * BRIGHT_MAX);

  // b. Light halftone in the brightest midtones only (not in light cores).
  float htAmt = HT_STRENGTH * smoothstep(0.1, 0.5, bright) * (1.0 - smoothstep(0.85, 1.0, lb));
  vec3 printed = htPrint(uBlack, uSilver, col.g, gl_FragCoord.xy, uCell);
  col = mix(col, printed, htAmt);

  // c. Bloom: thresholded wide blur, lerped toward silver (never past it).
  float glow = BLOOM_GAIN * lightAt(uv);
  col = mix(col, max(col, uSilver), glow);

  // d. Haze: light falling below bright areas plus slow low-contrast fog.
  float vert = 0.4 * lightAt(uv + vec2(0.0, 0.04))
             + 0.3 * lightAt(uv + vec2(0.0, 0.10))
             + 0.2 * lightAt(uv + vec2(0.0, 0.18))
             + 0.1 * lightAt(uv + vec2(0.0, 0.28));
  vec2 drift = FOG_DRIFT * uStepTime;
  float fog = 0.6 * vnoise(P * 2.5 + drift * 2.5) + 0.4 * vnoise(P * 6.0 - drift * 9.0 + 17.0);
  fog = smoothstep(0.3, 0.8, fog);
  float haze = HAZE_MAX * clamp(vert * (0.7 + 0.3 * fog) + HAZE_FOG * fog, 0.0, 1.0);
  col += vec3(haze);

  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
