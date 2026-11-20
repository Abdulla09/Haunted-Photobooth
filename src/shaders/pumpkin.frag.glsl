#version 300 es
precision highp float;

// Procedural jack-o'-lantern, soft realistic shading (no cel bands, no
// halftone; the shared grade still adds grain and misregistration).
// uPart: 0 shell (outer skin), 1 interior (inner wall + cut faces), 2 stem.
// Shell and interior share one shading path driven by the per-vertex wall
// coordinate vUv.y (skin 0..0.5 = half the rim glow, cut faces 0.5..1 =
// depth through the wall, inner wall 1), so the knife edge blends smoothly:
//   skin: red-orange rind (#D9531A, grooves toward #8A2A0C through the
//     stored openness), fbm blotches, fine vertical fibre striations and
//     small bumps as normal perturbation in model space (faded out before
//     they alias), wrapped diffuse from the key light (upper left), a soft
//     warm ambient that never goes black, a fake subsurface warmth on the
//     terminator and in the grooves, a waxy specular on the rib tops, and the
//     candle glow bleeding onto the skin around the openings;
//   flesh: lit by the flickering candle (uCandle, model cm; uFlicker.x
//     brightness, .y sideways sway, changing on twos) with a distance falloff
//     and a hot core low by the flame, through a smooth ember -> orange ->
//     yellow -> pale-yellow ramp; the cut faces glow through (translucent
//     flesh) and take some key light toward the skin side;
//   stem: dark brown-green, fibrous stripes, dry and matte.
// vUv.x = ambient openness (crevices / grooves darker). Output is premultiplied (opaque).

uniform highp int uPart;
uniform vec3 uLightDir;   // normalized, view space
uniform vec3 uCandle;     // model cm
uniform vec2 uFlicker;    // x: brightness (~0.8-1.1), y: sway -1..1
uniform mat3 uNormalMat;  // model normal -> view normal (face * fit, inverse transpose)
in vec3 vNView;
in vec3 vPosView;
in vec3 vPosModel;
in vec3 vNModel;
in vec2 vUv;
out vec4 outColor;

const vec3 RIND = vec3(0.851, 0.325, 0.102);      // #D9531A
const vec3 RIND_HI = vec3(0.91, 0.46, 0.16);      // yellower patches
const vec3 RIND_LO = vec3(0.70, 0.22, 0.07);      // redder blotches
const vec3 GROOVE = vec3(0.541, 0.165, 0.047);    // #8A2A0C
const vec3 SSS = vec3(0.85, 0.22, 0.04);          // red-orange transmission
const vec3 GLOW = vec3(1.0, 0.58, 0.16);          // candle light on the skin
const vec3 FLESH_CUT = vec3(1.0, 0.62, 0.26);     // cut faces under the key light
const vec3 EMBER = vec3(0.32, 0.07, 0.01);        // candle ramp: dim
const vec3 FL_ORANGE = vec3(0.90, 0.36, 0.04);
const vec3 FL_YELLOW = vec3(1.0, 0.66, 0.10);
const vec3 FL_HOT = vec3(1.0, 0.90, 0.48);        // by the flame
const vec3 STEM_D = vec3(0.25, 0.23, 0.12);       // dark olive
const vec3 STEM_B = vec3(0.34, 0.27, 0.15);       // dry brown
const vec3 STEM_R = vec3(0.50, 0.44, 0.30);       // dry ridge fibres
const vec3 KEY_TINT = vec3(1.0, 0.94, 0.84);
const vec3 AMB_TINT = vec3(0.92, 0.80, 0.72);

const float WRAP = 0.45;
const float KEY = 0.62;
const float AMB_LO = 0.20;
const float AMB_HI = 0.30;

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

// Fine relief, cm: vertical fibres (noise stretched along y), small bumps.
// fade: 1 when resolvable, 0 when the detail would alias.
float rindRelief(vec3 p, float fade) {
  float fib = vnoise(vec3(p.x * 2.4, p.y * 0.22, p.z * 2.4)) + 0.5 * vnoise(vec3(p.x * 5.5, p.y * 0.45, p.z * 5.5) + 3.0);
  float bump = smoothstep(0.55, 0.95, vnoise(p * 1.6 + 7.0));
  return fade * (0.05 * fib + 0.05 * bump);
}

float stemRelief(vec3 p, float fade) {
  return fade * 0.07 * (vnoise(vec3(p.x * 4.0, p.y * 0.5, p.z * 4.0)) + 0.5 * vnoise(p * 3.0 + 5.0));
}

// Candle-lit flesh by light amount: a smooth warm ramp (deep ember -> orange
// -> yellow-orange -> hot pale yellow), saturated so the grade keeps it warm.
vec3 candleRamp(float I) {
  vec3 c = mix(EMBER, FL_ORANGE, smoothstep(0.0, 0.6, I));
  c = mix(c, FL_YELLOW, smoothstep(0.45, 1.15, I));
  return mix(c, FL_HOT, smoothstep(1.05, 1.9, I));
}

// Model-space normal perturbed by the gradient of a relief height field.
vec3 perturb(vec3 n, vec3 g) {
  return normalize(n - (g - dot(g, n) * n));
}

// Outer rind; rim = candle glow proximity 0..1 (1 at the edge of an opening).
vec3 skinColor(vec3 p, vec3 nM, vec3 v, float ao, float rim, float cmPerPx, float flick) {
  float fade = 1.0 - smoothstep(0.07, 0.18, cmPerPx);
  const float E = 0.03;
  vec3 g = vec3(
    rindRelief(p + vec3(E, 0, 0), fade) - rindRelief(p - vec3(E, 0, 0), fade),
    rindRelief(p + vec3(0, E, 0), fade) - rindRelief(p - vec3(0, E, 0), fade),
    rindRelief(p + vec3(0, 0, E), fade) - rindRelief(p - vec3(0, 0, E), fade)) / (2.0 * E);
  vec3 n = normalize(uNormalMat * perturb(nM, g));
  // At the cut edge the openness probes see across the opening: not a groove.
  ao = max(ao, smoothstep(0.75, 0.97, rim));
  float groove = 1.0 - smoothstep(0.35, 0.85, ao);

  vec3 albedo = RIND;
  float bl = fbm(p * 0.33 + 2.0);
  albedo = mix(albedo, RIND_LO, smoothstep(0.5, 0.8, bl) * 0.7);
  albedo = mix(albedo, RIND_HI, smoothstep(0.45, 0.15, bl) * 0.5);
  float fib = vnoise(vec3(p.x * 2.4, p.y * 0.22, p.z * 2.4));
  albedo *= 0.88 + 0.2 * mix(0.5, fib, fade);
  albedo = mix(albedo, GROOVE, groove * 0.85);

  float dl = dot(n, uLightDir);
  float diff = max((dl + WRAP) / (1.0 + WRAP), 0.0);
  diff *= diff;
  float amb = mix(AMB_LO, AMB_HI, 0.5 + 0.5 * n.y);
  vec3 light = AMB_TINT * amb * mix(0.45, 1.0, ao) + KEY_TINT * KEY * diff * mix(0.45, 1.0, ao);
  vec3 col = albedo * light;
  // Fake subsurface: warmth along the terminator and in the grooves.
  col += SSS * 0.10 * smoothstep(-0.4, 0.1, dl) * (1.0 - smoothstep(0.1, 0.6, dl));
  col += SSS * 0.06 * groove;
  // Waxy specular: tighter on the open rib tops, a broad sheen, a little Fresnel.
  vec3 h = normalize(uLightDir + v);
  float ndh = max(dot(n, h), 0.0);
  float top = smoothstep(0.6, 0.95, ao);
  col += KEY_TINT * (0.20 * pow(ndh, 60.0) * top + 0.04 * pow(ndh, 10.0) * ao);
  col += AMB_TINT * 0.05 * pow(1.0 - max(dot(n, v), 0.0), 4.0) * ao;
  // Candle glow bleeding through the rind around the openings.
  float r2 = rim * rim;
  col += GLOW * flick * (0.7 * r2 * r2 * r2 + 0.12 * r2);
  return col;
}

// Flesh lit by the candle; t = depth through the wall (0 at the skin on a cut
// face .. 1 at the inner wall and on the inner wall itself).
vec3 fleshColor(vec3 p, vec3 nM, float ao, float t, float flick) {
  vec3 c = uCandle + vec3(0.4 * uFlicker.y, 0.0, 0.0);
  vec3 L = c - p;
  float d = length(L);
  float facing = max(dot(nM, L / max(d, 1e-3)), 0.0);
  float near = 1.0 / (1.0 + (d / 7.0) * (d / 7.0));
  float I = flick * (0.22 + (0.35 + 1.9 * facing) * near);
  I *= mix(0.6, 1.0, ao);
  float fl = 0.9 + 0.2 * fbm(vec3(p.x * 1.2, p.y * 0.5, p.z * 1.2)); // stringy flesh
  vec3 n = normalize(uNormalMat * nM);
  float diff = max((dot(n, uLightDir) + WRAP) / (1.0 + WRAP), 0.0);
  // Thin translucent flesh: the candle light scattered through it keeps the
  // whole cut glowing (and matches the rim glow on the skin at the edge).
  float Ic = max(I * mix(0.7, 1.3, t), mix(0.82, 0.0, t) * flick);
  return candleRamp(Ic) * fl + FLESH_CUT * (0.06 + 0.22 * diff * diff) * (1.0 - t);
}

void main() {
  vec3 p = vPosModel;
  float ao = clamp(vUv.x, 0.0, 1.0);
  float cmPerPx = length(fwidth(p));
  // The hollow is closed: a back face only shows on a tiny fold; shade it as its front.
  vec3 nM = normalize(vNModel) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 v = normalize(-vPosView);
  float flick = uFlicker.x;

  if (uPart == 2) {
    float fade = 1.0 - smoothstep(0.08, 0.2, cmPerPx);
    const float E = 0.04;
    vec3 g = vec3(
      stemRelief(p + vec3(E, 0, 0), fade) - stemRelief(p - vec3(E, 0, 0), fade),
      stemRelief(p + vec3(0, E, 0), fade) - stemRelief(p - vec3(0, E, 0), fade),
      stemRelief(p + vec3(0, 0, E), fade) - stemRelief(p - vec3(0, 0, E), fade)) / (2.0 * E);
    vec3 n = normalize(uNormalMat * perturb(nM, g));
    float stripes = vnoise(vec3(p.x * 4.0, p.y * 0.5, p.z * 4.0));
    vec3 albedo = mix(STEM_D, STEM_B, smoothstep(0.3, 0.8, fbm(p * 0.6)) * 0.8 + 0.2 * smoothstep(11.0, 13.5, p.y));
    albedo = mix(albedo, STEM_R, 0.55 * smoothstep(0.55, 0.9, stripes) * smoothstep(0.4, 0.9, ao));
    float dl = dot(n, uLightDir);
    float diff = max((dl + WRAP) / (1.0 + WRAP), 0.0);
    diff *= diff;
    float amb = mix(AMB_LO, AMB_HI, 0.5 + 0.5 * n.y);
    vec3 light = AMB_TINT * amb * mix(0.4, 1.0, ao) + KEY_TINT * KEY * diff * mix(0.5, 1.0, ao);
    vec3 col = albedo * light;
    vec3 h = normalize(uLightDir + v);
    col += KEY_TINT * 0.03 * pow(max(dot(n, h), 0.0), 8.0) * ao; // dry, matte
    outColor = vec4(col, 1.0);
    return;
  }

  // Shell and interior share one per-vertex wall coordinate (vUv.y), so the
  // skin / cut boundary blends smoothly across the triangles that straddle it:
  // 0..0.5 skin (rim glow 0..1), 0.5..1 cut face (depth 0..1), 1 inner wall.
  float w = clamp(vUv.y, 0.0, 1.0);
  float k = smoothstep(0.44, 0.56, w);
  vec3 col = vec3(0.0);
  if (k < 1.0) col = skinColor(p, nM, v, ao, min(2.0 * w, 1.0), cmPerPx, flick);
  if (k > 0.0) col = mix(col, fleshColor(p, nM, ao, clamp(2.0 * w - 1.0, 0.0, 1.0), flick), k);
  outColor = vec4(min(col, vec3(1.0)), 1.0);
}
