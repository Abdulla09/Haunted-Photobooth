#version 300 es
precision highp float;

// Comic-styled person (halftone comic style), premultiplied over the room
// inside the person mask (full frame without a segmenter, no outline).
// The real camera image, in colour:
//   - brightness normalized to the person's luminance range, plus a little
//     key light from the upper left on a pseudo-normal (blurred mask gradient);
//   - posterized to 4 flat tones with ~1 px soft steps, the hue kept but
//     slightly desaturated, the darkest tone pushed toward navy so the
//     head pops;
//   - a fine 45-degree halftone (darker dots) in the midtone band;
//   - thin black ink lines on luminance edges (full-res Sobel) and a 1.5 px
//     ink outline on the silhouette.
// uv: x right, y up. halftone.glsl is inserted after the header.

uniform sampler2D uVideo;     // camera, top-row-first, unmirrored
uniform sampler2D uMask;      // person mask lightly blurred at 1/4 res (unmirrored, top-row-first)
uniform sampler2D uMaskBlur;  // wider blur, same orientation (pseudo-normal)
uniform vec2 uResolution;
uniform vec2 uTexel;          // 1 / output size
uniform vec2 uQTexel;         // 1 / quarter-res size
uniform vec2 uLumRange;       // person luminance (lo, hi)
uniform float uNormalScale;   // pseudo-normal gain on the per-height mask gradient
uniform vec3 uLightDir;       // normalized, x right, y up, z toward the viewer
uniform float uCell;          // halftone period, output px
uniform int uHasSegmenter;
uniform vec3 uInk;
uniform vec3 uNavy;
uniform vec3 uPaper;
// Head zone (headZone.ts): person pixels inside it become background (hair,
// ears, the back of the head, the neck). Zone space p = (uv * 2 - 1) * (aspect, 1).
// Head: the projected head ellipsoid, inside when d^T E d < 1, d = p - centre,
// E = (exx, exy, eyy). Neck: a cylinder from A (round top) to B (flat bottom),
// radius R.x at A, R.y at B.
uniform int uHeadOn;
uniform vec2 uHeadCenter;
uniform vec3 uHeadE;
uniform int uNeckOn;
uniform vec2 uNeckA;
uniform vec2 uNeckB;
uniform vec2 uNeckR;
in vec2 vUv;
out vec4 outColor;

// --- Tunables ---
const float LIGHT_GAIN = 0.22;            // tone shift from the pseudo-normal key light
const vec3  TONE_EDGES = vec3(0.24, 0.5, 0.76); // posterize thresholds (normalized luminance)
const vec4  TONES = vec4(0.13, 0.36, 0.62, 0.86); // flat output luminance per band
const float SATURATION = 0.72;
const float SHADOW_NAVY = 0.55;           // darkest band mixed toward navy
const float HIGHLIGHT_PAPER = 0.25;       // lightest band mixed toward warm paper
const float HT_DOT = 0.7;                 // dot luminance factor in the midtone band
const float HT_TONE = 0.72;               // paper share of the midtone screen
const vec2  EDGE = vec2(0.16, 0.3);       // Sobel magnitude (normalized) -> ink
const float EDGE_ALPHA = 0.9;
const float OUTLINE_PX = 1.5;

vec2 videoUv(vec2 uv) { return vec2(1.0 - uv.x, 1.0 - uv.y); }
vec3 videoAt(vec2 uv) { return texture(uVideo, videoUv(uv)).rgb; }
float lumaOf(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
float maskRaw(vec2 uv) { return texture(uMask, videoUv(uv)).r; }
float maskSoft(vec2 uv) { return texture(uMaskBlur, videoUv(uv)).r; }

float band(float y, float t) {
  float aa = max(fwidth(y) * 0.6, 2e-3);
  return smoothstep(t - aa, t + aa, y);
}

void main() {
  vec2 uv = vUv;
  vec2 px = gl_FragCoord.xy;
  float aspect = uResolution.x / uResolution.y;
  bool seg = uHasSegmenter != 0;

  vec3 c = videoAt(uv);
  float y = lumaOf(c);
  float span = max(uLumRange.y - uLumRange.x, 0.05);
  float yn = clamp((y - uLumRange.x) / span, 0.0, 1.0);

  // Key light on the rounded silhouette.
  if (seg) {
    vec2 dq = uQTexel;
    vec2 g = vec2((maskSoft(uv + vec2(dq.x, 0.0)) - maskSoft(uv - vec2(dq.x, 0.0))) / (2.0 * dq.x * aspect),
                  (maskSoft(uv + vec2(0.0, dq.y)) - maskSoft(uv - vec2(0.0, dq.y))) / (2.0 * dq.y));
    vec2 nxy = -g * uNormalScale;
    float l2 = dot(nxy, nxy);
    if (l2 > 1.0) { nxy *= inversesqrt(l2); l2 = 1.0; }
    vec3 n = vec3(nxy, sqrt(max(0.0, 1.0 - l2)));
    yn = clamp(yn + LIGHT_GAIN * (dot(n, uLightDir) - uLightDir.z), 0.0, 1.0);
  }

  // Posterize: 4 flat tones.
  float b1 = band(yn, TONE_EDGES.x), b2 = band(yn, TONE_EDGES.y), b3 = band(yn, TONE_EDGES.z);
  float tone = mix(mix(mix(TONES.x, TONES.y, b1), TONES.z, b2), TONES.w, b3);
  // Keep the hue: chroma of the camera colour at the new luminance, desaturated.
  vec3 chroma = c / max(y, 0.04);
  vec3 col = clamp(mix(vec3(1.0), chroma, SATURATION) * tone, 0.0, 1.0);
  col = mix(col, uNavy + col * 0.4, SHADOW_NAVY * (1.0 - b1));
  col = mix(col, uPaper * tone / max(lumaOf(uPaper), 1e-3), HIGHLIGHT_PAPER * b3);
  // Halftone dots in the midtone band (between the 2nd and 3rd edges).
  float midBand = b2 * (1.0 - b3);
  col = mix(col, mix(col * HT_DOT, col, htCoverage(HT_TONE, px, uCell)), midBand);

  // Ink on luminance edges (Sobel, 1 px taps, normalized by the person range).
  vec2 t = uTexel;
  float tl = lumaOf(videoAt(uv + vec2(-t.x, t.y))), tc = lumaOf(videoAt(uv + vec2(0.0, t.y))), tr = lumaOf(videoAt(uv + t));
  float ml = lumaOf(videoAt(uv - vec2(t.x, 0.0))), mr = lumaOf(videoAt(uv + vec2(t.x, 0.0)));
  float bl = lumaOf(videoAt(uv - t)), bc = lumaOf(videoAt(uv - vec2(0.0, t.y))), br = lumaOf(videoAt(uv + vec2(t.x, -t.y)));
  float gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
  float gy = (tl + 2.0 * tc + tr) - (bl + 2.0 * bc + br);
  float edge = length(vec2(gx, gy)) / (4.0 * span);
  col = mix(col, uInk, EDGE_ALPHA * smoothstep(EDGE.x, EDGE.y, edge));

  if (!seg) {
    outColor = vec4(col, 1.0);
    return;
  }

  // Silhouette: signed distance (output px, + inside) to the 0.5 level of the blurred mask.
  float m = maskRaw(uv);
  vec2 t2 = 2.0 * uTexel;
  vec2 grad = vec2(maskRaw(uv + vec2(t2.x, 0.0)) - maskRaw(uv - vec2(t2.x, 0.0)),
                   maskRaw(uv + vec2(0.0, t2.y)) - maskRaw(uv - vec2(0.0, t2.y))) * 0.25; // per px
  float gLen = length(grad);
  float sd = gLen > 1e-4 ? (m - 0.5) / gLen : (m > 0.5 ? 1e3 : -1e3);
  float cover = clamp(0.5 + sd, 0.0, 1.0);
  vec2 zp = (uv * 2.0 - 1.0) * vec2(aspect, 1.0);
  float zone = 0.0;
  if (uHeadOn != 0) {
    vec2 d = zp - uHeadCenter;
    float r = sqrt(max(uHeadE.x * d.x * d.x + 2.0 * uHeadE.y * d.x * d.y + uHeadE.z * d.y * d.y, 0.0));
    float aa = fwidth(r);
    zone = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, r);
  }
  if (uNeckOn != 0) {
    vec2 ab = uNeckB - uNeckA;
    float len = max(length(ab), 1e-6);
    float t = dot(zp - uNeckA, ab) / (len * len);
    float tc = max(t, 0.0);
    float sdSide = mix(uNeckR.x, uNeckR.y, min(tc, 1.0)) - length(zp - (uNeckA + ab * min(tc, 1.0)));
    float sd = min(sdSide, (1.0 - t) * len); // + inside, zone units
    float aa = fwidth(sd);
    zone = max(zone, smoothstep(-aa, aa, sd));
  }
  cover *= 1.0 - zone;
  if (cover <= 0.0) {
    outColor = vec4(0.0);
    return;
  }
  col = mix(col, uInk, clamp(OUTLINE_PX + 0.5 - sd, 0.0, 1.0));
  outColor = vec4(col * cover, cover);
}
