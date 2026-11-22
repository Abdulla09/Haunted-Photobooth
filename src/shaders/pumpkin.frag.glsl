#version 300 es
precision highp float;

// Procedural rotting jack-o'-lantern, soft realistic shading (no cel bands,
// no halftone; the shared grade still adds grain and misregistration).
// uPart: 0 wall (shell, interior and jaw: one path driven by the per-vertex
// wall coordinate vUv.y: skin 0..0.5 = half the edge proximity, cut faces
// 0.5..1 = depth through the wall, inner wall 1), 2 stem, 3 pulp strands, 4 seeds.
//   skin: deep burnt orange rind (#B5521A, toward #6E2C0E in the rib grooves
//     through the stored openness), grime, bruised brown-black rot patches
//     with purple-brown rims (sunken, wet), fuzzy grey-white / greenish mould
//     spots (raised, matte), pores and fine scratches as model-space normal
//     perturbation (faded out before they alias), rotten darkening along the
//     cut edges and the jaw crack, dark wet drips running down from the eyes,
//     nose and mouth (uDrip); wrapped diffuse from the key light (upper left),
//     a soft ambient that never goes black, a weak broad waxy-but-dirty
//     specular, sharper glints only where it is wet;
//   cut faces: thick fibrous wet flesh (thin orange rind -> deep orange ->
//     pale yellow -> stringy inner surface), rotting brown at the skin edge,
//     daylight fading with the depth into the cut;
//   inner wall: scraped stringy flesh, black-brown soot over the flame;
//   everything inside is lit by the candle (uCandle, model cm; uFlicker.x
//     brightness, .y sideways sway, .z a per-frame phase; changes on twos):
//     a dim deep orange-red light with a quick distance falloff, thrown in
//     uneven lobes, so the openings stay deep and dark and only glow from inside;
//   pulp / seeds: wet stringy flesh and slimy seeds, backlit by the candle;
//   stem: dried, cracked grey-brown with pale fibres, matte.
// vUv.x = ambient openness. Positions / normals are model space before the
// jaw rotation (vJaw: this fragment's rotation, applied to the view normal).
// Output is premultiplied (opaque).

uniform highp int uPart;
uniform vec3 uLightDir;   // normalized, view space
uniform vec3 uCandle;     // model cm
uniform vec3 uFlicker;    // x: brightness, y: sway -1..1, z: phase 0..1
uniform mat3 uNormalMat;  // model normal -> view normal (face * fit, inverse transpose)
uniform vec4 uDrip[8];    // x, top y, length, half width (model cm)
uniform int uDripCount;
// Stump clip (neck_base.glsl, inserted after the header): the head zone's neck capsule, zone space
// (top A, bottom B, bottom radius Rb, Cm = 1 cm); uNeckOn = 0 without a segmenter (fade out instead).
uniform int uNeckOn;
uniform vec2 uNeckA;
uniform vec2 uNeckB;
uniform float uNeckRb;
uniform float uNeckCm;
uniform vec2 uViewport;
in vec3 vNView;
in vec3 vPosView;
in vec3 vPosModel;
in vec3 vNModel;
in vec2 vUv;
in float vJaw;
out vec4 outColor;

const vec3 RIND = vec3(0.824, 0.400, 0.118);      // #D2661E
const vec3 RIND_DEEP = vec3(0.541, 0.220, 0.071); // #8A3812
const vec3 OCHRE = vec3(0.58, 0.36, 0.13);        // dull scarred patches
const vec3 GRIME = vec3(0.27, 0.15, 0.07);
const vec3 BRUISE_RIM = vec3(0.30, 0.13, 0.07);
const vec3 BRUISE = vec3(0.10, 0.055, 0.03);
const vec3 MOULD_W = vec3(0.70, 0.69, 0.62);
const vec3 MOULD_G = vec3(0.40, 0.46, 0.26);
const vec3 ROT_EDGE = vec3(0.20, 0.09, 0.035);
const vec3 DRIP = vec3(0.09, 0.04, 0.015);
const vec3 SSS = vec3(0.60, 0.16, 0.03);
const vec3 FLESH_O = vec3(0.84, 0.47, 0.13);      // the deep orange layer under the rind
const vec3 FLESH = vec3(0.90, 0.76, 0.42);        // pale yellow flesh
const vec3 FLESH_IN = vec3(0.80, 0.55, 0.25);     // stringy inner surface
const vec3 FLESH_ROT = vec3(0.34, 0.18, 0.07);
const vec3 SOOT = vec3(0.05, 0.03, 0.018);
const vec3 CANDLE = vec3(1.0, 0.30, 0.05);        // deep orange-red
const vec3 CANDLE_HOT = vec3(1.0, 0.52, 0.15);
const vec3 PULP = vec3(0.92, 0.64, 0.30);
const vec3 SEED = vec3(0.93, 0.82, 0.56);
const vec3 STEM_D = vec3(0.38, 0.33, 0.24);
const vec3 STEM_B = vec3(0.55, 0.49, 0.37);
const vec3 STEM_R = vec3(0.70, 0.65, 0.53);
const vec3 STEM_G = vec3(0.21, 0.22, 0.12);
const vec3 KEY_TINT = vec3(1.0, 0.94, 0.84);
const vec3 AMB_TINT = vec3(0.92, 0.82, 0.74);

const vec3 STUMP_D = vec3(0.13, 0.07, 0.035);     // dark rotten flesh of the stump
const vec3 STUMP_F = vec3(0.52, 0.25, 0.08);      // stringy fibres / vine cords
const vec3 MOON = vec3(0.55, 0.66, 0.90);         // cool moonlit rim from behind

const float WRAP = 0.45;
const float KEY = 0.72;
const float AMB_LO = 0.26;
const float AMB_HI = 0.37;
const float MOON_RIM = 0.2;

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

// Model normal after the jaw rotation, to view space.
vec3 toView(vec3 nM) {
  float c = cos(vJaw), s = sin(vJaw);
  vec3 r = vec3(nM.x, c * nM.y - s * nM.z, s * nM.y + c * nM.z);
  return normalize(uNormalMat * r);
}

// Model-space normal perturbed by the gradient of a relief height field.
vec3 perturb(vec3 n, vec3 g) {
  return normalize(n - (g - dot(g, n) * n));
}

// Key light (wrapped, squared) and ambient that never goes black.
vec3 daylight(vec3 n, float ao, float keyK, float ambK) {
  float diff = max((dot(n, uLightDir) + WRAP) / (1.0 + WRAP), 0.0);
  diff *= diff;
  float amb = mix(AMB_LO, AMB_HI, 0.5 + 0.5 * n.y);
  return AMB_TINT * amb * ambK * mix(0.45, 1.0, ao) + KEY_TINT * KEY * keyK * diff * mix(0.45, 1.0, ao);
}

// Rim weight of the moonlight from behind: grazing view angles, more on the upper side.
float moonRim(vec3 n, vec3 v) {
  float f = 1.0 - max(dot(n, v), 0.0);
  return f * f * f * (0.55 + 0.45 * smoothstep(-0.3, 0.6, n.y));
}

// Candle light arriving at model point p with model normal nM; wrap 0 = a
// hard facing term, 1 = almost none (translucent strands).
vec3 candleAt(vec3 p, vec3 nM, float wrap) {
  vec3 c = uCandle + vec3(0.5 * uFlicker.y, 0.25 * abs(uFlicker.y), 0.0);
  vec3 L = c - p;
  float d = length(L);
  vec3 l = L / max(d, 1e-3);
  float facing = clamp((dot(nM, l) + wrap) / (1.0 + wrap), 0.0, 1.0);
  float att = 1.0 / (1.0 + (d / 5.5) * (d / 5.5));
  // the flame throws its light unevenly, in lobes that shift every frame
  float lobes = 0.4 + 0.6 * vnoise(-l * 2.2 + vec3(uFlicker.z * 7.0, 1.3, uFlicker.z * 3.0));
  float I = uFlicker.x * 4.6 * att * facing * lobes;
  return mix(CANDLE, CANDLE_HOT, smoothstep(0.9, 2.0, I)) * I;
}

// Wet drips on the front skin: x = streak, y = the wider faint stain around it.
vec2 drips(vec3 p) {
  float m = 0.0, st = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= uDripCount) break;
    vec4 d = uDrip[i];
    float along = (d.y - p.y) / d.z;
    if (along < -0.15 || along > 1.25) continue;
    float fi = float(i);
    float x0 = d.x + 0.10 * sin(p.y * 2.3 + fi * 1.7) + 0.05 * sin(p.y * 5.1 + fi);
    float wdt = d.w * mix(1.0, 0.45, clamp(along, 0.0, 1.0));
    float dx = abs(p.x - x0);
    float body = (1.0 - smoothstep(wdt * 0.45, wdt, dx)) * (1.0 - smoothstep(0.9, 1.0, along)) * smoothstep(-0.12, 0.0, along);
    float bead = 1.0 - smoothstep(d.w * 0.5, d.w * 0.85, length(vec2(p.x - x0, (p.y - (d.y - d.z)) * 0.8)));
    m = max(m, max(body, bead));
    st = max(st, (1.0 - smoothstep(wdt, wdt * 3.0, dx)) * (1.0 - smoothstep(0.7, 1.1, along)) * smoothstep(-0.12, 0.05, along));
  }
  float front = smoothstep(1.0, 3.0, p.z);
  return vec2(m, st) * front;
}

// Rot fields of the skin: x = bruise core, y = bruise rim, z = mould, w = mould colour mix.
vec4 rot(vec3 p) {
  float b = fbm(p * 0.21 + vec3(3.0, 1.0, 7.0));
  float core = smoothstep(0.7, 0.84, b);
  float rim = smoothstep(0.6, 0.71, b) - core;
  float mpatch = smoothstep(0.56, 0.76, fbm(p * 0.26 + vec3(11.0, 4.0, 2.0)));
  float spots = smoothstep(0.6, 0.76, vnoise(p * 1.4 + 5.0) + 0.3 * (vnoise(p * 6.5) - 0.5));
  float mould = spots * max(mpatch, 0.85 * core);
  return vec4(core, rim, mould, vnoise(p * 0.9 + 17.0));
}

// Fine skin relief, cm (fade: 1 when resolvable, 0 when it would alias).
float skinHeight(vec3 p, float fade, vec4 r) {
  float fib = vnoise(vec3(p.x * 2.4, p.y * 0.22, p.z * 2.4)) + 0.5 * vnoise(vec3(p.x * 5.5, p.y * 0.45, p.z * 5.5) + 3.0);
  float pores = smoothstep(0.62, 0.9, vnoise(p * 4.2));
  float bump = smoothstep(0.55, 0.95, vnoise(p * 1.6 + 7.0));
  float sc = 1.0 - smoothstep(0.0, 0.035, abs(vnoise(vec3(p.x * 1.2, p.y * 4.5, p.z * 1.2) + 2.0) - 0.5));
  float scratches = sc * smoothstep(0.45, 0.7, vnoise(p * 0.5 + 21.0));
  float fuzz = r.z * vnoise(p * 11.0);
  return -0.16 * r.x - 0.05 * r.y + fade * (0.04 * fib + 0.04 * bump - 0.035 * pores - 0.03 * scratches + 0.05 * fuzz);
}

vec3 skinColor(vec3 p, vec3 nM, vec3 v, float ao, float rim, float cmPerPx) {
  float fade = 1.0 - smoothstep(0.06, 0.16, cmPerPx);
  vec4 r = rot(p);
  const float E = 0.03;
  vec4 r0 = r;
  vec3 g = vec3(
    skinHeight(p + vec3(E, 0, 0), fade, r0) - skinHeight(p - vec3(E, 0, 0), fade, r0),
    skinHeight(p + vec3(0, E, 0), fade, r0) - skinHeight(p - vec3(0, E, 0), fade, r0),
    skinHeight(p + vec3(0, 0, E), fade, r0) - skinHeight(p - vec3(0, 0, E), fade, r0)) / (2.0 * E);
  // the bruise / mould relief needs the fields' own gradient (r is constant above)
  vec3 gb = vec3(
    rot(p + vec3(0.25, 0, 0)).x - rot(p - vec3(0.25, 0, 0)).x,
    rot(p + vec3(0, 0.25, 0)).x - rot(p - vec3(0, 0.25, 0)).x,
    rot(p + vec3(0, 0, 0.25)).x - rot(p - vec3(0, 0, 0.25)).x) / 0.5;
  g += -0.16 * gb;
  vec3 n = toView(perturb(nM, g));
  // At the cut edge the openness probes see across the opening: not a groove.
  ao = max(ao, smoothstep(0.75, 0.97, rim));
  float groove = 1.0 - smoothstep(0.35, 0.85, ao);
  vec2 dr = drips(p);

  vec3 albedo = RIND * (0.9 + 0.25 * fbm(p * 0.4));
  albedo = mix(albedo, OCHRE, 0.4 * smoothstep(0.55, 0.8, fbm(p * 0.5 + 9.0)));
  float fib = vnoise(vec3(p.x * 2.4, p.y * 0.22, p.z * 2.4));
  albedo *= 0.9 + 0.16 * mix(0.5, fib, fade);
  albedo = mix(albedo, RIND_DEEP * 0.85, groove * 0.9);
  float grime = 0.2 * smoothstep(-4.0, -11.0, p.y) + 0.18 * groove * fbm(p * 0.8 + 3.0);
  albedo = mix(albedo, GRIME, grime);
  albedo = mix(albedo, BRUISE_RIM, 0.75 * r.y);
  albedo = mix(albedo, BRUISE, 0.82 * r.x);
  float edge = smoothstep(0.6, 1.0, rim) * (0.6 + 0.4 * vnoise(p * 2.0 + 4.0));
  albedo = mix(albedo, ROT_EDGE, 0.65 * edge);
  albedo = mix(albedo, albedo * 0.55 + GRIME * 0.2, 0.7 * dr.y);
  albedo = mix(albedo, DRIP, 0.9 * dr.x);
  float mould = 0.85 * r.z * (0.6 + 0.4 * vnoise(p * 14.0));
  albedo = mix(albedo, mix(MOULD_W, MOULD_G, smoothstep(0.35, 0.7, r.w)), mould);

  float dl = dot(n, uLightDir);
  vec3 col = albedo * daylight(n, ao, 1.0, 1.0);
  // Fake subsurface: a little warmth along the terminator (not on the rot).
  col += SSS * 0.06 * smoothstep(-0.4, 0.1, dl) * (1.0 - smoothstep(0.1, 0.6, dl)) * (1.0 - r.x) * (1.0 - mould);
  // Waxy but dirty: a weak broad sheen; sharp glints only where wet.
  vec3 h = normalize(uLightDir + v);
  float ndh = max(dot(n, h), 0.0);
  float dirt = max(max(grime, r.x), mould);
  float wax = (1.0 - 0.85 * mould) * (1.0 - 0.6 * dirt) * (0.55 + 0.45 * vnoise(p * 1.7 + 8.0));
  float wet = max(max(dr.x, 0.6 * r.x * (1.0 - mould)), 0.5 * edge);
  col += KEY_TINT * ao * (wax * (0.05 * pow(ndh, 12.0) + 0.06 * pow(ndh, 45.0)) + 0.32 * wet * pow(ndh, 70.0));
  // Cool moonlit rim from behind: the silhouette separates from dark backgrounds.
  col += MOON * MOON_RIM * moonRim(n, v) * mix(0.6, 1.0, ao) * (1.0 - 0.5 * mould);
  // The candle leaking onto the skin right at the cut edges.
  float r2 = rim * rim;
  col += CANDLE * uFlicker.x * 0.16 * r2 * r2 * r2;
  return col;
}

// Flesh; t = depth through the wall (0 at the skin on a cut face .. 1 at the inner wall and on it).
vec3 fleshColor(vec3 p, vec3 nM, vec3 v, float ao, float t) {
  vec3 a = mix(RIND * 0.85, FLESH_O, smoothstep(0.0, 0.07, t));
  a = mix(a, FLESH, smoothstep(0.08, 0.32, t));
  a = mix(a, FLESH_IN, smoothstep(0.78, 1.0, t));
  float fib = vnoise(vec3(p.x * 6.0, p.y * 6.0, p.z * 0.7)) * 0.6 + 0.4 * vnoise(vec3(p.x * 13.0, p.y * 13.0, p.z * 1.2));
  a *= 0.74 + 0.4 * fib;
  float rotten = max(0.6 * smoothstep(0.1, 0.0, t), 0.45 * smoothstep(0.62, 0.8, fbm(p * 0.7 + 2.0)));
  a = mix(a, FLESH_ROT, rotten);
  // scraped stringy inner wall, sooted above the flame
  float inner = smoothstep(0.8, 1.0, t);
  a *= mix(1.0, 0.7 + 0.5 * fbm(vec3(p.x * 1.6, p.y * 0.4, p.z * 1.6)), inner);
  vec2 hd = p.xz - uCandle.xz;
  float soot = smoothstep(uCandle.y + 7.0, uCandle.y + 14.0, p.y + 2.0 * exp(-dot(hd, hd) / 30.0)) * (0.65 + 0.35 * fbm(p * 0.5));
  a = mix(a, SOOT, 0.94 * soot * inner);

  vec3 n = toView(nM);
  // daylight reaches into the cut only near the skin
  float ext = pow(1.0 - t, 0.9);
  vec3 col = a * (daylight(n, ao, ext, 0.15 + 0.85 * ext) + candleAt(p, nM, 0.25));
  // a little candle light scattered through the flesh of the wall
  col += a * candleAt(p, nM, 1.0) * 0.2 * smoothstep(0.3, 1.0, t) * (1.0 - soot);
  // wet cut flesh
  vec3 h = normalize(uLightDir + v);
  col += KEY_TINT * 0.22 * pow(max(dot(n, h), 0.0), 40.0) * ext * (1.0 - rotten);
  return col;
}

void main() {
  vec3 p = vPosModel;
  float ao = clamp(vUv.x, 0.0, 1.0);
  float cmPerPx = length(fwidth(p));
  // The hollow is closed: a back face only shows on a tiny fold; shade it as its front.
  vec3 nM = normalize(vNModel) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 v = normalize(-vPosView);

  if (uPart == 5) {
    // Stump: drawn down to just over the collar (neckBase.ts), a slightly fibrous edge.
    float alpha, edge = 0.0;
    if (uNeckOn != 0) {
      vec2 uv = gl_FragCoord.xy / uViewport;
      vec2 zp = (uv * 2.0 - 1.0) * vec2(uViewport.x / uViewport.y, 1.0);
      float sdB = neckLineSd(zp, uNeckA, uNeckB, uNeckRb, BASE_SHOULDER) + BASE_OVERLAP_CM * uNeckCm;
      sdB += 0.35 * uNeckCm * (vnoise(vec3(p.x * 1.6, 0.0, p.z * 1.6)) - 0.5);
      alpha = clamp(0.5 + sdB * uViewport.y * 0.5, 0.0, 1.0);
      edge = 1.0 - smoothstep(0.0, 1.6 * uNeckCm, sdB);
    } else {
      alpha = smoothstep(-19.0, -15.5, p.y);
    }
    if (alpha <= 0.01) discard;
    vec3 n = normalize(vNView);
    float along = clamp(vUv.y, 0.0, 1.0);
    float ang = atan(p.x, p.z + 3.3);
    ang += 0.35 * sin(0.23 * p.y + 0.6) + 0.9 * (fbm(p * 0.25) - 0.5);
    float fib = vnoise(vec3(ang * 7.0 + p.y * 0.2, p.y * 0.3, 0.5));
    float strands = smoothstep(0.45, 0.8, fib) * (0.6 + 0.4 * vnoise(vec3(ang * 19.0, p.y * 0.6, 3.0)));
    vec3 albedo = mix(STUMP_D, STUMP_F, 0.75 * strands) * (0.8 + 0.35 * fbm(p * 0.45));
    albedo = mix(albedo, RIND_DEEP * 0.55, 0.25 * smoothstep(0.55, 0.8, fbm(p * 0.3 + 4.0)));
    // the underside of the pumpkin shades the top; contact darkening at the collar
    float shade = mix(0.45, 1.0, smoothstep(0.05, 0.35, along)) * (1.0 - 0.45 * edge);
    vec3 col = albedo * daylight(n, ao, 0.8, 1.0) * shade;
    vec3 h = normalize(uLightDir + v);
    col += KEY_TINT * 0.18 * pow(max(dot(n, h), 0.0), 50.0) * strands * shade; // wet strings
    col += MOON * MOON_RIM * 0.6 * moonRim(n, v) * shade;
    outColor = vec4(col * alpha, alpha);
    return;
  }
  if (uPart == 2) {
    ao = 0.35 + 0.65 * ao; // the probes see the stem's own deep ridges as crevices
    float fade = 1.0 - smoothstep(0.08, 0.2, cmPerPx);
    vec3 n = toView(nM);
    float stripes = vnoise(vec3(p.x * 4.0, p.y * 0.6, p.z * 4.0)) * mix(0.5, 1.0, fade);
    vec3 albedo = mix(STEM_D, STEM_B, smoothstep(0.25, 0.8, fbm(p * 0.6)) * 0.85 + 0.15 * smoothstep(9.0, 11.5, p.y));
    albedo = mix(albedo, STEM_G, 0.5 * (1.0 - smoothstep(7.5, 9.5, p.y)) * (1.0 - ao));
    albedo = mix(albedo, STEM_R, 0.6 * smoothstep(0.5, 0.85, stripes) * smoothstep(0.4, 0.9, ao));
    albedo *= mix(0.5, 1.0, smoothstep(0.1, 0.5, ao)); // dark dry cracks
    vec3 col = albedo * daylight(n, ao, 1.0, 1.0);
    vec3 h = normalize(uLightDir + v);
    col += KEY_TINT * 0.025 * pow(max(dot(n, h), 0.0), 8.0) * ao; // dry, matte
    col += MOON * MOON_RIM * 0.8 * moonRim(n, v) * ao;
    outColor = vec4(col, 1.0);
    return;
  }
  if (uPart == 3 || uPart == 4) {
    vec3 n = toView(nM);
    vec3 albedo = uPart == 3
      ? PULP * (0.75 + 0.45 * vnoise(p * 5.0))
      : mix(SEED, SEED * 0.6, 0.5 * smoothstep(0.55, 0.8, vnoise(p * 6.0)));
    vec3 col = albedo * (daylight(n, ao, 0.7, 0.8) + candleAt(p, nM, 4.0) * (uPart == 3 ? 1.4 : 1.6));
    vec3 h = normalize(uLightDir + v);
    col += KEY_TINT * (uPart == 3 ? 0.28 : 0.4) * pow(max(dot(n, h), 0.0), 40.0) * mix(0.3, 1.0, ao); // wet, slimy
    outColor = vec4(min(col, vec3(1.0)), 1.0);
    return;
  }

  float w = clamp(vUv.y, 0.0, 1.0);
  float k = smoothstep(0.44, 0.56, w);
  vec3 col = vec3(0.0);
  if (k < 1.0) col = skinColor(p, nM, v, ao, min(2.0 * w, 1.0), cmPerPx);
  if (k > 0.0) col = mix(col, fleshColor(p, nM, v, ao, clamp(2.0 * w - 1.0, 0.0, 1.0)), k);
  outColor = vec4(min(col, vec3(1.0)), 1.0);
}
