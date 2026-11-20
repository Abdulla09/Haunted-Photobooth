#version 300 es
precision highp float;

// Procedural skull, soft realistic bone shading (no cel bands). One key
// light from the upper left (view space), wrapped diffuse, a soft cool
// ambient / fill that never goes black, a weak broad specular (matte,
// slightly waxy bone; teeth a little glossier).
// Albedo per part (uPart: 0 cranium, 1 mandible, 2 upper teeth, 3 lower
// teeth, 4 the dark mouth backing plate, 5 the cervical spine): ivory bone / slightly whiter-yellower enamel, with procedural
// detail in model space (vPosModel, so it sticks to the bone when the jaw
// moves): low-frequency fbm mottling toward a warm grey-yellow, a finer
// value variation and small dark pores (faded out when they would alias).
// Mesh data: vUv.x = ambient openness (crevices dark), vUv.y = recess depth
// (orbits / nasal cavity fade to a deep brown-black toward the back).
// Back faces (only reachable through a gap) are the dark inside.
// The spine's intervertebral discs carry a small recess value (darker).
// The lower spine tucks behind the shirt: where the camera shows a person
// pixel that is not skin and matches the clothing colour (collar, shirt;
// the same clothing test comic_figure.frag.glsl uses to keep the shirt),
// the spine fades out (vSpineT below the upper neck).
// Output is premultiplied (MSAA-resolved and composited premultiplied).

uniform highp int uPart;  // highp: shared with the vertex shader
uniform vec3 uLightDir;   // normalized, view space
in vec3 vNView;
in vec3 vPosView;
in vec3 vPosModel;
in vec2 vUv;
in float vSpineT;
uniform sampler2D uVideo;   // camera, top-row-first, unmirrored
uniform sampler2D uMask;    // person mask, same orientation
uniform vec2 uViewport;     // target size, px
uniform int uOccluder;      // 1 when the mask is valid (segmenter)
// Clothing references (clothTone.ts clothSamplePoints), as in comic_figure.frag.glsl,
// so the spine ends exactly where the figure pass keeps the shirt.
uniform vec2 uClothPt[CLOTH_REFS];
out vec4 outColor;
const vec2 TUCK_T = vec2(0.3, 0.55);   // spine fraction where the shirt starts to cover it
// skinScore / clothRefs / clothMatch: skin_cloth.glsl (inserted after the header).

const vec3 BONE = vec3(0.890, 0.839, 0.737);   // #E3D6BC warm ivory (enough warmth to survive the grade's neutral mute)
const vec3 ENAMEL = vec3(0.929, 0.902, 0.824); // #EDE6D2
const vec3 MOTTLE = vec3(0.725, 0.635, 0.478); // #B9A27A yellow-brown stains
const vec3 PORE = vec3(0.45, 0.35, 0.25);      // pit colour
const vec3 CREVICE = vec3(0.60, 0.40, 0.25);   // occluded crevices darken toward a warm brown
const vec3 DEEP = vec3(0.10, 0.063, 0.04);     // ~#140F0C pushed warm so the grade's navy shadow lift lands on brown-black
const vec3 KEY_TINT = vec3(1.0, 0.95, 0.86);   // warm key
const vec3 FILL_TINT = vec3(1.0, 0.89, 0.77); // warm ambient / fill (bounce off the yellow panel)

const float WRAP = 0.45;        // wrapped diffuse: (d + WRAP) / (1 + WRAP)
const float KEY = 0.86;
const float AMB_LO = 0.40;      // ambient facing down ...
const float AMB_HI = 0.52;      // ... and up
const float AO_POW = 1.6;       // contrast of the stored openness
const vec2 RECESS = vec2(0.02, 0.38); // recess depth: bone above .x, DEEP at .y

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float a = hash31(i), b = hash31(i + vec3(1, 0, 0));
  float c = hash31(i + vec3(0, 1, 0)), d = hash31(i + vec3(1, 1, 0));
  float e = hash31(i + vec3(0, 0, 1)), f1 = hash31(i + vec3(1, 0, 1));
  float g = hash31(i + vec3(0, 1, 1)), h = hash31(i + vec3(1, 1, 1));
  return mix(mix(mix(a, b, u.x), mix(c, d, u.x), u.y), mix(mix(e, f1, u.x), mix(g, h, u.x), u.y), u.z);
}

float fbm(vec3 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec3(1.7, 9.2, 3.1);
    a *= 0.5;
  }
  return s / 0.9375;
}

// Small dark pits at `freq` cells per cm; faded out where a cell gets near pixel size.
float pores(vec3 p, float freq, float cellsPerPx) {
  float fade = 1.0 - smoothstep(0.25, 0.6, cellsPerPx * freq);
  return smoothstep(0.80, 0.93, vnoise(p * freq)) * fade;
}

void main() {
  if (uPart == 4) {
    outColor = vec4(DEEP, 1.0); // mouth backing
    return;
  }
  float alpha = 1.0;
  if (uPart == 5 && uOccluder != 0) {
    vec2 uv = gl_FragCoord.xy / uViewport;
    vec2 vuv = vec2(1.0 - uv.x, 1.0 - uv.y);
    vec3 c = texture(uVideo, vuv).rgb;
    vec4 keys[CLOTH_REFS];
    float kw[CLOTH_REFS];
    clothRefs(uVideo, uMask, uClothPt, keys, kw);
    float nRefs = 0.0;
    for (int i = 0; i < CLOTH_REFS; i++) nRefs += kw[i];
    // Without references (shirt out of frame) any non-skin person pixel counts as the shirt.
    float cloth = nRefs > 0.5 ? clothMatch(c, keys, kw) : 1.0;
    // Neutral fabric matching the clothing is not skin (warm-lit white; clothTone.ts neckHideScore).
    float skinC = skinScore(c) * (1.0 - neutralScore(c) * cloth);
    float shirt = smoothstep(0.35, 0.65, texture(uMask, vuv).r) * cloth * (1.0 - smoothstep(0.25, 0.6, skinC));
    alpha = 1.0 - shirt * smoothstep(TUCK_T.x, TUCK_T.y, vSpineT);
    if (alpha <= 0.01) discard;
  }
  vec3 p = vPosModel;
  bool teeth = uPart == 2 || uPart == 3;
  float cmPerPx = length(fwidth(p));

  // Albedo.
  vec3 albedo = teeth ? ENAMEL : BONE;
  float m = fbm(p * 0.42);
  albedo = mix(albedo, MOTTLE, smoothstep(0.42, 0.78, m) * (teeth ? 0.35 : 0.6));
  albedo *= 0.93 + 0.12 * fbm(p * 1.7 + 4.0);
  float pit = teeth ? 0.0 : max(pores(p, 9.0, cmPerPx), 0.5 * pores(p + 11.0, 5.0, cmPerPx));
  albedo = mix(albedo, PORE, 0.4 * pit);

  // Cavity and recess from the mesh.
  float ao = pow(clamp(vUv.x, 0.0, 1.0), AO_POW);
  float deep = smoothstep(RECESS.x, RECESS.y, vUv.y);

  vec3 n = normalize(vNView);
  if (!gl_FrontFacing) {
    outColor = vec4(DEEP * alpha, alpha); // the inside of the bone, seen through a gap
    return;
  }
  vec3 v = normalize(-vPosView);
  float d = dot(n, uLightDir);
  float diff = max((d + WRAP) / (1.0 + WRAP), 0.0);
  diff *= diff;
  float amb = mix(AMB_LO, AMB_HI, 0.5 + 0.5 * n.y);
  vec3 light = FILL_TINT * amb * mix(0.35, 1.0, ao) + KEY_TINT * KEY * diff * mix(0.55, 1.0, ao);
  vec3 col = albedo * light * mix(CREVICE, vec3(1.0), smoothstep(0.0, 0.55, ao));
  // Waxy warmth along the terminator (a hint of subsurface scattering).
  col += albedo * vec3(0.07, 0.035, 0.0) * smoothstep(-0.35, 0.1, d) * (1.0 - smoothstep(0.1, 0.55, d));
  // Weak broad specular, none in the cavities.
  vec3 h = normalize(uLightDir + v);
  float sp = teeth ? 0.13 * pow(max(dot(n, h), 0.0), 28.0) : 0.035 * pow(max(dot(n, h), 0.0), 10.0);
  col += KEY_TINT * sp * ao * (1.0 - pit) * (1.0 - deep);
  // Orbits and nasal cavity: deep brown-black toward the back.
  col = mix(col, DEEP, deep);
  outColor = vec4(col * alpha, alpha);
}
