#version 300 es
precision highp float;

// Comic room: the real room kept recognisable, lightly defocused (1/4-res
// mirrored colour + a 9-tap tent here), darker and bluer than the person:
// 3 posterized tones (deep navy shadows, a blue-tinted midtone that keeps a
// little of the room's hue, muted paper highlights), fine halftone dots in
// the midtones, soft ink lines on strong luminance edges. Opaque.
// uv: x right, y up. halftone.glsl is inserted after the header.

uniform sampler2D uColor;  // 1/4 res, mirrored camera colour, GL orientation
uniform vec2 uQTexel;      // 1 / quarter-res size
uniform float uCell;       // halftone period, output px
uniform vec3 uInk;
uniform vec3 uNavy;
uniform vec3 uBlue;
uniform vec3 uPaper;
in vec2 vUv;
out vec4 outColor;

const vec2  TONE_EDGES = vec2(0.3, 0.68);   // luminance thresholds
const vec3  TONES = vec3(0.0, 0.55, 0.85);  // mix positions: navy, blue mid, paper
const float HUE_KEEP = 0.5;                 // share of the room's own colour in the midtone
const float HIGHLIGHT_DIM = 0.72;           // muted highlights
const float HT_DOT = 0.62;                  // dot luminance factor in the midtones
const float HT_TONE = 0.7;
const vec2  EDGE = vec2(0.07, 0.14);        // gradient magnitude -> ink
const float EDGE_ALPHA = 0.4;

float lumaOf(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

vec3 soft(vec2 uv) {
  vec2 d = uQTexel;
  vec3 s = 4.0 * texture(uColor, uv).rgb;
  s += 2.0 * (texture(uColor, uv + vec2(d.x, 0.0)).rgb + texture(uColor, uv - vec2(d.x, 0.0)).rgb
            + texture(uColor, uv + vec2(0.0, d.y)).rgb + texture(uColor, uv - vec2(0.0, d.y)).rgb);
  s += texture(uColor, uv + d).rgb + texture(uColor, uv - d).rgb
     + texture(uColor, uv + vec2(d.x, -d.y)).rgb + texture(uColor, uv + vec2(-d.x, d.y)).rgb;
  return s / 16.0;
}

float band(float y, float t) {
  float aa = max(fwidth(y) * 0.6, 2e-3);
  return smoothstep(t - aa, t + aa, y);
}

void main() {
  vec2 uv = vUv;
  vec2 px = gl_FragCoord.xy;
  vec3 c = soft(uv);
  float y = lumaOf(c);

  float b1 = band(y, TONE_EDGES.x), b2 = band(y, TONE_EDGES.y);
  vec3 grey = vec3(y);
  vec3 hue = c - grey;                       // the room's own chroma
  vec3 shadow = uNavy * (0.6 + 0.8 * y);
  vec3 mid = mix(uBlue, uBlue * (1.0 + 2.0 * hue), HUE_KEEP) * (0.75 + 0.5 * y);
  vec3 high = uPaper * HIGHLIGHT_DIM + hue * 0.25;
  vec3 col = mix(mix(shadow, mid, b1), high, b2);
  // Halftone in the midtones.
  float midBand = b1 * (1.0 - b2);
  col = mix(col, mix(col * HT_DOT, col, htCoverage(HT_TONE, px, uCell)), midBand);

  // Soft ink on strong edges of the defocused room.
  vec2 d = 2.0 * uQTexel;
  float gx = lumaOf(texture(uColor, uv + vec2(d.x, 0.0)).rgb) - lumaOf(texture(uColor, uv - vec2(d.x, 0.0)).rgb);
  float gy = lumaOf(texture(uColor, uv + vec2(0.0, d.y)).rgb) - lumaOf(texture(uColor, uv - vec2(0.0, d.y)).rgb);
  col = mix(col, uInk, EDGE_ALPHA * smoothstep(EDGE.x, EDGE.y, length(vec2(gx, gy))));

  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
