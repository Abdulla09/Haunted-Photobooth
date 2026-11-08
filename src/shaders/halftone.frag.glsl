#version 300 es
precision highp float;

// Monster_Mode background: a dark posterized room with a 45-degree halftone
// dot screen on top, darkened toward the edges so the person stays the hero.
// Video taps per pixel: 5 (underlayer blur) + 4 (cell luminance) = 9.

uniform sampler2D uVideo;
uniform vec2 uResolution;
uniform vec3 uPaper;    // midnight
uniform vec3 uIndigo;
uniform vec3 uViolet;
uniform vec3 uLavender;
in vec2 vUv;
out vec4 outColor;

const float CELL = 9.0;            // dot cell size in pixels
const float MAX_RADIUS = 0.68;     // fraction of CELL; > 0.5 lets dots merge
const float SIN45 = 0.70710678;
const float COS45 = 0.70710678;
const float BLUR = 3.0;            // underlayer blur tap offset in pixels
const float VIGNETTE = 0.55;       // corner darkening amount
const float LAVENDER_CAP = 0.75;   // brightest dots reduced toward midnight

float lumaAt(vec2 px) {
  // Mirrored video, flipped Y for GL orientation (same as feed.frag.glsl).
  vec2 uv = px / uResolution;
  vec3 c = texture(uVideo, vec2(1.0 - uv.x, 1.0 - uv.y)).rgb;
  return dot(c, vec3(0.299, 0.587, 0.114));
}

// Fixed contrast stretch: lift the typical webcam range, then an S-curve so
// mid-tones land in the middle of the output range.
float contrastCurve(float l) {
  float s = clamp((l - 0.08) / 0.72, 0.0, 1.0);
  return s * s * (3.0 - 2.0 * s);
}

void main() {
  vec2 p = vUv * uResolution;

  // --- Underlayer: blurred, posterized room in 4 dark flat tones. ---
  float u = 0.2 * (lumaAt(p)
                 + lumaAt(p + vec2( BLUR,  BLUR)) + lumaAt(p + vec2(-BLUR,  BLUR))
                 + lumaAt(p + vec2( BLUR, -BLUR)) + lumaAt(p + vec2(-BLUR, -BLUR)));
  u = contrastCurve(u);
  vec3 under;
  if (u < 0.25) {
    under = uPaper;
  } else if (u < 0.5) {
    under = mix(uPaper, uIndigo, 0.6);
  } else if (u < 0.75) {
    under = uIndigo;
  } else {
    under = mix(uIndigo, uViolet, 0.5);
  }

  // --- Dots: 45-degree rotated grid, size and colour from cell luminance. ---
  mat2 rot = mat2(COS45, -SIN45, SIN45, COS45); // rotate by +45 deg (column-major)
  mat2 inv = mat2(COS45, SIN45, -SIN45, COS45); // inverse rotation
  vec2 q = rot * p;
  vec2 cellCenterQ = (floor(q / CELL) + 0.5) * CELL;
  vec2 centerPx = inv * cellCenterQ;

  float o = CELL * 0.25;
  float l = 0.25 * (lumaAt(centerPx + vec2(o, 0.0)) + lumaAt(centerPx + vec2(-o, 0.0))
                  + lumaAt(centerPx + vec2(0.0, o)) + lumaAt(centerPx + vec2(0.0, -o)));
  float c = contrastCurve(l);

  float radius = MAX_RADIUS * CELL * c;
  float d = length(q - cellCenterQ);
  // ~1 px anti-aliased edge; fade out sub-pixel dots so dark areas stay clean.
  float dotMask = (1.0 - smoothstep(radius - 0.5, radius + 0.5, d)) * clamp(radius, 0.0, 1.0);

  // Flat colours by threshold: indigo dark, violet mid, capped lavender only
  // in the very brightest cells.
  vec3 dotColor;
  if (c < 0.4) {
    dotColor = uIndigo;
  } else if (c < 0.82) {
    dotColor = uViolet;
  } else {
    dotColor = mix(uPaper, uLavender, LAVENDER_CAP);
  }

  vec3 col = mix(under, dotColor, dotMask);

  // --- Vignette: aspect-corrected, corners reach r = 1. ---
  vec2 e = (vUv - 0.5) * 2.0;
  vec2 aspect = vec2(uResolution.x / uResolution.y, 1.0);
  float r = length(e * aspect) / length(aspect);
  float vig = 1.0 - VIGNETTE * smoothstep(0.3, 1.0, r);
  col = mix(uPaper, col, vig);

  outColor = vec4(col, 1.0);
}
