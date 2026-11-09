#version 300 es
precision highp float;

// Spider-Noir figure: coat material over the person, black leather inside
// the tracked hand regions (capsules along the finger bones, the expanded
// palm polygon and a cuff; gloves are mostly black with hard Blinn-Phong
// highlights in silver / white through the halftone and faint seams).
// One hard key light from the upper left on a pseudo-3D normal: the blurred
// person mask's gradient rounds the silhouette, and a sphere around the head
// shades it as a ball. A brightness-normalized luminance high-pass adds
// folds and hands. Inside the tracked head (face oval expanded, widest at
// cheek height, plus the forehead / hair) a black fabric hood replaces it,
// also outside the person mask: no camera detail, a sculpted head normal
// (ellipsoid turned by the face matrix, flattened into front / cheek planes
// with a jaw edge, plus nose ridge, muzzle and cheekbone relief), a ~3 px
// terminator, tones coal..silver with a thin highlight, and a spider web
// from the nose bridge (ink lines on the lit side, steel hairlines in
// shadow). Around the hood a black coat backfill covers camera background
// between the head and the collar. Hard cel step: shadow is solid black,
// lit areas are printed through the halftone screen. Thin back-light rim on
// up / up-right facing edges, a 1 px ink line elsewhere. Premultiplied output.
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
uniform vec2 uHoodFill;        // backfill growth, backfill down shift (face heights)
uniform float uBackfill;       // 1 = draw the black backfill (noir background), 0 = none (plain room)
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
const float HOOD_SPAN     = 0.12;     // t above the terminator mapped onto coal..silver (full at dot ~0.72)
const float HOOD_HL       = 1.3;      // highlight (nose ridge) above this many spans: paper
const float HOOD_SOFT     = 1.5;      // terminator half-width in fwidth(t) units (~3 px)
const float HOOD_UNION_K  = 0.12;     // smooth-union radius, face heights
const vec2  HOOD_SIDE_DARK = vec2(0.12, 0.3); // the far sides of the head (ellipsoid u.z) turn to shadow
const float HOOD_EXPAND_TOP = 0.12;   // oval expansion over the forehead / crown, face heights
const vec2  HOOD_OUT_TOP  = vec2(0.8, 0.92); // outside the person mask, hood + backfill fade out over this face height (under the brim)
// Sculpted head relief, unit-sphere units (u: x right, y up; eye line u.y ~ 0.22,
// nose tip ~ -0.07, mouth ~ -0.33, chin ~ -0.6).
const float NOSE_TIP_H    = 0.085;    // ridge height at the tip ...
const float NOSE_BRIDGE_H = 0.02;     // ... and at the bridge
const float NOSE_HALF_W   = 0.13;     // ridge half-width
const float MUZZLE        = 0.04;
const float CHEEKBONE     = 0.03;
const float CHEEK_HOLLOW  = 0.02;
const float FRONT_TILT    = 0.6;      // lateral tilt of the front plane per unit u.x
const float CHEEK_TILT    = 0.58;     // lateral tilt of the cheek planes
const float JAW_DOWN      = 0.75;     // normal y under the jaw edge
// Web on the lower face (web units = eye-to-eye distance, origin between the eyes).
const vec2  WEB_ORIGIN    = vec2(0.0, -0.02); // nose bridge just below the goggle bridge
const float WEB_A0        = 3.4033920; // 195 deg
const float WEB_STEP      = 0.2617994; // 15 deg -> 11 spokes to 345 deg
const float WEB_SAG       = 0.07;     // arcs sag toward the origin between spokes
const float WEB_R_MIN     = 0.1;
const float WEB_R_MAX     = 2.8;
const float WEB_HW_PER_UNIT = 0.0065; // lit line half-width, px per web-unit px (~0.8 px at 720p)
const float WEB_ALPHA_LIT = 0.95;     // ink lines through the lit halftone
const float WEB_ALPHA_DARK = 0.35;    // steel hairlines on the black
// Goggles in web units (lens centres at the eye centres): the web starts below them.
const vec2  WEB_LENS_C    = vec2(0.5, 0.1);
const vec2  WEB_LENS_R    = vec2(0.5, 0.48);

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

// Hood coverage at p: x = the hood (the oval expanded outward, less below the
// chin, smoothly unioned with a copy shifted up over the forehead / hair),
// y = the black backfill around it (the hood grown by uHoodFill.x, unioned
// with the expanded oval shifted down toward the shoulders), z = height
// along the face (0 at the chin, 1 at the forehead top).
vec3 hoodCoverage(vec2 p) {
  if (p.x < uHoodBox.x || p.y < uHoodBox.y || p.x > uHoodBox.z || p.y > uHoodBox.w) return vec3(0.0);
  float H = uHoodShape.x;
  vec2 up = uHoodShape.yz;
  float yl = dot(p - uHoodPoly[18], up) / H;              // 0 at the chin (152), 1 at the forehead top
  // Widest at cheek / goggle height, narrower over the crown (stays under the hat).
  float ex = mix(uHoodParams.y, uHoodParams.x, smoothstep(0.0, 0.35, yl));
  ex = mix(ex, HOOD_EXPAND_TOP, smoothstep(0.88, 1.05, yl)) * H;
  float d1 = sdOval(p) - ex;
  float d2 = sdOval(p - up * (uHoodParams.z * H)) - HOOD_EXPAND_TOP * H;
  float d = smin(d1, d2, HOOD_UNION_K * H);
  float d3 = sdOval(p + up * (uHoodFill.y * H)) - uHoodParams.x * H;
  float df = smin(d, d3, HOOD_UNION_K * H) - uHoodFill.x * H;
  // Feathered over the black backfill; a crisp ~1 px edge over the plain room (no soft dark halo).
  float f = mix(1.0, 0.5 * uHoodParams.w * H, uBackfill);
  return vec3(1.0 - smoothstep(-f, f, d), 1.0 - smoothstep(-f, f, df), yl);
}

// Relief height of the sculpted head on the unit sphere (x right, y up).
float headRelief(vec2 q) {
  // Nose ridge from the goggle bridge down to the tip: two flat sides meeting
  // in a rounded ridge, rising toward the tip, dropping sharply under it.
  float nh = mix(NOSE_TIP_H, NOSE_BRIDGE_H, smoothstep(-0.07, 0.2, q.y))
           * smoothstep(-0.15, -0.07, q.y) * (1.0 - smoothstep(0.22, 0.3, q.y));
  float side = sqrt(q.x * q.x + 0.0004) - 0.02;
  float h = nh * (1.0 - smoothstep(0.0, NOSE_HALF_W, side));
  // Muzzle: a lifted dome around the mouth.
  vec2 mq = vec2(q.x / 0.38, (q.y + 0.3) / 0.22);
  float m2 = dot(mq, mq);
  h += MUZZLE * (1.0 - smoothstep(0.0, 1.0, m2));
  return h;
}

// Cheekbone ridge with a hollow below it, across the cheek planes. Only its
// vertical slope is used, so it never turns the cheek away from the key light.
float cheekRelief(vec2 q) {
  float ax = abs(q.x);
  float w = smoothstep(0.22, 0.34, ax) * (1.0 - smoothstep(0.7, 0.85, ax));
  return w * (CHEEKBONE * exp(-pow((q.y - 0.05) / 0.1, 2.0)) - CHEEK_HOLLOW * exp(-pow((q.y + 0.18) / 0.1, 2.0)));
}

// Hood normal (view space): orthographic ray cast into the face ellipsoid,
// flattened into front / cheek planes with a jaw edge, plus the relief
// (headRelief) on the unit sphere (u: x right, y up, z out of the face).
vec3 hoodNormal(vec2 p, out float facing) {
  mat3 rt = transpose(uHoodRot);
  vec3 a = rt * vec3(p - uHoodCenter, 0.0) / uHoodRadii;
  vec3 b = rt * vec3(0.0, 0.0, 1.0) / uHoodRadii;
  float A = dot(b, b), B = dot(a, b), C = dot(a, a) - 1.0;
  float z = (-B + sqrt(max(B * B - A * C, 0.0))) / A;
  vec3 u = normalize(a + b * z);
  facing = u.z;
  float front = smoothstep(0.2, 0.7, u.z);
  vec3 nu = u;

  // Planes: a nearly flat front, a crisp crease into the cheek planes, then the round sides.
  float ax = abs(u.x);
  float stair = mix(FRONT_TILT * ax, CHEEK_TILT, smoothstep(0.22, 0.3, ax));
  stair = mix(stair, ax, smoothstep(0.7, 0.92, ax));
  float face = front * smoothstep(-0.62, -0.5, u.y) * (1.0 - smoothstep(0.15, 0.3, u.y));
  nu.x = mix(nu.x, sign(u.x) * stair, face);
  nu.y = mix(nu.y, max(nu.y, -0.05), face);           // cheek planes stay upright
  // Jaw edge: below a curve from the chin up to the cheeks, the surface turns under.
  float jd = u.y - (-0.56 + 0.35 * u.x * u.x);
  nu.y = mix(nu.y, -JAW_DOWN, smoothstep(0.0, -0.04, jd) * front);

  // Relief gradient (central differences).
  const float E = 0.004;
  vec2 g = vec2(headRelief(u.xy + vec2(E, 0.0)) - headRelief(u.xy - vec2(E, 0.0)),
                headRelief(u.xy + vec2(0.0, E)) - headRelief(u.xy - vec2(0.0, E))
                + cheekRelief(u.xy + vec2(0.0, E)) - cheekRelief(u.xy - vec2(0.0, E))) / (2.0 * E);
  nu -= vec3(g * front * max(u.z, 0.3), 0.0);
  return normalize(uHoodRot * (nu / uHoodRadii));
}

// Antialiased line coverage for a px distance and half-width.
float lineCov(float dpx, float hw) {
  return 1.0 - smoothstep(hw - 0.5, hw + 0.5, dpx);
}

// Face web at p: px distance to the nearest line (radial spokes from the
// nose bridge plus sagging arcs between them), and the fade (x: radius range
// and goggle clip).
vec2 webDist(vec2 p) {
  vec2 d = p - uWeb.xy;
  vec2 ax = uWeb.zw;
  vec2 q = vec2(dot(d, ax), dot(d, vec2(-ax.y, ax.x))) / uWebScale.x;
  q.x /= uWebScale.y;
  // Clip: only below / outside the goggles.
  float e = length((vec2(abs(q.x), q.y) - WEB_LENS_C) / WEB_LENS_R);
  float clip = smoothstep(1.06, 1.14, e) * step(q.y, WEB_LENS_C.y);
  q -= WEB_ORIGIN;
  float r = length(q);
  float range = smoothstep(WEB_R_MIN, WEB_R_MIN + 0.1, r) * (1.0 - smoothstep(WEB_R_MAX - 0.3, WEB_R_MAX, r));
  float dmin = 1e6;
  for (int i = 0; i < 11; i++) {
    float an = WEB_A0 + float(i) * WEB_STEP;
    vec2 dir = vec2(cos(an), sin(an));
    float f = q.x * dir.y - q.y * dir.x;
    float dpx = abs(f) / max(length(vec2(dFdx(f), dFdy(f))), 1e-6);
    dmin = min(dmin, dot(q, dir) > 0.0 ? dpx : 1e6);
  }
  // Arcs across the fan, sagging toward the origin between the spokes.
  float th = atan(q.y, q.x);
  th = th < 0.0 ? th + 6.2831853 : th;
  float ph = (th - WEB_A0) / WEB_STEP;
  float inFan = step(0.0, ph) * step(ph, 10.0);
  float sag = 1.0 - WEB_SAG * sin(3.14159265 * fract(ph));
  for (int k = 0; k < 4; k++) {
    float rk = k == 0 ? 0.55 : (k == 1 ? 0.9 : (k == 2 ? 1.32 : 1.8));
    float f = r - rk * sag;
    float dpx = abs(f) / max(length(vec2(dFdx(f), dFdy(f))), 1e-6);
    dmin = min(dmin, inFan > 0.5 ? dpx : 1e6);
  }
  return vec2(dmin, range * clip);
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

  // --- Mask hood over the whole head: no camera detail, sculpted fabric relief, spider web.
  // Composited at the end over the figure (and outside the person mask), plus a black
  // coat backfill around it so no camera background shows between the head and the collar. ---
  float hood = 0.0;
  float fill = 0.0;
  float hoodY = 0.0;
  vec3 hoodCol = uBlack;
  if (uHoodValid != 0 && px.x >= uHoodBox.x && px.y >= uHoodBox.y && px.x <= uHoodBox.z && px.y <= uHoodBox.w) {
    // Derivatives inside: quads straddling the box edge have zero coverage there.
    vec3 hc = hoodCoverage(px);
    hood = hc.x;
    fill = hc.y;
    hoodY = hc.z;
    float hFacing;
    vec3 hn = hoodNormal(px, hFacing);
    float th = clamp(uLightGain * dot(hn, uLightDir) + HOOD_BIAS, 0.0, 1.0);
    float haa = max(fwidth(th) * HOOD_SOFT, 1e-4);
    // Above the brim the hood is only seen beside the hat crown: keep it in shadow.
    float hlit = smoothstep(uTerminator - haa, uTerminator + haa, th) * (1.0 - smoothstep(0.82, 0.92, hoodY))
               * smoothstep(HOOD_SIDE_DARK.x, HOOD_SIDE_DARK.y, hFacing);
    float hu = clamp((th - uTerminator) / HOOD_SPAN, 0.0, 1.0);
    vec3 hTarget = mix(uCoal, uSilver, hu);
    vec3 hPrinted = htPrint(mix(uBlack, uCoal, hu), mix(uGraphite, uPaper, hu), hTarget.g, px, uCell);
    hoodCol = mix(uBlack, hPrinted, hlit);
    // Thin bright highlight where the surface faces the key light most (nose ridge's lit side).
    float hlT = uTerminator + HOOD_HL * HOOD_SPAN;
    float hl = smoothstep(hlT - haa, hlT + haa, th) * hlit;
    hoodCol = mix(hoodCol, htPrint(uSilver, uWhite, uPaper.g, px, uCell), hl);
    // Web: solid ink lines cutting through the lit halftone, faint steel hairlines on the black.
    vec2 wd = webDist(px);
    float hw = clamp(WEB_HW_PER_UNIT * uWebScale.x, 0.55, 2.0);
    float wLit = lineCov(wd.x, hw) * wd.y;
    float wDark = lineCov(wd.x, 0.6 * hw) * wd.y;
    hoodCol = mix(hoodCol, uBlack, wLit * WEB_ALPHA_LIT * hlit);
    hoodCol = mix(hoodCol, uSteel, wDark * WEB_ALPHA_DARK * (1.0 - hlit));
  }

  // --- Black leather gloves inside the tracked hand regions. ---
  float gloveA = 0.0;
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
      gloveA = glove;
    }
  }
  // Hands in front of the face stay gloves.
  float hoodA = hood * (1.0 - gloveA);
  float outFade = 1.0 - smoothstep(HOOD_OUT_TOP.x, HOOD_OUT_TOP.y, hoodY);
  fill *= outFade * uBackfill;
  float hoodOut = hoodA * outFade; // hood coverage outside the person mask

  if (!seg) {
    outColor = vec4(mix(color, hoodCol, hoodA), 1.0); // full frame, no rim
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
  if (cover <= 0.0 && fill <= 0.0 && hoodOut <= 0.0) {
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

  // Premultiplied figure, black backfill behind it, then the hood on top.
  vec4 res = vec4(color * cover, cover);
  res += (1.0 - res.a) * fill * vec4(uBlack, 1.0);
  res = mix(res, vec4(hoodCol, 1.0), max(hoodA * cover, hoodOut));
  outColor = res;
}
