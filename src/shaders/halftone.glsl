// Shared halftone screen (no #version: inserted after the header by
// src/gl/glslInclude.ts). Euclidean AM dot on a 45-degree grid, evaluated
// per output pixel and antialiased with fwidth, so it never blurs.
//
//   s(u, v) = 0.5 + 0.25 * (cos(2 pi u) + cos(2 pi v)),  (u, v) = R45 * px / cell
//
// A pixel is paper where tone > s, ink otherwise: high tones leave small ink
// dots at the s peaks, 50% is a checkerboard, low tones leave small paper dots.

const float HT_TAU = 6.28318531;

// Spot function in [0, 1]; cell = screen period in output px.
float htSpot(vec2 px, float cell) {
  vec2 r = vec2(px.x + px.y, px.y - px.x) * (0.70710678 / cell);
  return 0.5 + 0.25 * (cos(HT_TAU * r.x) + cos(HT_TAU * r.y));
}

// Paper coverage (1 = paper, 0 = ink) for tone in [0, 1].
float htCoverage(float tone, vec2 px, float cell) {
  float s = htSpot(px, cell);
  float aa = max(fwidth(s), 1e-3) * 0.7;
  // Slight overshoot so tone 0 / 1 print solid ink / solid paper.
  float t = tone * 1.04 - 0.02;
  return smoothstep(s - aa, s + aa, t);
}

// Two-ink print whose average grey matches `target` (grey levels via .g).
vec3 htPrint(vec3 ink, vec3 paper, float target, vec2 px, float cell) {
  float span = paper.g - ink.g;
  float tone = abs(span) > 1e-4 ? clamp((target - ink.g) / span, 0.0, 1.0) : 1.0;
  return mix(ink, paper, htCoverage(tone, px, cell));
}
