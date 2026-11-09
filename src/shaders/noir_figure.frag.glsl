#version 300 es
precision highp float;

// Spider-Noir figure: coat material over the person, black leather inside
// the tracked hand regions (capsules along the finger bones, the expanded
// palm polygon and a cuff; gloves are mostly black with hard Blinn-Phong
// highlights in silver / white through the halftone and faint seams).
// One hard key light from the upper left on a pseudo-3D normal: the blurred
// person mask's gradient rounds the silhouette, and a sphere around the head
// shades it as a ball. A brightness-normalized luminance high-pass adds
// folds and hands. Inside the tracked head (face oval expanded, plus the
// forehead / hair) a black fabric hood replaces it: no camera detail, an
// ellipsoid normal turned by the face matrix with nose / brow / muzzle
// relief, a softer terminator, tones coal..steel, and a faint spider web
// on the lower face. Hard cel step: shadow is solid black, lit areas are
// printed through the halftone screen. Thin back-light rim on up / up-right
// facing edges, a 1 px ink line elsewhere. Premultiplied output.
// uv: x right, y up. halftone.glsl is inserted after the header.

uniform sampler2D uQLum;      // 1/4-res mirrored luminance (sharp), GL orientation
uniform sampler2D uQBlur;     // same, blurred (high-pass base)
uniform sampler2D uMask;      // silhouette mask: person mask lightly blurred at 1/4 res (unmirrored, top-row-first)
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
// Mask hood (see passes/hoodMath.ts), GL px.
uniform int uHoodValid;
uniform vec2 uHoodPoly[36];    // face-oval loop
uniform vec4 uHoodBox;         // min xy, max xy (expanded hood)
uniform vec3 uHoodShape;       // face height px, unit face up (xy)
uniform vec4 uHoodParams;      // expand, chin expand, up shift, feather (face heights)
uniform vec2 uHoodCenter;      // ellipsoid centre
uniform vec3 uHoodRadii;       // ellipsoid radii px (model x, y, z)
uniform mat3 uHoodRot;         // model -> view rotation
uniform vec4 uWeb;             // origin xy, unit eye-line axis zw
uniform vec2 uWebScale;        // unit px, x foreshortening
uniform vec3 uSteel;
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

// Mask hood: smooth black fabric, ellipsoid normal with nose / brow / muzzle relief.
// Inside the hood (no camera detail): t = gain * dot(n, L) + HOOD_BIAS crosses the terminator at
// dot(n, L) = (0.28 + 0.045) / 0.62 = 0.524, so a camera-facing front (dot 0.506) stays black and
// only planes turned toward the upper-left key (cheek, nose side, muzzle) print.
const float HOOD_BIAS     = -0.045;
const float HOOD_SPAN     = 0.13;     // t above the terminator mapped onto coal..steel (full at dot ~0.73)
const float HOOD_SOFT     = 2.5;      // terminator half-width in fwidth(t) units (~5 px)
const float HOOD_UNION_K  = 0.12;     // smooth-union radius, face heights
const float NOSE_RIDGE    = 0.045;    // relief heights in unit-sphere units
const float BROW_RIDGE    = 0.03;
const float MUZZLE        = 0.06;
const float CHEEK_PLANE   = 0.45;     // cheek normal pulled toward this lateral tilt
// Web on the lower face (web units = eye-to-eye distance).
const float WEB_A0        = 3.4906585; // 200 deg
const float WEB_STEP      = 0.3054326; // 17.5 deg -> 9 spokes to 340 deg
const float WEB_R_MIN     = 0.18;
const float WEB_R_MAX     = 2.3;
const float WEB_HALF_W    = 0.6;      // line half-width, px
const float WEB_ALPHA_LIT = 0.5;
const float WEB_ALPHA_DARK = 0.12;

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

// Signed distance (px, negative inside) to the face-oval polygon (iq).
float sdOval(vec2 p) {
  float d = dot(p - uHoodPoly[0], p - uHoodPoly[0]);
  float s = 1.0;
  for (int i = 0, j = 35; i < 36; j = i, i++) {
    vec2 vi = uHoodPoly[i];
    vec2 vj = uHoodPoly[j];
    vec2 e = vj - vi;
    vec2 w = p - vi;
    vec2 b = w - e * clamp(dot(w, e) / max(dot(e, e), 1e-6), 0.0, 1.0);
    d = min(d, dot(b, b));
    bvec3 c = bvec3(p.y >= vi.y, p.y < vj.y, e.x * w.y > e.y * w.x);
    if (all(c) || all(not(c))) s = -s;
  }
  return s * sqrt(d);
}

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

// Hood coverage 0..1 at p: the oval expanded outward (less below the chin),
// smoothly unioned with a copy shifted up over the forehead / hair.
float hoodCoverage(vec2 p) {
  if (p.x < uHoodBox.x || p.y < uHoodBox.y || p.x > uHoodBox.z || p.y > uHoodBox.w) return 0.0;
  float H = uHoodShape.x;
  vec2 up = uHoodShape.yz;
  float yl = dot(p - uHoodPoly[18], up) / H;              // 0 at the chin (152), 1 at the forehead top
  float ex = mix(uHoodParams.y, uHoodParams.x, smoothstep(0.0, 0.3, yl)) * H;
  float d1 = sdOval(p) - ex;
  float d2 = sdOval(p - up * (uHoodParams.z * H)) - uHoodParams.x * H;
  float d = smin(d1, d2, HOOD_UNION_K * H);
  float f = 0.5 * uHoodParams.w * H;
  return 1.0 - smoothstep(-f, f, d);
}

// Hood normal (view space): orthographic ray cast into the face ellipsoid,
// relief added on the unit sphere (u: x right, y up, z out of the face).
vec3 hoodNormal(vec2 p) {
  mat3 rt = transpose(uHoodRot);
  vec3 a = rt * vec3(p - uHoodCenter, 0.0) / uHoodRadii;
  vec3 b = rt * vec3(0.0, 0.0, 1.0) / uHoodRadii;
  float A = dot(b, b), B = dot(a, b), C = dot(a, a) - 1.0;
  float z = (-B + sqrt(max(B * B - A * C, 0.0))) / A;
  vec3 u = normalize(a + b * z);
  float front = smoothstep(0.2, 0.7, u.z);
  vec2 g = vec2(0.0);
  // Nose bridge ridge (eye level down to the tip).
  // (HOOD_ELLIPSOID: eye line at u.y ~ 0.22, nose tip ~ -0.07, mouth ~ -0.33, chin ~ -0.6.)
  float wy = smoothstep(-0.14, -0.04, u.y) * (1.0 - smoothstep(0.2, 0.3, u.y));
  float hn = NOSE_RIDGE * exp(-u.x * u.x / 0.0049) * wy;
  g.x += hn * (-2.0 * u.x / 0.0049);
  // Brow ridge.
  float hb = BROW_RIDGE * exp(-pow((u.y - 0.33) / 0.06, 2.0)) * (1.0 - smoothstep(0.35, 0.65, abs(u.x)));
  g.y += hb * (-2.0 * (u.y - 0.33) / 0.0036);
  // Muzzle bulge around the mouth.
  // Only its sideways rounding is kept, so its lower half does not turn away from the key light.
  vec2 mq = vec2(u.x / 0.32, (u.y + 0.3) / 0.18);
  float hm = MUZZLE * exp(-dot(mq, mq));
  g.x += hm * (-2.0 * mq.x / 0.32);
  g.y += hm * (-2.0 * max(mq.y, 0.0) / 0.18);
  vec3 nu = u - vec3(g * front, 0.0);
  // Cheek planes: flatter lateral tilt over the cheeks.
  float cheek = smoothstep(0.1, 0.45, abs(u.x)) * (1.0 - smoothstep(0.6, 0.9, abs(u.x)))
              * smoothstep(-0.75, -0.5, u.y) * (1.0 - smoothstep(0.1, 0.25, u.y)) * front;
  nu.x = mix(nu.x, sign(u.x) * CHEEK_PLANE, 0.7 * cheek);
  nu.y = mix(nu.y, max(nu.y, -0.05), 0.7 * cheek);   // cheek / jaw planes stay upright
  return normalize(uHoodRot * (nu / uHoodRadii));
}

// Thin line strength (0..1) of the face web at p.
float webLines(vec2 p) {
  vec2 d = p - uWeb.xy;
  vec2 ax = uWeb.zw;
  vec2 q = vec2(dot(d, ax), dot(d, vec2(-ax.y, ax.x))) / uWebScale.x;
  q.x /= uWebScale.y;
  float r = length(q);
  float range = smoothstep(WEB_R_MIN, WEB_R_MIN + 0.1, r) * (1.0 - smoothstep(WEB_R_MAX - 0.2, WEB_R_MAX, r));
  float line = 0.0;
  for (int i = 0; i < 9; i++) {
    float a = WEB_A0 + float(i) * WEB_STEP;
    vec2 dir = vec2(cos(a), sin(a));
    float f = q.x * dir.y - q.y * dir.x;
    float dpx = abs(f) / max(length(vec2(dFdx(f), dFdy(f))), 1e-6);
    line = max(line, (1.0 - smoothstep(WEB_HALF_W - 0.5, WEB_HALF_W + 0.5, dpx)) * step(0.0, dot(q, dir)));
  }
  // Concentric arcs across the fan (200..340 deg: below the eye line, beyond +-20 deg).
  float fan = smoothstep(0.30, 0.36, -q.y / max(r, 1e-4));
  for (int k = 0; k < 4; k++) {
    float rk = k == 0 ? 0.6 : (k == 1 ? 1.0 : (k == 2 ? 1.5 : 2.0));
    float f = r - rk;
    float dpx = abs(f) / max(length(vec2(dFdx(f), dFdy(f))), 1e-6);
    line = max(line, (1.0 - smoothstep(WEB_HALF_W - 0.5, WEB_HALF_W + 0.5, dpx)) * fan);
  }
  return line * range;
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

  // --- Mask hood over the whole head: no camera detail, synthetic fabric relief, faint web. ---
  if (uHoodValid != 0) {
    // Evaluated in uniform control flow (derivatives inside), blended by the coverage.
    float hood = hoodCoverage(px);
    {
      vec3 hn = hoodNormal(px);
      float th = clamp(uLightGain * dot(hn, uLightDir) + HOOD_BIAS, 0.0, 1.0);
      float haa = max(fwidth(th) * HOOD_SOFT, 1e-4);
      float hlit = smoothstep(uTerminator - haa, uTerminator + haa, th);
      float hu = clamp((th - uTerminator) / HOOD_SPAN, 0.0, 1.0);
      vec3 hTarget = mix(uCoal, uSteel, hu);
      vec3 hPrinted = htPrint(mix(uBlack, uCoal, hu), mix(uCoal, uSilver, hu), hTarget.g, px, uCell);
      vec3 hoodCol = mix(uBlack, hPrinted, hlit);
      float web = webLines(px);
      // Graphite lines across the lit halftone, steel lines faint on the black.
      hoodCol = mix(hoodCol, mix(uSteel, uGraphite, hlit), web * mix(WEB_ALPHA_DARK, WEB_ALPHA_LIT, hlit));
      color = mix(color, hoodCol, hood);
    }
  }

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

  // --- Silhouette: signed distance (output px, + inside) to the 0.5 level of the
  // blurred mask. Thresholding the blur drops specks / fringes and smooths the
  // outline; dividing by the gradient keeps a ~1 px antialiased edge. ---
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
