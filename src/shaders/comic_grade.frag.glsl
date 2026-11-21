#version 300 es
precision highp float;

// Comic print grade, the last full-frame pass over the monster image
// (shared by both background modes). Order: print misregistration (red
// plate shifted one way, green / blue the other, so only edges fringe red /
// cyan), deep shadows lifted toward navy, muted near-neutral highlights
// (saturated ones such as the yellow background keep their colour), a light
// vignette, light monochrome grain. Per-frame values change once per twos frame.
// uv: x right, y up.

uniform sampler2D uSrc;     // targets.monster
uniform vec2 uTexel;        // 1 / output size
uniform vec2 uOffset;       // red-plate offset, px
uniform int uSeed;          // per twos frame, >= 0
uniform vec3 uNavy;
uniform vec3 uPaper;
uniform float uShadowNavy;  // navy share at black (filmMath.shadowNavyFor: 0.3, less for the stalker)
in vec2 vUv;
out vec4 outColor;

const float HIGHLIGHT_MUTE = 0.18; // pull of near-neutral bright tones toward paper * 0.92
const vec2  MUTE_SAT = vec2(0.12, 0.35); // saturated highlights (the yellow background) keep their colour
const float VIGNETTE = 0.12;
const vec2  VIGNETTE_RANGE = vec2(0.55, 1.1);
const float GRAIN = 0.03;

uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}

float hashU(uvec2 p, uint salt) {
  return float(pcg(p.x + pcg(p.y + salt))) * (1.0 / 4294967296.0);
}

float lumaOf(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

void main() {
  vec2 px = gl_FragCoord.xy;
  vec2 o = uOffset * uTexel;
  vec3 c = texture(uSrc, vUv).rgb;
  vec3 col = vec3(texture(uSrc, vUv + o).r, texture(uSrc, vUv - o).gb);
  col = mix(c, col, 0.85);

  float y = lumaOf(col);
  col = mix(col, max(col, uNavy), uShadowNavy * (1.0 - smoothstep(0.0, 0.35, y)));
  float sat = max(col.r, max(col.g, col.b)) - min(col.r, min(col.g, col.b));
  float mute = HIGHLIGHT_MUTE * (1.0 - smoothstep(MUTE_SAT.x, MUTE_SAT.y, sat));
  col = mix(col, uPaper * 0.92, mute * smoothstep(0.7, 1.0, y));

  float r = length(vUv - 0.5) * 1.41421356;
  col *= 1.0 - VIGNETTE * smoothstep(VIGNETTE_RANGE.x, VIGNETTE_RANGE.y, r);

  uvec2 ip = uvec2(px);
  uint seed = uint(uSeed);
  float g = hashU(ip, seed) + hashU(ip, seed ^ 0x68e31da4u) - 1.0;
  col += GRAIN * g * (0.4 + 2.4 * y * (1.0 - y));

  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
