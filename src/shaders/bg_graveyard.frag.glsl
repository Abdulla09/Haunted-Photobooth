#version 300 es
precision highp float;

// Graveyard fog comic panel: a flat-banded dark teal-green night sky with
// subtle 45-degree halftone toward the edges, a cold pale moonlight glow
// behind the head (flat posterized rings joined by halftone dots), a crooked
// iron fence, two rows of tombstone silhouettes along the bottom of the
// portal box (rounded tops, crosses, shouldered slabs, some tilted; ink
// outlines, two-tone cel shading lit from the glow, dotted shadows) and
// drifting pale green fog bands with halftone-dotted edges, moving on twos.
// No camera image. Analytic AA throughout. Opaque. Units: fh = frame
// heights, y up. halftone.glsl is inserted after the header.

uniform vec2 uRes;          // output size, px
uniform vec2 uCenter;       // burst centre (head), uv
uniform float uCell;        // bold halftone period, output px
uniform vec4 uBox;          // portal box, uv: x0, y0, x1, y1
uniform float uTwos;        // 12 fps frame index
uniform float uMoonR;       // glow core scale, fh (nightScene.moonRadiusFh)
uniform vec4 uStonesA[9];   // nightScene.tombstoneLayout a: x01, halfW, h, tilt
uniform vec4 uStonesB[9];   // b: kind, lift, shade, 0
in vec2 vUv;
out vec4 outColor;

const vec3 INK       = vec3(0.039, 0.039, 0.063);  // #0A0A10
const vec3 SKY_TOP   = vec3(0.055, 0.165, 0.165);  // #0E2A2A
const vec3 SKY_MID   = vec3(0.080, 0.225, 0.205);
const vec3 SKY_LOW   = vec3(0.106, 0.290, 0.243);  // #1B4A3E
const vec3 SKY_DOT   = vec3(0.025, 0.090, 0.090);
const vec3 GLOW_1    = vec3(0.150, 0.360, 0.315);  // outer ring
const vec3 GLOW_2    = vec3(0.400, 0.660, 0.580);  // middle ring
const vec3 GLOW_3    = vec3(0.760, 0.910, 0.850);  // pale core
const vec3 GROUND    = vec3(0.035, 0.095, 0.085);
const vec3 STONE_LIT = vec3(0.440, 0.545, 0.505);
const vec3 STONE_SH  = vec3(0.230, 0.320, 0.300);
const vec3 STONE_DOT = vec3(0.110, 0.170, 0.160);
const vec3 FOG       = vec3(0.561, 0.839, 0.710);  // #8FD6B5

// Ground line above the box bottom, box heights: about shoulder height, so
// the stones stand behind the figure and show beside and above the shoulders.
const float GROUND_K = 0.40;

float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }

float fill(float d, float pxs) { return clamp(0.5 - d / pxs, 0.0, 1.0); }

float sdBox(vec2 p, vec2 c, vec2 hs) {
  vec2 d = abs(p - c) - hs;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}

// Tombstone in box heights, base at the origin, x right, y up.
float stone(vec2 p, float halfW, float h, float kind) {
  float lo = -0.08; // reaches below the ground
  float body = h - halfW;
  float d0 = min(sdBox(p, vec2(0.0, 0.5 * (body + lo)), vec2(halfW, 0.5 * (body - lo))),
                 length(p - vec2(0.0, body)) - halfW);
  float bar = halfW * 0.34;
  float d1 = min(sdBox(p, vec2(0.0, 0.5 * (h + lo)), vec2(bar, 0.5 * (h - lo))),
                 sdBox(p, vec2(0.0, h * 0.70), vec2(halfW * 0.95, bar)));
  float d2 = min(sdBox(p, vec2(0.0, 0.5 * (h * 0.8 + lo)), vec2(halfW, 0.5 * (h * 0.8 - lo))),
                 sdBox(p, vec2(0.0, h * 0.86), vec2(halfW * 0.7, h * 0.08)) - 0.004);
  d2 = min(d2, length(p - vec2(0.0, h * 0.93)) - halfW * 0.38);
  return kind < 0.5 ? d0 : (kind < 1.5 ? d1 : d2);
}

// A drifting fog band: flat pale green, halftone-dotted top and bottom edges.
vec3 fog(vec3 col, vec2 f, vec2 px, float boxH, float yc, float thick, float alpha, float speed, float seed) {
  float t = uTwos / 12.0;
  float x = f.x / boxH;
  float top = yc + boxH * (0.020 * sin(x * 5.0 + t * speed + seed) + 0.010 * sin(x * 13.0 - t * speed * 1.7 + seed * 2.3));
  float bot = top - thick;
  float e = 0.035 * boxH;
  float tone = clamp((top - f.y) / e, 0.0, 1.0) * clamp((f.y - bot) / e, 0.0, 1.0);
  float cov = 1.0 - htCoverage(1.0 - tone, px, uCell * 0.75);
  return mix(col, FOG, alpha * cov);
}

vec3 drawStone(vec3 col, vec2 f, vec2 px, float pxs, float boxH, vec2 base, vec4 a, vec4 b, float lightSide) {
  vec2 p = (f - base) / boxH;
  float c = cos(a.w), s = sin(a.w);
  p = vec2(c * p.x + s * p.y, -s * p.x + c * p.y);
  float d = stone(p, a.y, a.z, b.x) * boxH;
  float ink = 2.4 * pxs * mix(0.7, 1.0, b.z);
  // Cel: a lit band on the side facing the glow, the rest in dotted shadow.
  float lit = fill((0.3 * a.y - p.x * lightSide) * boxH, pxs);
  vec3 sh = mix(STONE_DOT, STONE_SH, htCoverage(0.62, px, uCell * 0.8));
  vec3 face = mix(sh, STONE_LIT, lit);
  face = mix(SKY_LOW * 0.8, face, b.z);
  col = mix(col, INK, fill(d, pxs));
  return mix(col, face, fill(d + ink, pxs));
}

void main() {
  vec2 px = gl_FragCoord.xy;
  float pxs = 1.0 / uRes.y;
  float aspect = uRes.x / uRes.y;
  vec2 f = px * pxs;
  vec2 q = f - uCenter * vec2(aspect, 1.0);
  float boxH = max(uBox.w - uBox.y, 0.05);
  float x0 = uBox.x * aspect, x1 = uBox.z * aspect;

  // Sky: three flat bands, subtle halftone toward the edges.
  float g = 1.0 - clamp((f.y - uBox.y) / boxH, 0.0, 1.0);
  float gw = max(fwidth(g), 1e-5);
  vec3 col = mix(SKY_TOP, SKY_MID, smoothstep(0.40 - gw, 0.40 + gw, g));
  col = mix(col, SKY_LOW, smoothstep(0.72 - gw, 0.72 + gw, g));
  float r = length(q);
  col = mix(SKY_DOT, col, htCoverage(1.0 - 0.3 * smoothstep(0.4, 1.0, r), px, uCell));

  // Moonlight glow: posterized rings; dots carry each ring into the next.
  {
    float v = 1.0 - clamp(length(q - vec2(0.0, 0.25 * uMoonR)) / (1.8 * uMoonR), 0.0, 1.0);
    float l = v * 3.0;
    float li = floor(l);
    float fr = smoothstep(0.5, 1.0, fract(l));
    vec3 c0 = li < 0.5 ? col : (li < 1.5 ? GLOW_1 : GLOW_2);
    vec3 c1 = li < 0.5 ? GLOW_1 : (li < 1.5 ? GLOW_2 : GLOW_3);
    vec3 gc = li > 2.5 ? GLOW_3 : mix(c1, c0, htCoverage(1.0 - fr, px, uCell * 0.8));
    col = gc;
  }

  float groundY = uBox.y + boxH * GROUND_K;

  // High thin fog behind everything.
  col = fog(col, f, px, boxH, groundY + 0.30 * boxH, 0.05 * boxH, 0.22, 0.25, 1.3);

  // Crooked iron fence (ink): posts with spear tips and two rails.
  {
    float y = (f.y - groundY) / boxH;
    float P = 0.05;
    float xs = (f.x - x0) / boxH;
    float id = floor(xs / P);
    float lean = (hash(id) - 0.5) * 0.25;
    float xl = xs - (id + 0.5) * P - y * lean;
    float topY = 0.20 + 0.02 * hash(id + 7.0);
    float post = max(abs(xl) - 0.0045, max(y - topY, -y));
    float tip = max(abs(xl) * 2.2 + (y - topY - 0.03), topY - 0.004 - y);
    float rails = min(abs(y - 0.06), abs(y - 0.165 - 0.004 * sin(xs * 9.0))) - 0.005;
    float d = min(min(post, tip), rails) * boxH;
    col = mix(col, INK, fill(d, pxs));
  }

  // Ground with an ink edge.
  {
    float gy = groundY + boxH * (0.012 * sin((f.x - x0) / boxH * 7.0) + 0.006 * sin((f.x - x0) / boxH * 19.0));
    col = mix(col, INK, fill(f.y - gy, pxs));
    col = mix(col, GROUND, fill(f.y - gy + 1.4 * pxs, pxs));
  }

  float lightAt = uCenter.x * aspect;
  // Back row, then a fog band, then the front row, then low fog over their bases.
  for (int i = 0; i < 4; i++) {
    vec4 a = uStonesA[i], b = uStonesB[i];
    vec2 base = vec2(mix(x0, x1, a.x), groundY + b.y * boxH);
    col = drawStone(col, f, px, pxs, boxH, base, a, b, sign(lightAt - base.x));
  }
  col = fog(col, f, px, boxH, groundY + 0.14 * boxH, 0.09 * boxH, 0.32, 0.35, 4.1);
  for (int i = 4; i < 9; i++) {
    vec4 a = uStonesA[i], b = uStonesB[i];
    vec2 base = vec2(mix(x0, x1, a.x), groundY + b.y * boxH);
    col = drawStone(col, f, px, pxs, boxH, base, a, b, sign(lightAt - base.x));
  }
  col = fog(col, f, px, boxH, groundY + 0.045 * boxH, 0.10 * boxH, 0.40, 0.45, 2.7);
  col = fog(col, f, px, boxH, groundY - 0.04 * boxH, 0.08 * boxH, 0.34, 0.6, 5.9);

  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
