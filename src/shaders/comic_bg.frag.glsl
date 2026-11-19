#version 300 es
precision highp float;

// Bright comic background (comic panel): a saturated yellow field,
// brightest behind the head and warming to orange-yellow at the edges, a
// crisp sunburst of alternating light / dark rays from that centre, bold
// 45-degree orange halftone dots that grow toward the edges, and the room
// only as faint flat posterized shapes tinted toward deep orange (never
// grey, so the field stays vibrant; the person's own pixels are not room).
// Ink comes from the figure's outlines. Everything is evaluated per output pixel with analytic AA, so it
// stays crisp. Opaque. The shared grade adds the misregistration.
// uv: x right, y up. halftone.glsl is inserted after the header.

uniform sampler2D uColor;  // 1/4 res, mirrored camera colour, GL orientation
uniform vec2 uQTexel;      // 1 / quarter-res size
uniform vec2 uRes;         // output size, px
uniform vec2 uCenter;      // burst centre, uv
uniform float uCell;       // bold halftone period, output px
uniform float uRays;       // sunburst ray count (comicMath.SUNBURST_RAYS)
uniform vec3 uCore;        // centre yellow
uniform vec3 uEdge;        // edge orange-yellow
uniform vec3 uDot;         // halftone dot orange
uniform sampler2D uMask;   // person mask (unmirrored, top-row-first)
uniform int uHasMask;      // 1 with a segmenter: the person is not part of the room
in vec2 vUv;
out vec4 outColor;

const float HT_TAU_INV = 0.15915494;
const vec3  GLOW = vec3(1.0, 0.95, 0.62);   // hot centre tint
const float GLOW_R = 0.16;                  // glow radius, frame heights
const float GLOW_BELOW = 2.2;               // straight below the centre the glow is this much shorter
const float EDGE_R = 0.95;                  // core -> edge distance, frame heights
const float RAY_DARK = 0.42;                // dark ray: mix toward the dot orange
const float RAY_FADE = 0.06;                // rays fade in from the centre
const vec2  DOT_TONE = vec2(0.97, 0.62);    // paper coverage at centre / edge
const vec2  DOT_RANGE = vec2(0.15, 1.0);
const vec2  ROOM_EDGES = vec2(0.25, 0.45);  // luminance thresholds
const vec3  ROOM_TINT = vec3(0.22, 0.09, 0.0); // share of deep orange per room tone
const float ROOM_DEEP = 0.9;                // deep orange = dot orange * this

float lumaOf(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

float roomLuma(vec2 uv) {
  vec2 d = uQTexel;
  float y = 2.0 * lumaOf(texture(uColor, uv).rgb);
  y += lumaOf(texture(uColor, uv + vec2(d.x, d.y)).rgb) + lumaOf(texture(uColor, uv - vec2(d.x, d.y)).rgb);
  y += lumaOf(texture(uColor, uv + vec2(d.x, -d.y)).rgb) + lumaOf(texture(uColor, uv + vec2(-d.x, d.y)).rgb);
  return y / 6.0;
}

float band(float y, float t) {
  float aa = max(fwidth(y) * 0.6, 4e-3);
  return smoothstep(t - aa, t + aa, y);
}

void main() {
  vec2 px = gl_FragCoord.xy;
  vec2 d = px - uCenter * uRes;
  float len = max(length(d), 1.0);
  float r = len / uRes.y;                  // distance in frame heights

  // Radial yellow field + hot centre.
  vec3 base = mix(uCore, uEdge, smoothstep(0.0, EDGE_R, r));
  // The glow sits behind the skull: it falls off faster below the centre, so
  // the hidden neck shows the plain panel, not a pale halo around the spine.
  float rGlow = r * mix(1.0, GLOW_BELOW, max(-d.y, 0.0) / len);
  base = mix(base, GLOW, 0.7 * (1.0 - smoothstep(0.0, GLOW_R, rGlow)));

  // Sunburst: wedge phase with analytic AA (d phase / d px = rays / (tau len)),
  // so the atan seam never shows.
  float phase = (atan(d.y, d.x) * HT_TAU_INV + 0.5) * uRays;
  float tri = abs(fract(phase) - 0.5);
  float aa = uRays * HT_TAU_INV / len * 0.75;
  float light = smoothstep(0.25 + aa, 0.25 - aa, tri);
  float rays = smoothstep(0.0, RAY_FADE, r);
  vec3 col = mix(base, mix(base, uDot, RAY_DARK), (1.0 - light) * rays);

  // Bold halftone, dots grow toward the edges.
  float tone = mix(DOT_TONE.x, DOT_TONE.y, smoothstep(DOT_RANGE.x, DOT_RANGE.y, r));
  col = mix(uDot * mix(0.92, 1.0, light), col, htCoverage(tone, px, uCell));

  // Faint flat room shapes (multiply).
  float y = roomLuma(vUv);
  float b1 = band(y, ROOM_EDGES.x), b2 = band(y, ROOM_EDGES.y);
  float k = mix(mix(ROOM_TINT.x, ROOM_TINT.y, b1), ROOM_TINT.z, b2);
  // No room shapes where the person is (hidden hair / neck would show as dark
  // shapes behind the skull); the mask is grown by a few px to catch its fringe.
  if (uHasMask != 0) {
    vec2 mv = vec2(1.0 - vUv.x, 1.0 - vUv.y), o = 1.5 * uQTexel;
    float m = texture(uMask, mv).r;
    m = max(m, max(texture(uMask, mv + vec2(o.x, 0.0)).r, texture(uMask, mv - vec2(o.x, 0.0)).r));
    m = max(m, max(texture(uMask, mv + vec2(0.0, o.y)).r, texture(uMask, mv - vec2(0.0, o.y)).r));
    k *= 1.0 - smoothstep(0.15, 0.45, m);
  }
  col = mix(col, uDot * ROOM_DEEP, k);

  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
