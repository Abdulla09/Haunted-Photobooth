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
//     ink outline on the silhouette;
//   - the head zone (see the uniforms) hidden, the ink suppressed right
//     outside it, and thin leftover strips (hair) removed.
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
// Body style (stalkerMath.ts figureStyleFor): 1 = a flat silhouette in uSilFill with a thin uSilRim rim on its edge, no posterize / halftone / ink.
uniform int uSilhouette;
uniform vec3 uSilFill;
uniform vec3 uSilRim;
// Head zone (headZone.ts): person pixels inside it become background (hair,
// ears, the back of the head, the neck). Zone space p = (uv * 2 - 1) * (aspect, 1).
// Head: the projected head ellipsoid, inside when d^T E d < 1, d = p - centre,
// E = (exx, exy, eyy); hard (everything hidden) above the chin line ChinA,
// skin-aware below ChinB. A skin-aware band runs just outside the ellipse.
// Neck: a skin-aware tapered capsule from A (top) to B (bottom), radius R.x
// at A, R.y at B, cut below by a rounded crew-neck arc (NECK_LINE), fading
// over Feather inside its boundary. Cm: one centimetre, zone units.
uniform int uHeadOn;
uniform vec2 uHeadCenter;
uniform vec3 uHeadE;
uniform vec2 uChinA;
uniform vec2 uChinB;
uniform int uNeckOn;
uniform vec2 uNeckA;
uniform vec2 uNeckB;
uniform vec2 uNeckR;
uniform float uNeckFeather;
uniform float uNeckCm;
// Neck base (neckBase.ts neckStyleFor): 1 = the neck region is hidden whatever its colour (a mask
// base replaces it), with a contact shadow of strength uBaseShadow on the shirt below the base.
uniform int uNeckHard;
uniform float uBaseShadow;
// Clothing references (clothTone.ts clothSamplePoints): camera uv, x < 0 = unused.
// Under the chin and in the neck, person pixels far from every reference
// colour (dark neck skin in shadow, the inside of the collar) are hidden too.
uniform vec2 uClothPt[CLOTH_REFS];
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
const vec2  SIL_RIM_PX = vec2(0.6, 2.6);   // silhouette rim: full up to .x, gone at .y px inside the edge
// Head zone (keep in sync with HEAD_ZONE in headZone.ts).
const vec2  HEAD_BAND = vec2(1.06, 1.18);  // skin-aware band outside the head ellipse, ellipse radii
const float CROWN = 1.1;                  // hard zone radius toward the top (hair sticking up)
const vec2  CROWN_UP = vec2(0.25, 0.65);   // upward direction cosine where the crown cap blends in
// The neckline arc itself: neck_base.glsl neckLineSd (inserted after the header).
const float NECK_CORNER_CM = 2.5;         // rounding where the neck sides meet the neckline
const vec2  NECK_SHADOW = vec2(0.35, 0.6); // dark pixels count as skin above this (axis fraction)
// Pixel sizes below are at 720 output rows (scaled with the height).
const float SKIN_INSET_PX = 3.0;          // second skin sample, inward from the silhouette
const vec2  SLIVER_PX = vec2(6.0, 14.0);  // person strips thinner than this outside the hard zone vanish
const vec2  INK_GAP_PX = vec2(2.0, 8.0);  // no ink this close outside the hard zone
const vec3  CLOTH_BELOW_CM = vec3(0.4, 0.8, 1.3); // coherence samples down the neck axis (clothTone.ts belowCm)
// skinScore / shadowScore / clothRefs / clothMatch: skin_cloth.glsl (inserted after the header).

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
  float inkEdge = EDGE_ALPHA * smoothstep(EDGE.x, EDGE.y, edge);

  if (!seg) {
    outColor = vec4(mix(col, uInk, inkEdge), 1.0);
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

  // Head zone weights (headZone.ts zoneWeights): hard = hide everything,
  // soft = hide skin, shadowR = dark pixels count as skin.
  vec2 zp = (uv * 2.0 - 1.0) * vec2(aspect, 1.0);
  float pxScale = uResolution.y / 720.0;
  float hard = 0.0, soft = 0.0, shadowR = 0.0, clothR = 0.0, hardNeck = 0.0, baseShadow = 0.0;
  float dzPx = 1e3; // output px outside the hard zone (< 0 inside)
  if (uHeadOn != 0) {
    vec2 d = zp - uHeadCenter;
    float r = sqrt(max(uHeadE.x * d.x * d.x + 2.0 * uHeadE.y * d.x * d.y + uHeadE.z * d.y * d.y, 1e-12));
    // hard-zone radius: r scaled down toward the top (crown cap, headZone.crownScale)
    float rh = r / mix(1.0, CROWN, smoothstep(CROWN_UP.x, CROWN_UP.y, d.y / max(length(d), 1e-9)));
    float gr = max(length(vec2(dFdx(rh), dFdy(rh))), 1e-6);
    float inside = 1.0 - smoothstep(-0.5, 0.5, (rh - 1.0) / gr);
    vec2 cab = uChinB - uChinA;
    float s = clamp(dot(zp - uChinA, cab) / max(dot(cab, cab), 1e-12), 0.0, 1.0);
    hard = inside * (1.0 - s);
    soft = 1.0 - smoothstep(HEAD_BAND.x, HEAD_BAND.y, r);
    shadowR = inside * s;
    clothR = shadowR;
    dzPx = (rh - 1.0) / gr + s * 1e3;
  }
  if (uNeckOn != 0) {
    // headZone.ts neckDistance: capsule sides cut by the neckline arc, corner rounded, feathered inside.
    vec2 ab = uNeckB - uNeckA;
    float len = max(length(ab), 1e-9);
    float tn = dot(zp - uNeckA, ab) / (len * len);
    float ta = clamp(tn, 0.0, 1.0);
    float sdSide = mix(uNeckR.x, uNeckR.y, ta) - length(zp - (uNeckA + ab * ta)); // + inside, zone units
    float sdLine = neckLineSd(zp, uNeckA, uNeckB, uNeckR.y, 0.0);
    float kc = NECK_CORNER_CM * uNeckCm;
    float hc = clamp(0.5 + 0.5 * (sdLine - sdSide) / kc, 0.0, 1.0);
    float sdN = mix(sdLine, sdSide, hc) - kc * hc * (1.0 - hc);
    // The silhouette body keeps the neck (it is black like the mask's neck, so no seam can open there).
    float w = uSilhouette != 0 ? 0.0 : smoothstep(0.0, uNeckFeather, sdN);
    soft = max(soft, w);
    shadowR = max(shadowR, w * (1.0 - smoothstep(NECK_SHADOW.x, NECK_SHADOW.y, tn)));
    clothR = max(clothR, w);
    // A mask base replaces the neck (neckBase.ts): hidden whatever its colour; contact shadow under the base.
    if (uNeckHard != 0) {
      hardNeck = w;
      float sdBase = neckLineSd(zp, uNeckA, uNeckB, uNeckR.y, BASE_SHOULDER);
      baseShadow = uBaseShadow * collarShadow(sdBase, neckLateral(zp, uNeckA, uNeckB, uNeckR.y), uNeckCm);
    }
  }
  float zone = hard;
  if (soft > 0.0 && hardNeck < 0.999) {
    // Skin test on the pixel and a few px inward (the silhouette's edge pixels mix in the room).
    vec2 inward = gLen > 1e-4 ? grad / gLen : vec2(0.0);
    vec3 cIn = videoAt(uv + inward * SKIN_INSET_PX * pxScale * uTexel);
    float skinC = skinScore(c), skinIn = skinScore(cIn);
    float dark = shadowR * min(shadowScore(c), shadowScore(cIn));
    float notCloth = 0.0;
    // Under the chin and in the neck: everything that is not the clothing (clothTone.ts neckHideScore).
    if (clothR > 0.0) {
      vec4 keys[CLOTH_REFS];
      float kw[CLOTH_REFS];
      clothRefs(uVideo, uMask, uClothPt, keys, kw);
      float mC = clothMatch(c, keys, kw), mIn = clothMatch(cIn, keys, kw);
      // Neutral fabric matching the clothing is not skin (warm-lit white falls in the skin box).
      // (Not scaled by clothR: zone = soft * skin would then peak inside the feather as a ring.)
      skinC *= 1.0 - neutralScore(c) * mC;
      skinIn *= 1.0 - neutralScore(cIn) * mIn;
      float match = max(mC, mIn);
      // Spatial coherence: connected to the shirt just below (down the neck axis) -> loose match.
      if (match < 0.99 && uNeckOn != 0) {
        vec2 down = normalize(uNeckB - uNeckA) * uNeckCm / vec2(2.0 * aspect, 2.0); // uv per cm
        float below = 1.0;
        for (int i = 0; i < 3; i++) {
          vec2 ub = uv + down * CLOTH_BELOW_CM[i];
          below = min(below, clothMatch(videoAt(ub), keys, kw) * smoothstep(0.35, 0.65, maskRaw(ub)));
        }
        if (below > 0.0) match = max(match, below * clothMatchScaled(c, keys, kw, CLOTH_LOOSE));
      }
      notCloth = clothR * (1.0 - match);
    }
    float skin = max(max(skinC, skinIn), max(dark, notCloth));
    zone = max(zone, soft * smoothstep(0.15, 0.45, skin));
  }
  zone = max(zone, hardNeck);
  cover *= 1.0 - zone;
  // Slivers left between the hard zone and the silhouette (hair just outside
  // the head ellipse) vanish, and no ink is drawn right outside the hard zone.
  cover *= smoothstep(SLIVER_PX.x, SLIVER_PX.y, (dzPx + max(sd, 0.0)) / pxScale);
  if (cover <= 0.0) {
    outColor = vec4(0.0);
    return;
  }
  if (uSilhouette != 0) {
    float rim = 1.0 - smoothstep(SIL_RIM_PX.x * pxScale, SIL_RIM_PX.y * pxScale, sd);
    outColor = vec4(mix(uSilFill, uSilRim, rim) * cover, cover);
    return;
  }
  // No ink on the soft edge of the skin-aware zone either (the feathered neckline).
  float inkKeep = smoothstep(INK_GAP_PX.x, INK_GAP_PX.y, dzPx / pxScale) * (1.0 - smoothstep(0.05, 0.5, zone));
  col = mix(col, uInk, inkEdge * inkKeep);
  col = mix(col, uInk, clamp(OUTLINE_PX + 0.5 - sd, 0.0, 1.0) * inkKeep);
  col = mix(col, uInk, baseShadow);
  outColor = vec4(col * cover, cover);
}
