#version 300 es
precision highp float;

// Spider-Noir goggle lenses, both in one fullscreen pass, premultiplied.
// Lens space (per lens): origin = midpoint of the eye corners, x toward the
// OUTER corner (so the two lenses mirror each other), y up toward the
// forehead, unit = eye-corner distance; x is divided by the yaw
// foreshortening and y by the squint height scale.
// The shape is a vesica (intersection of two large circles), bent so the
// inner end is pointed and lower, the upper edge flatter and tilted down
// toward the nose (frown), and the outer end blended toward an ellipse.
// Fill: matte white, falling to paper then silver toward the lower inner
// corner, that gradient printed through the halftone screen. Thin ink rim,
// soft white glow outside the rim. halftone.glsl is inserted after the header.

uniform vec4 uLensA[2];   // centre px (xy), unit x axis toward the outer corner (zw)
uniform vec4 uLensB[2];   // unit y axis (xy), eye width px (z), foreshortening (w)
uniform float uLensH[2];  // squint height scale
uniform float uCell;      // halftone period, output px
uniform vec3 uInk;
uniform vec3 uSilver;
uniform vec3 uPaper;
uniform vec3 uWhite;
out vec4 outColor;

// --- Shape (lens units = eye widths) ---
const vec2  LENS_CENTER   = vec2(0.12, 0.10); // toward the outer corner, up
const float HALF_LEN      = 0.95;             // 1.9 long
const float HALF_HEIGHT   = 0.575;            // 1.15 tall
const float INNER_DROP    = 0.15;             // inner tip sits this much lower
const float FROWN_SLOPE   = 0.22;             // upper edge drops by this per unit x toward the nose
const float TOP_FLATTEN   = 0.12;             // upper arc pulled down in the middle (flatter)
const float OUTER_ROUND   = 0.85;             // ellipse blend weight at the outer tip
// Vesica circles: R - D = HALF_HEIGHT, R^2 - D^2 = HALF_LEN^2.
const float VES_R = 0.5 * (HALF_HEIGHT + HALF_LEN * HALF_LEN / HALF_HEIGHT);
const float VES_D = 0.5 * (HALF_LEN * HALF_LEN / HALF_HEIGHT - HALF_HEIGHT);

// --- Fill ---
const vec2  GRAD_DIR   = vec2(-0.7526, -0.6585); // toward the lower inner corner (normalized)
const float GRAD_START = 0.30;                   // pure white up to here (normalized lens coords)
const float GRAD_END   = 1.00;                   // silver at the lower inner extreme

// --- Rim and glow (lens units) ---
const float RIM_WIDTH     = 0.06;  // dark ink rim just outside the white
const float GLOW_ALPHA    = 0.35;  // white glow right outside the rim
const float GLOW_FALLOFF  = 0.25;  // glow reaches zero this far beyond the rim

// Horizontal vesica: tips at (+-HALF_LEN, 0), top / bottom at +-HALF_HEIGHT (iq's exact SDF, axes swapped).
float sdVesica(vec2 p) {
  p = abs(p.yx);
  return ((p.y - HALF_LEN) * VES_D > p.x * HALF_LEN)
    ? length(p - vec2(0.0, HALF_LEN))
    : length(p - vec2(-VES_D, 0.0)) - VES_R;
}

// Cheap ellipse distance (iq), same extents as the vesica.
float sdEllipse(vec2 p) {
  vec2 ab = vec2(HALF_LEN, HALF_HEIGHT);
  float k0 = length(p / ab);
  float k1 = length(p / (ab * ab));
  return k0 * (k0 - 1.0) / max(k1, 1e-5);
}

// Signed distance to the white lens (negative inside), lens units.
// q is relative to LENS_CENTER, x toward the outer corner.
float lensShape(vec2 q) {
  float xn = clamp(q.x / HALF_LEN, -1.0, 1.0);    // -1 inner tip, +1 outer tip
  float inner = clamp(-xn, 0.0, 1.0);
  // Inner end lower: bend the centre line down toward the nose.
  q.y += INNER_DROP * smoothstep(0.0, 1.0, inner);
  // Upper half: flatter, and tilted down toward the nose (frown).
  float top = clamp(q.y / HALF_HEIGHT, 0.0, 1.0);
  q.y += top * (TOP_FLATTEN * (1.0 - xn * xn) * HALF_HEIGHT + FROWN_SLOPE * (-q.x));
  // Outer half fuller and rounded.
  float w = OUTER_ROUND * smoothstep(0.0, 1.0, clamp(xn, 0.0, 1.0));
  return mix(sdVesica(q), sdEllipse(q), w);
}

// Premultiplied colour of lens i at pixel px.
vec4 lens(int i, vec2 px) {
  vec4 a = uLensA[i];
  vec4 b = uLensB[i];
  vec2 d = px - a.xy;
  vec2 p = vec2(dot(d, a.zw), dot(d, b.xy)) / max(b.z, 1e-3);
  p.x /= b.w;
  p.y /= uLensH[i];
  vec2 q = p - LENS_CENTER;
  float sd = lensShape(q);
  float aa = max(fwidth(sd), 1e-4) * 0.75;

  // Fill gradient: white -> paper -> silver toward the lower inner corner, halftone-printed.
  float g = clamp((dot(q / vec2(HALF_LEN, HALF_HEIGHT), GRAD_DIR) - GRAD_START) / (GRAD_END - GRAD_START), 0.0, 1.0);
  float tone = mix(uWhite.g, uSilver.g, g * g);
  vec3 hi = htPrint(uPaper, uWhite, tone, px, uCell);   // between paper and white
  vec3 lo = htPrint(uSilver, uPaper, tone, px, uCell);  // between silver and paper
  vec3 fill = tone >= uPaper.g ? hi : lo;

  float inWhite = 1.0 - smoothstep(-aa, aa, sd);
  float inRim = 1.0 - smoothstep(RIM_WIDTH - aa, RIM_WIDTH + aa, sd);
  vec3 col = mix(uInk, fill, inWhite) * inRim;
  float glowT = 1.0 - clamp((sd - RIM_WIDTH) / GLOW_FALLOFF, 0.0, 1.0);
  float glow = GLOW_ALPHA * glowT * glowT * (1.0 - inRim);
  return vec4(col + uWhite * glow, inRim + glow);
}

void main() {
  vec2 px = gl_FragCoord.xy;
  vec4 l0 = lens(0, px);
  vec4 l1 = lens(1, px);
  outColor = l0 + l1 * (1.0 - l0.a);
}
