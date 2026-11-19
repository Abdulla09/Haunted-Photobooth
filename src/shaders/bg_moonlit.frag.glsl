#version 300 es
precision highp float;

// Moonlit night comic panel: a flat-banded navy-to-purple sky with bold
// 45-degree halftone darkening toward the edges, twinkling four-point stars,
// a huge pale full moon behind the head (flat posterized halo rings, halftone
// craters, a cel-shaded crescent, a crisp ink rim), ink bat silhouettes
// flapping on twos, and crooked bare tree silhouettes on a low hill framing
// the lower corners of the portal box. No camera image (the room is not
// shown). Analytic AA throughout (fwidth / pixel-size), so it stays crisp.
// Opaque. Units: fh = frame heights, y up. halftone.glsl is inserted after
// the header.

uniform vec2 uRes;          // output size, px
uniform vec2 uCenter;       // burst centre (head), uv
uniform float uCell;        // bold halftone period, output px
uniform vec4 uBox;          // portal box, uv: x0, y0, x1, y1
uniform float uTwos;        // 12 fps frame index
uniform float uMoonR;       // moon radius, fh (nightScene.moonRadiusFh)
uniform vec4 uBats[6];      // nightScene.batUniforms: dx, dy (fh from the centre), half span (fh), flap
in vec2 vUv;
out vec4 outColor;

const vec3 INK      = vec3(0.039, 0.039, 0.063);   // #0A0A10
const vec3 SKY_TOP  = vec3(0.043, 0.082, 0.188);   // #0B1530 navy
const vec3 SKY_MID  = vec3(0.165, 0.094, 0.275);   // #2A1846 purple
const vec3 SKY_LOW  = vec3(0.290, 0.165, 0.420);   // #4A2A6B horizon purple
const vec3 SKY_DOT  = vec3(0.020, 0.035, 0.110);   // darker dots of the sky hue
const vec3 HALO_OUT = vec3(0.235, 0.200, 0.455);   // #3C3374
const vec3 HALO_IN  = vec3(0.400, 0.360, 0.640);   // #665CA3
const vec3 MOON     = vec3(0.937, 0.914, 0.855);   // #EFE9DA paper
const vec3 MOON_SH  = vec3(0.800, 0.765, 0.690);   // cel shadow crescent
const vec3 CRATER   = vec3(0.600, 0.560, 0.500);   // crater dots
const vec3 STAR     = vec3(1.0, 0.975, 0.900);

const int   TREE_N  = 13;

// Tree segments in box heights from the lower corner (x inward, y up): a.xy, b.xy.
// A crooked trunk up the side of the box with branches reaching inward.
const vec4 TSEG[TREE_N] = vec4[TREE_N](
  vec4(-0.04, -0.05, 0.04, 0.22), vec4(0.04, 0.22, 0.02, 0.42), vec4(0.02, 0.42, 0.07, 0.60),
  vec4(0.07, 0.60, 0.05, 0.76), vec4(0.05, 0.76, 0.10, 0.88), vec4(0.03, 0.30, 0.15, 0.38),
  vec4(0.15, 0.38, 0.26, 0.35), vec4(0.15, 0.38, 0.20, 0.48), vec4(0.04, 0.52, 0.14, 0.62),
  vec4(0.14, 0.62, 0.25, 0.64), vec4(0.14, 0.62, 0.15, 0.72), vec4(0.07, 0.68, 0.18, 0.78),
  vec4(0.18, 0.78, 0.24, 0.77));
// Radii at a / b, box heights.
const vec2 TRAD[TREE_N] = vec2[TREE_N](
  vec2(0.050, 0.038), vec2(0.038, 0.028), vec2(0.028, 0.018),
  vec2(0.018, 0.008), vec2(0.008, 0.003), vec2(0.020, 0.012),
  vec2(0.012, 0.004), vec2(0.008, 0.003), vec2(0.016, 0.008),
  vec2(0.008, 0.003), vec2(0.006, 0.002), vec2(0.010, 0.004),
  vec2(0.004, 0.002));

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// 1 inside (d < 0), 1 px analytic edge; d in fh, pxs = one pixel in fh.
float fill(float d, float pxs) { return clamp(0.5 - d / pxs, 0.0, 1.0); }
// Same for distances whose scale is not exact.
float fillAA(float d) { return clamp(0.5 - d / max(fwidth(d), 1e-6), 0.0, 1.0); }

float taper(vec2 p, vec2 a, vec2 b, float ra, float rb) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - mix(ra, rb, h);
}

float tree(vec2 p) {
  float d = 1e3;
  for (int i = 0; i < TREE_N; i++) d = min(d, taper(p, TSEG[i].xy, TSEG[i].zw, TRAD[i].x, TRAD[i].y));
  return d;
}

// Bat silhouette, p in half-wingspan units (body at the origin), flap in [-1, 1].
float bat(vec2 p, float flap) {
  float ax = abs(p.x);
  float yt = 0.08 + flap * 0.42 * ax + 0.12 * sin(3.14159 * min(ax, 1.0));
  float thick = 0.36 * (1.0 - ax) + 0.04;
  float s = fract((ax - 0.1) / 0.3);
  float arch = 2.0 * sqrt(max(s * (1.0 - s), 0.0));
  float yb = yt - thick + arch * 0.55 * thick;
  float wing = max(max(p.y - yt, yb - p.y), max(ax - 1.0, 0.06 - ax));
  float body = (length(p / vec2(0.10, 0.19)) - 1.0) * 0.10;
  float head = length(p - vec2(0.0, 0.19)) - 0.075;
  float ear = max(abs(ax - 0.05) - (0.33 - p.y) * 0.28, 0.2 - p.y);
  return min(min(wing, body), min(head, ear));
}

void main() {
  float MOON_R = uMoonR;
  vec2 MOON_OFF = vec2(0.0, 0.3 * uMoonR);   // moon centre above the head
  vec2 px = gl_FragCoord.xy;
  float pxs = 1.0 / uRes.y;
  float aspect = uRes.x / uRes.y;
  vec2 f = px * pxs;                         // absolute, fh
  vec2 q = f - uCenter * vec2(aspect, 1.0);  // from the head, fh
  float boxH = max(uBox.w - uBox.y, 0.05);

  // Sky: three flat bands, top navy -> horizon purple.
  float g = 1.0 - clamp((f.y - uBox.y) / boxH, 0.0, 1.0);
  float gw = max(fwidth(g), 1e-5);
  vec3 col = mix(SKY_TOP, SKY_MID, smoothstep(0.42 - gw, 0.42 + gw, g));
  col = mix(col, SKY_LOW, smoothstep(0.76 - gw, 0.76 + gw, g));
  // Bold halftone darkening toward the edges (bright, clean behind the head).
  float r = length(q);
  float tone = 1.0 - 0.6 * smoothstep(0.32, 1.0, r);
  col = mix(SKY_DOT, col, htCoverage(tone, px, uCell));

  // Moon halo: two flat rings, the outer one edged with dots.
  vec2 qm = q - MOON_OFF;
  float rm = length(qm);
  float haloT = 1.0 - smoothstep(MOON_R * 1.42, MOON_R * 1.72, rm);
  col = mix(col, HALO_OUT, 1.0 - htCoverage(1.0 - haloT, px, uCell));
  col = mix(col, HALO_OUT, fill(rm - MOON_R * 1.42, pxs));
  col = mix(col, HALO_IN, fill(rm - MOON_R * 1.17, pxs));

  // Stars: one per 0.06 fh cell at most, four-point sparkles, twinkling on twos.
  {
    const float S = 0.06;
    vec2 id = floor(f / S);
    float h = hash12(id);
    vec2 c = (id + 0.25 + 0.5 * vec2(hash12(id + 17.1), hash12(id + 41.7))) * S;
    float k = floor((uTwos + h * 9.0) / 3.0);
    float tw = hash12(id + k * 0.731);
    float size = S * mix(0.08, 0.20, tw) * step(h, 0.22);
    vec2 sp = abs(f - c);
    float sparkle = min(sp.x / (0.18 * size) + sp.y / size, sp.y / (0.18 * size) + sp.x / size) - 1.0;
    float star = fillAA(sparkle * size * 0.18) * step(MOON_R * 1.75, rm) * step(1e-4, size);
    col = mix(col, STAR, star);
  }

  // Moon: paper face, cel crescent (light from the upper left) in dots,
  // halftone craters, crisp ink rim.
  {
    vec2 u = qm / MOON_R;
    vec3 face = MOON;
    float crescent = fill((MOON_R - length(qm + vec2(0.20, -0.16) * MOON_R)) , pxs);
    face = mix(face, mix(MOON_SH, MOON, htCoverage(0.55, px, uCell * 0.8)), crescent);
    float cr = 0.0;
    cr = max(cr, fill((length(u - vec2(-0.40, 0.34)) - 0.22) * MOON_R, pxs));
    cr = max(cr, fill((length(u - vec2(0.36, 0.46)) - 0.15) * MOON_R, pxs));
    cr = max(cr, fill((length(u - vec2(0.50, -0.22)) - 0.20) * MOON_R, pxs));
    cr = max(cr, fill((length(u - vec2(-0.30, -0.52)) - 0.17) * MOON_R, pxs));
    cr = max(cr, fill((length(u - vec2(-0.70, -0.08)) - 0.11) * MOON_R, pxs));
    cr = max(cr, fill((length(u - vec2(0.10, 0.74)) - 0.09) * MOON_R, pxs));
    face = mix(face, mix(CRATER, face, htCoverage(0.66, px, uCell * 1.6)), cr);
    col = mix(col, face, fill(rm - MOON_R, pxs));
    col = mix(col, INK, fill(abs(rm - MOON_R) - 1.4 * pxs, pxs));
  }

  // Bats (ink), flying in the upper part of the portal box.
  {
    float d = 1e3;
    for (int i = 0; i < 6; i++) {
      vec4 b = uBats[i];
      vec2 c = vec2(mix(uBox.x, uBox.z, b.x) * aspect, uBox.y + b.y * boxH);
      float s = b.z * boxH;
      d = min(d, bat((f - c) / s, b.w) * s);
    }
    col = mix(col, INK, fillAA(d));
  }

  // Low hill and bare trees at the lower corners of the portal box (ink).
  {
    vec2 bl = vec2(uBox.x * aspect, uBox.y);
    vec2 br = vec2(uBox.z * aspect, uBox.y);
    float hillY = bl.y + boxH * (0.07 + 0.025 * sin((f.x - bl.x) / boxH * 6.0) + 0.012 * sin((f.x - bl.x) / boxH * 17.0));
    float d = (f.y - hillY);
    vec2 tl = (f - bl) / boxH;
    vec2 tr = vec2(br.x - f.x, f.y - br.y) / (boxH * 0.82);
    d = min(d, tree(tl) * boxH);
    d = min(d, tree(tr) * boxH * 0.82);
    col = mix(col, INK, fill(d, pxs));
  }

  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
