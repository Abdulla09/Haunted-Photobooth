#version 300 es
precision highp float;

// Crisp flat cartoon ghost-fire behind the person. Two flat tones with hard
// (1 px antialiased) edges, tall curling tongues above head and shoulders,
// small detached wisps that rise and shrink, and a thin soft outer glow.
// All animation is driven by uStepTime only (stepped), so shapes jump per step.

uniform sampler2D uMaskBlur; // blurred person mask, unmirrored, top-row-first
uniform vec2 uResolution;
uniform float uStepTime;     // quantized to the 18 fps step
uniform vec2 uCenter;        // person centroid in vUv space (mirrored x, y up)
uniform vec3 uMint;          // ghost mint #8CFFC1 (outer band, wisps, glow)
uniform vec3 uMintShadow;    // mint shadow #2E8C6A (inside)
in vec2 vUv;
out vec4 outColor;

const int TAPS = 12;          // downward mask taps (+1 local tap = 13 total)
const float RANGE = 0.5;      // tap search range, fraction of frame height
const float REACH = 0.36;     // base flame height; max height = REACH * 1.35 < RANGE
const float HEAD_WIDTH = 0.28;
const float RIM_T = 0.16;     // blurred-mask level of the hugging rim edge
const float GLOW_PX = 6.0;
const float GLOW_ALPHA = 0.35;
const float WISP_CELLS = 11.0; // wisp grid cells per frame height
const float WISP_RISE = 0.3;   // frame heights per second
const float WISP_R = 0.18;     // max wisp radius, in cell units

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec3 hash3(vec2 p) {
  return vec3(hash(p), hash(p + 17.31), hash(p + 41.77));
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * valueNoise(p);
    p = p * 2.03 + vec2(5.2, 1.7);
    a *= 0.5;
  }
  return v; // ~0..0.94, mean ~0.47
}

// Mask is inferred on the unmirrored frame: mirror X, flip Y.
float maskAt(vec2 uv) {
  return texture(uMaskBlur, vec2(1.0 - uv.x, 1.0 - uv.y)).r;
}

// Hard edge with ~1 px antialiasing; s > 0 is inside.
float hardEdge(float s, float fw) {
  return clamp(s / fw + 0.5, 0.0, 1.0);
}

void main() {
  float aspect = uResolution.x / uResolution.y;
  float t = uStepTime;

  // Domain-warped noise, stretched vertically, scrolling upward.
  vec2 q = vec2(vUv.x * aspect * 4.0, vUv.y * 1.4 - t * 0.9);
  vec2 w = vec2(fbm(q * vec2(0.6, 0.8) + vec2(0.0, -t * 0.3)),
                fbm(q * 0.7 + vec2(4.1, 2.3 - t * 0.2)));
  float n = fbm(q + (w - 0.47) * vec2(1.6, 1.0));

  // Curl: x-offset grows with height above the silhouette and oscillates
  // with height and time.
  float curlRate = 0.3 * sin(vUv.y * 9.0 - t * 2.5 + w.x * 5.0) + 0.5 * (w.y - 0.47);

  // Distance down to the silhouette (blurred mask = 0.5) along a curved ray.
  float stepD = RANGE / float(TAPS - 1);
  float d0 = -1.0;
  float prevM = 0.0;
  float m = 0.0;
  for (int i = 0; i < TAPS; i++) {
    float d = float(i) * stepD;
    m = maskAt(vUv + vec2(curlRate * d / aspect, -d));
    if (d0 < 0.0 && m >= 0.5) {
      d0 = i == 0 ? -(m - 0.5) * stepD
                  : d - stepD + (0.5 - prevM) / max(m - prevM, 1e-4) * stepD;
    }
    prevM = m;
  }
  // No crossing: extrapolate so the field stays continuous past RANGE.
  if (d0 < 0.0 && m < 0.5) d0 = RANGE + (0.5 - m) * RANGE * 2.0;

  // Height profile: tallest above the head, still tall over the shoulders,
  // short at the lower sides.
  float dx = (vUv.x - uCenter.x) * aspect;
  float headW = exp(-(dx * dx) / (HEAD_WIDTH * HEAD_WIDTH));
  float lowW = smoothstep(0.05, 0.6, vUv.y - d0);
  float hBase = REACH * (0.3 + 0.7 * headW) * (0.3 + 0.7 * lowW);

  // Pointed tongues: ridged, sharpened noise plus per-column height variation.
  float ridge = clamp(1.0 - abs(n - 0.47) * 2.6, 0.0, 1.0);
  float tongue = ridge * ridge;
  float colN = valueNoise(vec2(vUv.x * aspect * 3.0 + w.x * 2.0, t * 0.7));
  float hLoc = hBase * (0.3 + 0.75 * tongue + 0.3 * colN);

  // Signed flame field: 0 at the outer edge, ~1 at the silhouette.
  float sUp = 1.0 - d0 / max(hLoc, 1e-3);
  // Hugging rim so the body follows the silhouette on the sides too.
  float mLocal = maskAt(vUv);
  float rimT = RIM_T + 0.08 * (w.x - 0.47);
  float sRim = (mLocal - rimT) / (0.5 - RIM_T);
  float s = max(sUp, sRim);

  // Inner shadow region with its own wobbly boundary.
  float sIn = s - (0.42 + 0.35 * (w.y - 0.47));

  float fwS = clamp(fwidth(s), 1e-5, 0.05);
  float fwIn = clamp(fwidth(sIn), 1e-5, 0.05);
  float flame = hardEdge(s, fwS);
  float inner = hardEdge(sIn, fwIn);

  // Detached wisps: grid-hashed blobs in a frame that scrolls upward. They
  // shrink to nothing as they rise above the flame tops.
  vec2 wc = vec2(vUv.x * aspect, vUv.y - t * WISP_RISE) * WISP_CELLS;
  vec2 cell = floor(wc);
  vec2 f = fract(wc);
  vec3 h = hash3(cell);
  vec2 c = 0.3 + 0.4 * h.xy;
  c.x += 0.1 * sin(t * 3.0 + h.z * 6.2832);
  float life = clamp((d0 - hBase * 0.5) / (hBase + 0.02), 0.0, 1.0);
  float r = h.z > 0.55 ? WISP_R * (0.5 + 0.5 * h.x) * (1.0 - life) : -1.0;
  float sW = r - length(f - c);          // cell units
  float pxCell = WISP_CELLS / uResolution.y; // one pixel in cell units
  float wisp = (life < 1.0 && r > 0.0) ? hardEdge(sW, pxCell) : 0.0;

  float shape = max(flame, wisp);
  vec3 col = mix(uMint, uMintShadow, inner * flame);

  // Thin soft glow just outside the outer edge.
  float pxOut = min(max(-s / fwS, 0.0), r > 0.0 ? max(-sW / pxCell, 0.0) : 1e3);
  float glow = GLOW_ALPHA * (1.0 - smoothstep(0.0, GLOW_PX, pxOut)) * (1.0 - shape);

  float a = shape + glow;
  outColor = vec4(col * shape + uMint * glow, a); // premultiplied
}
