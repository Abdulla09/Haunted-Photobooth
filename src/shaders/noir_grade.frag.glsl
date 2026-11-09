#version 300 es
precision highp float;

// Spider-Noir film grade, the last full-frame pass over the monster image.
// Order: gate weave (whole-image sub-pixel shift, bilinear), halation (soft
// glow from a 1/4-res thresholded blur), S-curve between the black and
// white points, vignette, film grain, vertical scratches, dust. Output is
// pure grey (no hue), opaque. Per-frame values (seed, weave, scratches)
// change once per twos frame. uv: x right, y up.

uniform sampler2D uSrc;          // graded scene input (targets.monster)
uniform sampler2D uHalo;         // 1/4-res blurred halation source (R)
uniform vec2 uTexel;             // 1 / output size
uniform vec2 uWeave;             // whole-image shift, px
uniform int uSeed;               // per twos frame, >= 0
uniform int uScratchCount;       // 0..3
uniform vec4 uScratch[3];        // x px, alpha, y0, y1 (uv)
uniform vec2 uScratchJit[3];     // wobble amplitude px, phase rad
uniform vec3 uBlack;
uniform vec3 uWhite;
uniform vec3 uPaper;
in vec2 vUv;
out vec4 outColor;

// --- Tunables ---
const float HALATION = 0.35;       // glow gain
const float S_CURVE = 0.4;         // share of smoothstep in the tone curve (toe / shoulder)
const float VIGNETTE = 0.35;       // max darkening at the corners
const vec2  VIGNETTE_RANGE = vec2(0.4, 1.0); // normalized radius (corner = 1)
const float GRAIN = 0.05;          // +-5% in the midtones
const float GRAIN_ENDS = 0.3;      // grain share at pure black / white
const float SCRATCH_FADE = 0.05;   // uv length of the soft scratch ends
const float DUST_CELL = 24.0;      // px
const float DUST_DENSITY = 0.0016; // flecks per cell (~2-3 per 1280x720 frame)
const float DUST_DARK_SHARE = 0.6;

uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}

float hashU(uvec2 p, uint salt) {
  return float(pcg(p.x + pcg(p.y + salt))) * (1.0 / 4294967296.0);
}

float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

void main() {
  vec2 px = gl_FragCoord.xy;
  uint seed = uint(uSeed);
  float lo = uBlack.g;
  float hi = uWhite.g;

  // a. Gate weave: shift the whole frame (scene and its glow) by a sub-pixel amount.
  vec2 uv = vUv - uWeave * uTexel;
  float y = luma(texture(uSrc, uv).rgb);

  // b. Halation: soft glow around bright areas.
  y += HALATION * texture(uHalo, uv).r;

  // c. S-curve between the black and white points.
  float x = clamp((y - lo) / (hi - lo), 0.0, 1.0);
  x = mix(x, x * x * (3.0 - 2.0 * x), S_CURVE);
  y = lo + (hi - lo) * x;

  // d. Vignette (uv-space radius, corners = 1).
  float r = length(vUv - 0.5) * 1.41421356;
  y *= 1.0 - VIGNETTE * smoothstep(VIGNETTE_RANGE.x, VIGNETTE_RANGE.y, r);

  // e. Grain: fine monochrome, triangular distribution, strongest in the midtones.
  uvec2 ip = uvec2(px);
  float g = hashU(ip, seed) + hashU(ip, seed ^ 0x68e31da4u) - 1.0;
  float yn = clamp((y - lo) / (hi - lo), 0.0, 1.0);
  float gw = GRAIN_ENDS + (1.0 - GRAIN_ENDS) * 4.0 * yn * (1.0 - yn);
  y += GRAIN * gw * g;

  // f. Vertical scratches: thin light lines with a slight wobble and soft ends.
  for (int i = 0; i < 3; i++) {
    if (i >= uScratchCount) break;
    vec4 s = uScratch[i];
    vec2 j = uScratchJit[i];
    float fade = smoothstep(s.z, s.z + SCRATCH_FADE, vUv.y) * (1.0 - smoothstep(s.w - SCRATCH_FADE, s.w, vUv.y));
    float sx = s.x + j.x * sin(px.y * 0.013 + j.y) + 0.35 * j.x * sin(px.y * 0.071 + 2.0 * j.y);
    float line = clamp(1.0 - abs(px.x - sx), 0.0, 1.0);
    float flick = 0.75 + 0.25 * sin(px.y * 0.05 + 3.0 * j.y);
    y += (hi - y) * s.y * line * fade * flick;
  }

  // g. Dust: rare small dark or light flecks, one candidate per cell.
  uvec2 cell = uvec2(px / DUST_CELL);
  uint dseed = seed ^ 0x9e3779b9u;
  if (hashU(cell, dseed) < DUST_DENSITY) {
    vec2 c = (vec2(cell) + 0.2 + 0.6 * vec2(hashU(cell, dseed + 1u), hashU(cell, dseed + 2u))) * DUST_CELL;
    float rad = 0.6 + 1.4 * hashU(cell, dseed + 3u);
    vec2 d = px - c;
    d.x *= 0.7 + 0.6 * hashU(cell, dseed + 4u); // slightly elongated
    float a = clamp(rad + 0.5 - length(d), 0.0, 1.0);
    if (hashU(cell, dseed + 5u) < DUST_DARK_SHARE) y = mix(y, lo, 0.8 * a);
    else y = mix(y, uPaper.g, 0.6 * a);
  }

  y = clamp(y, lo, hi);
  outColor = vec4(vec3(y), 1.0);
}
