#version 300 es
precision highp float;

// Monster_Mode background: the real room as a high-key, misty, posterized
// grey backdrop. Reads the 1/4-res blurred luminance once, then layers haze,
// ground weight, vignette, light rays, sun bloom, a sparkle, dust and grain.
// All animation uses uStepTime (stepped clock). uv: x right, y up.

uniform sampler2D uLum;      // blurred mirrored luminance, GL orientation
uniform vec2 uResolution;
uniform float uStepTime;
uniform float uSeed;         // grain seed, changes every step
uniform vec3 uCharcoal;
uniform vec3 uSlate;
uniform vec3 uAsh;
uniform vec3 uMist;
uniform vec3 uBone;
uniform vec3 uLight;
in vec2 vUv;
out vec4 outColor;

// --- Tunables ---
const vec2  SUN_UV = vec2(0.82, 0.92);
const float SUN_RADIUS = 0.55;        // bloom radius, fraction of height
const float HAZE_BOTTOM = 0.15;
const float HAZE_TOP = 0.55;
const float HAZE_SUN = 0.30;          // extra haze near the sun
const float GROUND_HEIGHT = 0.25;
const float GROUND_MAX = 0.30;
const float VIGNETTE_MAX = 0.25;
const int   RAY_COUNT = 7;
const float RAY_FAN = 1.1;            // total fan angle, radians
const vec2  SPARKLE_UV = vec2(0.90, 0.42);
const float SPARKLE_ARM = 0.09;       // spike length, fraction of height
const float DUST_CELL = 0.18;         // grid cell, fraction of height (~40 motes at 16:9)
const float DUST_FILL = 0.72;         // probability a cell holds a mote
const vec2  DUST_VEL = vec2(0.008, 0.014); // height units per second (right, up)
const float GRAIN = 0.03;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

// One sparkle arm along x: tapered thin line, length L, half-thickness th.
float spike(vec2 q, float L, float th) {
  float t = clamp(1.0 - abs(q.x) / L, 0.0, 1.0);
  float w = th * t + 1e-4;
  return t * t * exp(-(q.y * q.y) / (w * w));
}

void main() {
  vec2 uv = vUv;
  float aspect = uResolution.x / uResolution.y;
  vec2 P = vec2(uv.x * aspect, uv.y);           // height units
  vec2 S = vec2(SUN_UV.x * aspect, SUN_UV.y);
  vec2 d = P - S;
  float dSun = length(d);

  // --- a. Flat painted shapes: contrast stretch + soft 4-tone posterize. ---
  float l = texture(uLum, uv).r;
  float s = clamp((l - 0.06) / 0.80, 0.0, 1.0);
  s = mix(s, s * s * (3.0 - 2.0 * s), 0.5);
  vec3 col = uSlate;
  col = mix(col, uAsh, smoothstep(0.26, 0.30, s));
  col = mix(col, mix(uAsh, uMist, 0.5), smoothstep(0.48, 0.52, s));
  col = mix(col, uMist, smoothstep(0.70, 0.74, s));

  // --- b. Atmospheric haze: more with height and near the sun. ---
  float sunNear = exp(-(dSun * dSun) / (0.45 * 0.45));
  float haze = mix(HAZE_BOTTOM, HAZE_TOP, uv.y) + HAZE_SUN * sunNear;
  vec3 hazeCol = mix(uBone, uLight, 0.5 * sunNear);
  col = mix(col, hazeCol, clamp(haze, 0.0, 0.85));

  // --- c. Ground weight on the bottom edge. ---
  float ground = GROUND_MAX * (1.0 - smoothstep(0.0, GROUND_HEIGHT, uv.y));
  col = mix(col, mix(uCharcoal, uSlate, 0.5), ground);

  // --- h. Vignette: corners away from the sun, strongest bottom-left. ---
  float rc = length((uv - 0.5) * 2.0 * vec2(aspect, 1.0)) / length(vec2(aspect, 1.0));
  float away = clamp(dSun / length(S), 0.0, 1.0);
  float vig = VIGNETTE_MAX * smoothstep(0.4, 1.0, rc) * smoothstep(0.35, 1.0, away);
  col = mix(col, uSlate, vig);

  // --- e. Light rays fanning from the sun toward the lower-left. ---
  vec2 dirC = normalize(vec2(-1.0, -0.62));
  float rel = atan(dirC.x * d.y - dirC.y * d.x, dot(d, dirC));
  float rayFade = exp(-dSun / 0.9) * smoothstep(0.03, 0.2, dSun);
  float rays = 0.0;
  for (int i = 0; i < RAY_COUNT; i++) {
    float fi = float(i);
    float h1 = hash11(fi * 7.13 + 1.0);
    float h2 = hash11(fi * 3.71 + 5.0);
    float h3 = hash11(fi * 9.17 + 9.0);
    float h4 = hash11(fi * 5.29 + 13.0);
    float h5 = hash11(fi * 2.53 + 17.0);
    float period = 9.0 + 6.0 * h3;                // seconds, > 8
    float drift = 0.025 * sin(6.2831853 * (uStepTime / period + h2));
    float c = -0.5 * RAY_FAN + RAY_FAN * (fi + 0.5) / float(RAY_COUNT) + (h1 - 0.5) * 0.08 + drift;
    float w = 0.018 + 0.035 * h4;                 // half-width, radians
    float band = 1.0 - smoothstep(0.35 * w, w, abs(rel - c));
    rays += band * (0.10 + 0.12 * h5);
  }
  col = mix(col, uLight, clamp(rays * rayFade * 2.2, 0.0, 0.4));

  // --- d. Sun bloom, screen-blended. ---
  float r = dSun / SUN_RADIUS;
  float glow = 0.6 * exp(-2.2 * r * r) + 0.55 * exp(-30.0 * r * r);
  col = 1.0 - (1.0 - col) * (1.0 - uLight * clamp(glow, 0.0, 1.0));

  // --- f. Sparkle: 4-point star glint, twinkling. ---
  float tw = 0.95 + 0.15 * sin(uStepTime * 2.6);  // 0.8 .. 1.1
  vec2 q = vec2((uv.x - SPARKLE_UV.x) * aspect, uv.y - SPARKLE_UV.y);
  float L = SPARKLE_ARM * tw;
  float th = 1.2 / uResolution.y;
  vec2 qd = vec2(q.x + q.y, q.y - q.x) * 0.70710678;
  float star = spike(q, L, th) + spike(q.yx, L, th)
             + 0.6 * (spike(qd, 0.45 * L, 0.8 * th) + spike(qd.yx, 0.45 * L, 0.8 * th));
  float core = exp(-dot(q, q) / pow(0.006 * tw, 2.0));
  float halo = 0.25 * exp(-length(q) / 0.02);
  col = mix(col, uLight, clamp(star + core + halo, 0.0, 1.0));

  // --- g. Dust motes in a scrolling hashed grid (3x3 neighbourhood). ---
  vec2 g = (P - DUST_VEL * uStepTime) / DUST_CELL;
  vec2 cell = floor(g);
  float dust = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 c = cell + vec2(float(i), float(j));
      if (hash12(c + 17.0) > DUST_FILL) continue;
      vec2 h = hash22(c);
      float h3 = hash12(c + 41.0);
      vec2 local = 0.15 + 0.7 * h;
      local.x += 0.08 * sin(uStepTime * 0.7 + 6.2831853 * h.y);
      local.y += 0.04 * sin(uStepTime * 0.5 + 6.2831853 * h.x);
      float dpx = length((g - c - local) * DUST_CELL) * uResolution.y;
      float rad = 1.0 + 2.0 * h3;                 // 1..3 px
      float a = 0.25 + 0.35 * fract(h3 * 7.0);    // 0.25..0.6
      dust = max(dust, a * (1.0 - smoothstep(0.25 * rad, rad + 0.75, dpx)));
    }
  }
  col = mix(col, uLight, dust);

  // --- i. Film grain, re-seeded per step. ---
  float n = hash12(floor(gl_FragCoord.xy) + vec2(uSeed * 37.1, uSeed * 91.7));
  col += (n - 0.5) * 2.0 * GRAIN;

  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
