#version 300 es
precision highp float;

// Spider-Noir figure: coat material over the person, black leather inside
// the tracked hand regions (capsules along the finger bones, the expanded
// palm polygon and a cuff; gloves are mostly black with hard Blinn-Phong
// highlights in silver / white through the halftone and faint seams).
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
// Glove regions (see passes/gloveMath.ts), GL px.
uniform int uHandCount;
uniform vec2 uHandPts[42];     // 2 hands x 21 landmarks
uniform vec2 uHandCuff[2];     // cuff end per hand
uniform vec4 uHandParams[2];   // finger r, thumb r, palm expansion, cuff r
uniform vec4 uHandBox[2];      // min xy, max xy
uniform float uHandSize[2];
in vec2 vUv;
out vec4 outColor;

// --- Tunables ---
const float DETAIL_CLAMP = 0.35;
const float HEAD_BLEND_START = 0.8;          // sphere weight fades out from 0.8 r to r
const vec2  RIM_DIR = vec2(0.42, 0.91);      // back light: up, slightly right (normalized)
// Black leather gloves: Blinn-Phong on the glove pseudo-normal, hard cel highlight.
const float GLOVE_SHININESS   = 20.0;
const float GLOVE_SPEC_GAIN   = 2.2;
const float GLOVE_THRESHOLD   = 0.45;        // highlight tone below this is solid black
const float GLOVE_DETAIL_GAIN = 1.2;         // high-pass boost ...
const float GLOVE_DETAIL_BASE = 0.4;         // ... everywhere, plus 1.6x the knuckle weight
const float GLOVE_KNUCKLE_SIGMA = 0.05;      // knuckle highlight radius, fraction of the hand size
const float GLOVE_PALM_TILT   = 0.6;         // back-of-hand dome: max |n.xy|
const float GLOVE_SEAM        = 0.6;         // seam line strength

const int BONE_A[16] = int[16](0, 1, 2, 3, 5, 6, 7, 9, 10, 11, 13, 14, 15, 17, 18, 19);
const int BONE_B[16] = int[16](1, 2, 3, 4, 6, 7, 8, 10, 11, 12, 14, 15, 16, 18, 19, 20);
const int PALM[6] = int[6](0, 1, 5, 9, 13, 17);
const int KNUCKLE[8] = int[8](5, 9, 13, 17, 6, 10, 14, 18);

vec2 maskUv(vec2 uv) { return vec2(1.0 - uv.x, 1.0 - uv.y); }
float maskRaw(vec2 uv) { return texture(uMask, maskUv(uv)).r; }
float maskSoft(vec2 uv) { return texture(uMaskBlur, maskUv(uv)).r; }

vec2 closestOnSegment(vec2 p, vec2 a, vec2 b) {
  vec2 ba = b - a;
  float l2 = dot(ba, ba);
  float t = l2 > 1e-6 ? clamp(dot(p - a, ba) / l2, 0.0, 1.0) : 0.0;
  return a + ba * t;
}

/** Rounded (cylinder) normal of a capsule with axis point c and radius r at p. */
vec3 capsuleNormal(vec2 p, vec2 c, float r) {
  vec2 q = (p - c) / max(r, 1e-3);
  float l = length(q);
  if (l > 1.0) q /= l;
  return vec3(q, sqrt(max(0.0, 1.0 - dot(q, q))));
}

float seamLine(float a, float b) {
  return (1.0 - smoothstep(0.4, 1.4, abs(a - b))) * step(max(a, b), 0.0);
}

/**
 * Glove region of hand k at p: updates the nearest signed distance (px,
 * negative inside, same as gloveMath.gloveSdf), its pseudo-normal, the seam
 * line (between fingers / palm / cuff) and the knuckle weight.
 */
void gloveHand(int k, vec2 p, vec3 nBody, inout float sd, inout vec3 gn, inout float seam, inout float knuckle) {
  vec4 box = uHandBox[k];
  if (p.x < box.x || p.y < box.y || p.x > box.z || p.y > box.w) return;
  int base = k * 21;
  vec4 prm = uHandParams[k];
  float size = uHandSize[k];

  // Fingers.
  float dF = 1e9;
  vec3 nF = vec3(0.0, 0.0, 1.0);
  for (int i = 0; i < 16; i++) {
    float r = i < 4 ? prm.y : prm.x;
    vec2 c = closestOnSegment(p, uHandPts[base + BONE_A[i]], uHandPts[base + BONE_B[i]]);
    float d = length(p - c) - r;
    if (d < dF) { dF = d; nF = capsuleNormal(p, c, r); }
  }

  // Palm polygon (either winding), expanded; back-of-hand dome normal.
  float dd = 1e18;
  float s = 1.0;
  vec2 palmC = vec2(0.0);
  for (int i = 0, j = 5; i < 6; j = i, i++) {
    vec2 vi = uHandPts[base + PALM[i]];
    vec2 vj = uHandPts[base + PALM[j]];
    palmC += vi;
    vec2 e = vj - vi;
    vec2 w = p - vi;
    vec2 b = w - e * clamp(dot(w, e) / max(dot(e, e), 1e-6), 0.0, 1.0);
    dd = min(dd, dot(b, b));
    bvec3 cnd = bvec3(p.y >= vi.y, p.y < vj.y, e.x * w.y > e.y * w.x);
    if (all(cnd) || all(not(cnd))) s = -s;
  }
  float dP = s * sqrt(dd) - prm.z;
  palmC /= 6.0;
  vec2 dq = (p - palmC) / max(0.5 * size, 1.0) * GLOVE_PALM_TILT;
  float dl = length(dq);
  if (dl > GLOVE_PALM_TILT) dq *= GLOVE_PALM_TILT / dl;
  vec3 nP = normalize(mix(nBody, vec3(dq, sqrt(max(0.0, 1.0 - dot(dq, dq)))), 0.7));

  // Cuff.
  vec2 cc = closestOnSegment(p, uHandPts[base], uHandCuff[k]);
  float dC = length(p - cc) - prm.w;
  vec3 nC = capsuleNormal(p, cc, prm.w);

  float d = min(dF, min(dP, dC));
  if (d < sd) {
    sd = d;
    gn = d == dF ? nF : (d == dP ? nP : nC);
    seam = max(seamLine(dF, dP), max(seamLine(dP, dC), seamLine(dF, dC)));
    float sig = GLOVE_KNUCKLE_SIGMA * size;
    float kn = 0.0;
    for (int i = 0; i < 8; i++) {
      vec2 q = p - uHandPts[base + KNUCKLE[i]];
      kn = max(kn, exp(-dot(q, q) / (2.0 * sig * sig)));
    }
    knuckle = kn;
  }
}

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

  // --- Black leather gloves inside the tracked hand regions. ---
  if (uHandCount > 0) {
    float gsd = 1e9;
    vec3 gn = n;
    float seam = 0.0;
    float knuckle = 0.0;
    for (int k = 0; k < 2; k++) {
      if (k < uHandCount) gloveHand(k, px, n, gsd, gn, seam, knuckle);
    }
    float glove = 1.0 - smoothstep(-1.0, 1.0, gsd);
    if (glove > 0.0) {
      gn = normalize(gn);
      vec3 hv = normalize(uLightDir + vec3(0.0, 0.0, 1.0));
      float spec = pow(max(dot(gn, hv), 0.0), GLOVE_SHININESS) * GLOVE_SPEC_GAIN;
      float boost = detail * GLOVE_DETAIL_GAIN * (GLOVE_DETAIL_BASE + 1.6 * knuckle);
      float st = clamp(spec + boost, 0.0, 1.0) * smoothstep(0.0, 0.1, dot(gn, uLightDir));
      float saa = max(fwidth(st) * 0.75, 1e-3);
      float hl = smoothstep(GLOVE_THRESHOLD - saa, GLOVE_THRESHOLD + saa, st);
      float hu = clamp((st - GLOVE_THRESHOLD) / (1.0 - GLOVE_THRESHOLD), 0.0, 1.0);
      vec3 hlTarget = mix(uGraphite, uWhite, hu);
      vec3 hlCol = htPrint(mix(uBlack, uGraphite, hu), mix(uSilver, uWhite, hu), hlTarget.g, px, uCell);
      vec3 leather = mix(uBlack, hlCol, hl);
      // Faint seams: darker across highlights, a coal line on the black.
      leather = mix(leather, uInk, GLOVE_SEAM * seam * hl);
      leather = mix(leather, uCoal, GLOVE_SEAM * seam * (1.0 - hl));
      color = mix(color, leather, glove);
    }
  }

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
