// Shared noise for the photographic night backgrounds (no #version: inserted
// after the header by src/gl/glslInclude.ts). Value noise and fbm in
// arbitrary units, a pixel hash for film grain. Prefixed sn* so it never
// clashes with a shader's own helpers.

float snHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float snHash1(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453); }

// Smooth value noise in [0, 1].
float snNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = snHash(i);
  float b = snHash(i + vec2(1.0, 0.0));
  float c = snHash(i + vec2(0.0, 1.0));
  float d = snHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// 5-octave fbm in [0, 1], octaves rotated so no grid shows.
float snFbm(vec2 p) {
  const mat2 R = mat2(1.6, 1.2, -1.2, 1.6);
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) {
    s += a * snNoise(p);
    p = R * p + 7.13;
    a *= 0.5;
  }
  return s / 0.96875;
}

// 3-octave fbm, cheaper (fog layers).
float snFbm3(vec2 p) {
  const mat2 R = mat2(1.6, 1.2, -1.2, 1.6);
  float s = 0.5 * snNoise(p);
  p = R * p + 3.7;
  s += 0.25 * snNoise(p);
  p = R * p + 3.7;
  s += 0.125 * snNoise(p);
  return s / 0.875;
}

// Fine film grain in [-0.5, 0.5]: 1 px plus a softer 2 px layer, re-seeded by `seed`.
float snGrain(vec2 px, float seed) {
  vec2 o = vec2(snHash1(seed) * 997.0, snHash1(seed + 0.5) * 991.0);
  vec2 q = floor(px) + floor(o);
  return 0.65 * (snHash(q) - 0.5) + 0.35 * (snHash(floor(q * 0.5) + 17.0) - 0.5);
}
