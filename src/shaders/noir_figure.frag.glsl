#version 300 es
precision highp float;

// Spider-Noir figure (coat material over the whole person for now).
// One hard key light from the upper left on a pseudo-3D normal: the blurred
// person mask's gradient rounds the silhouette, and a sphere around the head
// shades it as a ball. A brightness-normalized luminance high-pass adds
// folds and hands. Hard cel step: shadow is solid black, lit areas are
// printed through the halftone screen. Thin back-light rim on up / up-right
// facing edges, a 1 px ink line elsewhere. Premultiplied output.
// uv: x right, y up. halftone.glsl is inserted after the header.

uniform sampler2D uQLum;      // 1/4-res mirrored luminance (sharp), GL orientation
uniform sampler2D uQBlur;     // same, blurred (high-pass base)
uniform sampler2D uMask;      // R8 person mask, unmirrored, top-row-first
uniform sampler2D uMaskBlur;  // blurred mask at 1/4 res, same orientation as uMask
uniform vec2 uResolution;
uniform vec2 uTexel;          // 1 / output size
uniform vec2 uQTexel;         // 1 / quarter-res size
uniform vec2 uLumRange;       // person luminance (lo, hi)
uniform float uNormalScale;   // pseudo-normal gain on the per-height mask gradient
uniform float uDetailGain;
uniform vec3 uLightDir;       // normalized, x right, y up, z toward the viewer
uniform float uLightGain;
uniform float uLightBias;
uniform float uTerminator;
uniform float uCell;          // halftone period, output px
uniform int uHasSegmenter;
uniform int uHeadValid;
uniform vec2 uHeadCenter;     // GL px
uniform float uHeadRadius;    // px
uniform vec2 uHeadRot;        // cos, sin of roll
uniform float uHeadYaw;       // radians
uniform vec2 uRimWidth;       // px: sides, top
uniform vec3 uBlack;
uniform vec3 uInk;
uniform vec3 uCoal;
uniform vec3 uGraphite;
uniform vec3 uSilver;
uniform vec3 uPaper;
uniform vec3 uWhite;
in vec2 vUv;
out vec4 outColor;

// --- Tunables ---
const float DETAIL_CLAMP = 0.35;
const float HEAD_BLEND_START = 0.8;          // sphere weight fades out from 0.8 r to r
const vec2  RIM_DIR = vec2(0.42, 0.91);      // back light: up, slightly right (normalized)

vec2 maskUv(vec2 uv) { return vec2(1.0 - uv.x, 1.0 - uv.y); }
float maskRaw(vec2 uv) { return texture(uMask, maskUv(uv)).r; }
float maskSoft(vec2 uv) { return texture(uMaskBlur, maskUv(uv)).r; }

void main() {
  vec2 uv = vUv;
  vec2 px = gl_FragCoord.xy;
  float aspect = uResolution.x / uResolution.y;
  bool seg = uHasSegmenter != 0;

  // --- Normal: rounded silhouette from the blurred mask gradient. ---
  vec3 n = vec3(0.0, 0.0, 1.0);
  if (seg) {
    vec2 dq = uQTexel;
    vec2 g = vec2((maskSoft(uv + vec2(dq.x, 0.0)) - maskSoft(uv - vec2(dq.x, 0.0))) / (2.0 * dq.x * aspect),
                  (maskSoft(uv + vec2(0.0, dq.y)) - maskSoft(uv - vec2(0.0, dq.y))) / (2.0 * dq.y));
    vec2 nxy = -g * uNormalScale;
    float l2 = dot(nxy, nxy);
    if (l2 > 1.0) { nxy *= inversesqrt(l2); l2 = 1.0; }
    n = vec3(nxy, sqrt(max(0.0, 1.0 - l2)));
  }

  // --- Head: sphere normal in the head frame (roll), turned by yaw. ---
  if (uHeadValid != 0) {
    vec2 p = (px - uHeadCenter) / uHeadRadius;
    float c = uHeadRot.x, s = uHeadRot.y;
    vec2 hp = vec2(c * p.x + s * p.y, -s * p.x + c * p.y);
    float r = length(hp);
    vec3 nh = vec3(hp, sqrt(max(0.0, 1.0 - r * r)));
    float cy = cos(uHeadYaw), sy = sin(uHeadYaw);
    nh = vec3(nh.x * cy + nh.z * sy, nh.y, -nh.x * sy + nh.z * cy);
    nh.xy = vec2(c * nh.x - s * nh.y, s * nh.x + c * nh.y);
    float wh = 1.0 - smoothstep(HEAD_BLEND_START, 1.0, r);
    n = normalize(mix(n, nh, wh));
  }

  // --- Detail: brightness-normalized luminance high-pass. ---
  float span = max(uLumRange.y - uLumRange.x, 1e-3);
  float hiPass = (texture(uQLum, uv).r - texture(uQBlur, uv).r) / span;
  float detail = clamp(hiPass * uDetailGain, -DETAIL_CLAMP, DETAIL_CLAMP);

  // --- Key light, hard cel step, halftone print. ---
  float t = clamp(uLightGain * dot(n, uLightDir) + detail + uLightBias, 0.0, 1.0);
  float aa = max(fwidth(t) * 0.75, 1e-4);           // ~1.5 px terminator
  float lit = smoothstep(uTerminator - aa, uTerminator + aa, t);
  float u = clamp((t - uTerminator) / (1.0 - uTerminator), 0.0, 1.0);
  vec3 target = mix(uCoal, uSilver, u);
  vec3 inkC = mix(uBlack, uGraphite, u);
  vec3 paperC = mix(uCoal, uPaper, u);
  vec3 printed = htPrint(inkC, paperC, target.g, px, uCell);
  vec3 color = mix(uBlack, printed, lit);

  if (!seg) {
    outColor = vec4(color, 1.0); // full frame, no rim
    return;
  }

  // --- Silhouette: signed distance to the sharp mask edge in output px (+ inside). ---
  float m = maskRaw(uv);
  vec2 t2 = 2.0 * uTexel;
  vec2 grad = vec2(maskRaw(uv + vec2(t2.x, 0.0)) - maskRaw(uv - vec2(t2.x, 0.0)),
                   maskRaw(uv + vec2(0.0, t2.y)) - maskRaw(uv - vec2(0.0, t2.y))) * 0.25; // per px
  float gLen = length(grad);
  float sd = gLen > 1e-4 ? (m - 0.5) / gLen : (m > 0.5 ? 1e3 : -1e3);
  float cover = clamp(0.5 + sd, 0.0, 1.0);
  if (cover <= 0.0) {
    outColor = vec4(0.0);
    return;
  }

  // --- Rim on up / up-right facing edges, ink line elsewhere. ---
  vec2 out2 = gLen > 1e-4 ? -grad / gLen : vec2(0.0, 1.0);
  float facing = dot(out2, RIM_DIR);
  float rimAmt = smoothstep(0.15, 0.75, facing);
  float width = mix(uRimWidth.x, uRimWidth.y, smoothstep(0.4, 0.95, out2.y));
  float rimLine = clamp(width + 0.5 - sd, 0.0, 1.0);
  float inkLine = clamp(1.5 - sd, 0.0, 1.0);
  vec3 rimCol = mix(uSilver, uWhite, smoothstep(0.55, 0.95, facing));
  color = mix(color, uInk, inkLine * (1.0 - rimAmt));
  color = mix(color, rimCol, rimLine * rimAmt);

  outColor = vec4(color * cover, cover);
}
