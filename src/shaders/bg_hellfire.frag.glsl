#version 300 es
precision highp float;

// Hellfire comic panel: a flat-banded near-black-to-crimson sky with bold
// 45-degree halftone in the reds, a dark backlit halo disc behind the head
// (black-red, thin hot rim) so the ivory skull pops, tall stylized flames
// rising from the bottom of the portal box and highest up its sides (flat
// cel bands dark red / orange / yellow / a hot pale core near the bottom,
// pointed tongues from a domain-warped triangle wave, crisp ink outline,
// redrawn on twos), and ember sparks drifting upward. No camera image.
// Analytic AA (fwidth / pixel size). Opaque. Units: fh = frame heights,
// y up. halftone.glsl is inserted after the header.

uniform vec2 uRes;          // output size, px
uniform vec2 uCenter;       // head centre (eased), uv
uniform float uCell;        // bold halftone period, output px
uniform vec4 uBox;          // portal box, uv: x0, y0, x1, y1
uniform float uTwos;        // 12 fps frame index
uniform float uMoonR;       // halo radius, fh (nightScene.moonRadiusFh)
uniform vec4 uEmbers[10];   // hellfireScene.emberUniforms: x01, y01, half size (box h), glow
in vec2 vUv;
out vec4 outColor;

const vec3 INK      = vec3(0.039, 0.039, 0.063);   // #0A0A10
const vec3 SKY_TOP  = vec3(0.227, 0.020, 0.031);   // #3A0508
const vec3 SKY_MID  = vec3(0.365, 0.035, 0.050);   // #5D090D
const vec3 SKY_LOW  = vec3(0.557, 0.055, 0.071);   // #8E0E12
const vec3 SKY_DOT  = vec3(0.085, 0.008, 0.014);   // darker dots of the sky hue
const vec3 HALO     = vec3(0.060, 0.010, 0.014);   // black-red disc
const vec3 HALO_RIM = vec3(0.180, 0.016, 0.024);   // dark red ring
const vec3 RIM_HOT  = vec3(0.965, 0.639, 0.075);   // #F6A313 backlight rim
const vec3 F_RED    = vec3(0.702, 0.078, 0.102);   // #B3141A
const vec3 F_RED_DT = vec3(0.420, 0.035, 0.050);   // dots in the red band
const vec3 F_ORANGE = vec3(0.965, 0.639, 0.075);   // #F6A313
const vec3 F_YELLOW = vec3(1.000, 0.824, 0.118);   // #FFD21E
const vec3 F_CORE   = vec3(1.000, 0.965, 0.780);   // hot pale core

float hash11(float n) { return fract(sin(n * 127.1 + 3.7) * 43758.5453); }
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), u = fract(p);
  u = u * u * (3.0 - 2.0 * u);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x),
             mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}

float fill(float d, float pxs) { return clamp(0.5 - d / pxs, 0.0, 1.0); }

// Flame height (box heights) of one row of tongues at box position p.
// k = tongues per box height; the domain warp bends the tongues as they
// rise and is re-drawn each twos frame (hand-drawn flicker).
float tongues(vec2 p, float k, float seed, float t) {
  float w = vnoise(vec2(p.x * 2.3 + seed, p.y * 2.6 - t * 0.55)) - 0.5;
  float xw = p.x * k + 1.3 * w + 0.22 * sin(p.y * 7.0 - t * 1.1 + seed);
  float id = floor(xw);
  float tri = 1.0 - abs(fract(xw) - 0.5) * 2.0;
  // Per-tongue height, re-rolled every two twos frames.
  float hh = 0.55 + 0.45 * hash11(id * 1.37 + seed + floor(t * 0.5) * 7.1);
  return pow(tri, 1.4) * hh;
}

void main() {
  vec2 px = gl_FragCoord.xy;
  float pxs = 1.0 / uRes.y;
  float aspect = uRes.x / uRes.y;
  vec2 f = px * pxs;
  vec2 q = f - uCenter * vec2(aspect, 1.0);
  float boxH = max(uBox.w - uBox.y, 0.05);
  float x0 = uBox.x * aspect, x1 = uBox.z * aspect;
  float t = uTwos;

  // Sky: three flat bands, crimson low -> near-black top; dark dots grow upward.
  float g = clamp((f.y - uBox.y) / boxH, 0.0, 1.0);
  float gw = max(fwidth(g), 1e-5);
  vec3 col = mix(SKY_LOW, SKY_MID, smoothstep(0.50 - gw, 0.50 + gw, g));
  col = mix(col, SKY_TOP, smoothstep(0.80 - gw, 0.80 + gw, g));
  float tone = 1.0 - 0.7 * smoothstep(0.35, 1.1, g);
  col = mix(SKY_DOT, col, htCoverage(tone, px, uCell));

  // Backlit halo: dotted dark ring, black-red disc, thin hot rim (skull pops).
  {
    float R = uMoonR * 0.82;
    float rh = length(q - vec2(0.0, 0.18 * uMoonR));
    float ringT = 1.0 - smoothstep(R * 1.18, R * 1.45, rh);
    col = mix(col, HALO_RIM, 1.0 - htCoverage(1.0 - ringT, px, uCell));
    col = mix(col, HALO_RIM, fill(rh - R * 1.18, pxs));
    col = mix(col, RIM_HOT, fill(rh - R - 2.0 * pxs, pxs));
    col = mix(col, HALO, fill(rh - R, pxs));
  }

  // Flames: heightfield from the box bottom, tall up the sides.
  {
    vec2 p = vec2(f.x - x0, f.y - uBox.y) / boxH;
    float W = (x1 - x0) / boxH;
    float ds = min(p.x, W - p.x);
    float side = 1.0 - clamp(ds / (0.5 * W), 0.0, 1.0);
    float base = 0.36 + 0.52 * side * side * (0.6 + 0.4 * side);
    float hgt = base * (0.55 + 0.75 * max(tongues(p, 6.0, 0.0, t), 0.8 * tongues(p, 9.5, 4.2, t + 3.0)));
    float v = 1.0 - p.y / max(hgt, 1e-3);
    // Inner bands wobble independently, so they don't nest as copies.
    float n = vnoise(vec2(p.x * 7.0, p.y * 5.0 - t * 0.8)) - 0.5;
    // Bands pushed toward the tips (v * (2 - v)), so orange / yellow show
    // above the shoulders and the pale core stays near the bottom.
    float vc = clamp(v, 0.0, 1.0);
    float vi = vc * (2.0 - vc) + 0.16 * n;
    float vw = max(fwidth(v), 1e-5);
    float viw = max(fwidth(vi), 1e-5);
    // Dark red band with halftone dots toward the tips (uniform control
    // flow: htCoverage uses fwidth).
    vec3 fc = mix(F_RED_DT, F_RED, htCoverage(0.35 + 2.2 * v, px, uCell * 0.8));
    fc = mix(fc, F_ORANGE, smoothstep(0.30 - viw, 0.30 + viw, vi));
    fc = mix(fc, F_YELLOW, smoothstep(0.62 - viw, 0.62 + viw, vi));
    fc = mix(fc, F_CORE, smoothstep(0.97 - viw, 0.97 + viw, vi));
    col = mix(col, fc, clamp(0.5 + v / vw, 0.0, 1.0));
    // Crisp ink outline on the outer edge, ~1.6 px.
    col = mix(col, INK, clamp(1.6 - abs(v) / vw, 0.0, 1.0));
  }

  // Embers: small four-point sparks, yellow core, orange body, ink rim.
  {
    for (int i = 0; i < 10; i++) {
      vec4 e = uEmbers[i];
      vec2 c = vec2(mix(x0, x1, e.x), uBox.y + e.y * boxH);
      float s = e.z * boxH;
      vec2 d = abs(f - c);
      float dia = (d.x + d.y) * 0.75 + max(d.x, d.y) * 0.25 - s;
      if (dia > 4.0 * pxs) continue;
      col = mix(col, INK, fill(dia - 1.2 * pxs, pxs));
      col = mix(col, mix(F_ORANGE, F_RED, 1.0 - e.w), fill(dia, pxs));
      col = mix(col, F_YELLOW, fill(dia + s * 0.5, pxs) * e.w);
    }
  }

  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
