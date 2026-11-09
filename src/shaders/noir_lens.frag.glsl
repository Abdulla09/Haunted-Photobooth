#version 300 es
precision highp float;

// Spider-Noir goggles, both in one fullscreen pass, premultiplied.
// Lens space (per lens): origin = lens centre (passes/lensMath.ts), x toward
// the OUTER side along the eye line, y up, unit = the lens y radius; x is
// divided by LENS_ASPECT * yaw foreshortening and y by the squint scale, so
// the lens is the unit circle.
// Round lens with a thick solid black frame and a thin grey highlight on
// the frame's upper-left outer edge. The glass is flat matte grey split by
// a diagonal reflection (screen space, ~35 deg): lighter upper-left (paper),
// slightly darker lower-right (silver..paper through a faint halftone), a
// narrow white specular band near the top-left. No glow.
// halftone.glsl is inserted after the header.

uniform vec4 uLensA[2];   // centre px (xy), unit x axis toward the outer side (zw)
uniform vec4 uLensB[2];   // unit y axis (xy), y radius px (z), foreshortening (w)
uniform float uLensH[2];  // squint height scale
uniform float uLensAspect; // x / y radius ratio
uniform float uCell;      // halftone period, output px
uniform vec3 uBlack;
uniform vec3 uSteel;
uniform vec3 uSilver;
uniform vec3 uPaper;
uniform vec3 uWhite;
out vec4 outColor;

// --- Frame (lens units) ---
const float FRAME_WIDTH   = 0.14;           // black frame, fraction of the radius
const float EDGE_HL_WIDTH = 0.035;          // grey highlight on the outer edge of the frame
const vec2  LIGHT_SCREEN  = vec2(-0.6, 0.8); // key light direction on screen (upper left)
// --- Glass ---
const float SPLIT_ANGLE   = 0.6108652;      // 35 deg: the reflection's dividing line
const float SPLIT_OFFSET  = 0.08;           // line shifted toward the lower right (lighter part bigger)
const float SPLIT_SOFT    = 0.035;          // soft-but-defined edge, lens units
const float SPEC_CENTER   = 0.58;           // specular band: distance from the centre line toward upper left
const float SPEC_HALF     = 0.06;
const float DARK_TONE     = 0.69;           // #B0B0B0-ish (silver..paper halftone)

// Premultiplied colour of lens i at pixel px.
vec4 lens(int i, vec2 px) {
  vec4 a = uLensA[i];
  vec4 b = uLensB[i];
  vec2 d = px - a.xy;
  float rad = max(b.z, 1e-3);
  vec2 p = vec2(dot(d, a.zw), dot(d, b.xy)) / rad;
  p.x /= uLensAspect * b.w;
  p.y /= uLensH[i];
  float r = length(p);
  float aa = max(fwidth(r), 1e-4) * 0.75;

  float inLens = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, r);
  float inGlass = 1.0 - smoothstep(1.0 - FRAME_WIDTH - aa, 1.0 - FRAME_WIDTH + aa, r);

  // Screen-space lens coordinates (y up), so the reflection follows the key light.
  vec2 s = d / rad;
  s.x /= uLensAspect * b.w;
  vec2 nrm = vec2(-sin(SPLIT_ANGLE), cos(SPLIT_ANGLE)); // normal of the 35 deg line: toward the upper left
  float side = dot(s, nrm) + SPLIT_OFFSET;
  float light = smoothstep(-SPLIT_SOFT, SPLIT_SOFT, side);
  vec3 darkGlass = htPrint(uSilver, uPaper, DARK_TONE, px, uCell);
  vec3 glass = mix(darkGlass, uPaper, light);
  float spec = 1.0 - smoothstep(SPEC_HALF - SPLIT_SOFT * 0.5, SPEC_HALF + SPLIT_SOFT * 0.5, abs(side - SPEC_CENTER));
  glass = mix(glass, uWhite, spec);

  // Frame: solid black, thin grey highlight on its upper-left outer edge.
  vec2 dir = r > 1e-4 ? normalize(s) : vec2(0.0, 1.0);
  float facing = smoothstep(0.35, 0.85, dot(dir, LIGHT_SCREEN));
  float edge = smoothstep(1.0 - EDGE_HL_WIDTH - aa, 1.0 - EDGE_HL_WIDTH + aa, r);
  vec3 frameCol = mix(uBlack, mix(uSteel, uSilver, facing), edge * facing);

  vec3 col = mix(frameCol, glass, inGlass);
  return vec4(col * inLens, inLens);
}

void main() {
  vec2 px = gl_FragCoord.xy;
  vec4 l0 = lens(0, px);
  vec4 l1 = lens(1, px);
  outColor = l0 + l1 * (1.0 - l0.a);
}
