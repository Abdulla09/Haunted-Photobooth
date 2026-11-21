// Bare twisted dead tree shared by the photographic night backgrounds (no
// #version: inserted after scene_noise.glsl by src/gl/glslInclude.ts).
// treeSdf(p, seed, lean, r0): signed distance in tree heights, p with the
// trunk base at the origin and the top near y = 1; r0 = trunk radius.

float seg(vec2 p, vec2 a, vec2 b, float ra, float rb) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - mix(ra, rb, h);
}

vec2 rot(vec2 v, float a) {
  float c = cos(a), s = sin(a);
  return vec2(c * v.x - s * v.y, s * v.x + c * v.y);
}

float treeSdf(vec2 p, float s, float lean, float r0) {
  // Gnarl: bend the whole tree with two octaves of noise, more toward the top.
  float k = clamp(p.y + 0.1, 0.0, 1.3);
  p.x += (snNoise(p * 4.0 + s * 17.0) - 0.5) * 0.12 * k + (snNoise(p * 13.0 + s * 5.0) - 0.5) * 0.035 * k;
  p.y += (snNoise(p * 9.0 - s * 3.0) - 0.5) * 0.02 * k;
  float j = snHash1(s);
  vec2 a = vec2(0.0, -0.2);
  vec2 m1 = vec2(lean * 0.03 + (j - 0.5) * 0.06, 0.32);
  vec2 m2 = vec2(lean * 0.1 - (j - 0.5) * 0.05, 0.66);
  vec2 top = vec2(lean * 0.2 + (snHash1(s + 4.0) - 0.5) * 0.08, 1.0);
  float d = seg(p, a, m1, r0 * 1.25, r0 * 0.85);
  d = min(d, seg(p, m1, m2, r0 * 0.85, r0 * 0.5));
  d = min(d, seg(p, m2, top, r0 * 0.5, r0 * 0.06));
  // Root flare.
  d = min(d, seg(p, vec2(0.0, 0.08), vec2(-0.08, -0.03), r0 * 0.8, r0 * 0.25));
  d = min(d, seg(p, vec2(0.0, 0.08), vec2(0.09, -0.03), r0 * 0.8, r0 * 0.25));
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float h1 = snHash1(s * 7.3 + fi);
    float h2 = snHash1(s * 3.1 + fi * 1.7);
    float h3 = snHash1(s * 1.9 + fi * 3.3);
    if (h3 < 0.18) continue;                       // some trees lose branches
    float hy = 0.3 + 0.11 * fi + 0.07 * (h1 - 0.5);
    vec2 st = hy < 0.32 ? mix(a, m1, (hy + 0.2) / 0.52)
            : (hy < 0.66 ? mix(m1, m2, (hy - 0.32) / 0.34) : mix(m2, top, (hy - 0.66) / 0.34));
    float side = mod(fi + floor(s * 3.0), 2.0) < 1.0 ? -1.0 : 1.0;
    if (h2 > 0.85) side = -side;
    float ang = mix(0.45, 1.25, h2) * side;        // from vertical
    float len = ((1.1 - hy) * 0.55 + 0.06) * mix(0.6, 1.2, h3);
    float curl = (h1 - 0.5) * 0.9 - side * 0.25;   // curving, mostly upward
    vec2 dir = vec2(sin(ang), cos(ang));
    vec2 p1 = st + dir * len * 0.42;
    vec2 d2 = rot(dir, curl);
    vec2 p2 = p1 + d2 * len * 0.33;
    vec2 d3 = rot(dir, 2.0 * curl + (h3 - 0.5) * 0.6);
    vec2 p3 = p2 + d3 * len * 0.28;
    float rb = r0 * 0.62 * (1.15 - hy);
    d = min(d, seg(p, st, p1, rb, rb * 0.62));
    d = min(d, seg(p, p1, p2, rb * 0.62, rb * 0.34));
    d = min(d, seg(p, p2, p3, rb * 0.34, rb * 0.05));
    // Twigs off the elbows, thin and crooked.
    d = min(d, seg(p, p1, p1 + rot(d2, side * 0.8 * (0.4 + h2)) * len * 0.32, rb * 0.3, rb * 0.03));
    d = min(d, seg(p, p2, p2 + rot(d3, -side * 0.9 * (0.3 + h1)) * len * 0.24, rb * 0.2, rb * 0.02));
  }
  return d;
}
