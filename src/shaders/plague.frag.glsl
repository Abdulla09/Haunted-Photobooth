#version 300 es
precision highp float;

// Procedural plague doctor mask, soft realistic shading (no cel bands, no
// halftone; the shared grade still adds grain and misregistration).
// uPart: 0 leather (hood, face piece, beak), 1 metal (lens cups, rims,
//   rivets), 2 glass (the lenses).
//   leather: near-black charcoal (#1B1A1A .. #2E2B29) with a subtle warm /
//     cool drift; pebble grain and fine pores as normal perturbation in model
//     space (faded out before they alias), soft low-frequency creases; wrapped
//     diffuse from the key light (upper left), an ambient that never goes
//     black, a semi-gloss specular (broad lobe + softer sheen + Fresnel rim)
//     dulled in the pores; panel seams from the seam block (vSeam: across cm,
//     along cm, seam id): butted seams get a raised welt with a centre crease and
//     a row of light grey saddle-stitch dashes on each side, the face piece's
//     lapped edge one row just inside it; welts and the cut edge (vUv.y) are
//     rubbed lighter; a row of punched holes (uHoles);
//   metal: blackened bronze, a dim environment reflection, a soft highlight,
//     rubbed lighter on the rivets (vUv.y = 1) and the open rim edges;
//   glass: opaque, near black, a curved environment reflection (sky / horizon
//     / ground gradient seen in the dome) with a Fresnel rise and a sharp
//     highlight of the key light; vUv.y = radial distance from the lens centre.
// vUv.x = ambient openness (crevices darker). Output is premultiplied (opaque).

uniform highp int uPart;
uniform vec3 uLightDir;   // normalized, view space
uniform mat3 uNormalMat;  // model normal -> view normal (face * fit, inverse transpose)
uniform vec3 uHoles[12];  // punched hole centres, model cm
uniform int uHoleCount;
uniform float uHoleR;     // cm
uniform float uSeamIds;   // seam id = vSeam.z * uSeamIds (0 lapped edge, 1.. butted, uSeamIds none)
in vec3 vNView;
in vec3 vPosView;
in vec3 vPosModel;
in vec3 vNModel;
in vec2 vUv;
in vec3 vSeam;
out vec4 outColor;

const vec3 LE_COOL = vec3(0.106, 0.102, 0.106);   // #1B1A1B
const vec3 LE_WARM = vec3(0.180, 0.169, 0.161);   // #2E2B29
const vec3 LE_WORN = vec3(0.300, 0.285, 0.270);   // rubbed edges
const vec3 LE_INSIDE = vec3(0.045, 0.040, 0.038);
const vec3 THREAD = vec3(0.50, 0.49, 0.47);       // light grey linen
const vec3 HOLE = vec3(0.012, 0.011, 0.011);
const vec3 MT_BASE = vec3(0.13, 0.115, 0.10);     // blackened bronze
const vec3 MT_SPEC = vec3(0.78, 0.68, 0.55);
const vec3 MT_WORN = vec3(0.36, 0.30, 0.23);
const vec3 GL_BASE = vec3(0.012, 0.014, 0.016);
const vec3 KEY_TINT = vec3(1.0, 0.96, 0.90);
const vec3 AMB_TINT = vec3(0.80, 0.82, 0.88);

const float WRAP = 0.35;
const float KEY = 0.95;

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
  for (int i = 0; i < 3; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec3(1.7, 9.2, 3.1);
    a *= 0.5;
  }
  return s / 0.875;
}

// Leather relief, cm: soft creases (always resolvable), pebble grain and
// pores (faded by fine: 1 when resolvable, 0 when they would alias).
float leatherRelief(vec3 p, vec2 fine) {
  float crease = vnoise(vec3(p.x * 0.55, p.y * 1.3, p.z * 0.55) + 4.0);
  crease = 0.05 * (1.0 - abs(2.0 * crease - 1.0));
  float pebble = vnoise(p * 6.5);
  float pore = smoothstep(0.62, 0.9, vnoise(p * 15.0 + 2.0));
  return crease + fine.x * 0.010 * pebble - fine.y * 0.006 * pore;
}

// Model-space normal perturbed by the gradient of a relief height field.
vec3 perturb(vec3 n, vec3 g) {
  return normalize(n - (g - dot(g, n) * n));
}

// Sky / horizon / ground environment seen in a reflection (view space, y up).
vec3 envGrad(vec3 r) {
  vec3 sky = vec3(0.62, 0.66, 0.72), hor = vec3(0.34, 0.33, 0.32), gnd = vec3(0.05, 0.045, 0.04);
  vec3 c = mix(gnd, hor, smoothstep(-0.5, 0.1, r.y));
  c = mix(c, sky, smoothstep(0.0, 0.7, r.y));
  // a soft bright window toward the key light
  c += vec3(0.5, 0.48, 0.45) * smoothstep(0.75, 0.97, dot(r, uLightDir));
  return c;
}

void main() {
  vec3 p = vPosModel;
  float ao = clamp(vUv.x, 0.0, 1.0);
  vec3 v = normalize(-vPosView);
  if (!gl_FrontFacing) {
    // The inside of the hood (seen at the neck opening).
    outColor = vec4(LE_INSIDE, 1.0);
    return;
  }
  vec3 nM = normalize(vNModel);
  float cmPerPx = length(fwidth(p));

  if (uPart == 2) {
    vec3 n = normalize(vNView);
    float ndv = max(dot(n, v), 0.0);
    float fr = 0.05 + 0.95 * pow(1.0 - ndv, 5.0);
    vec3 r = reflect(-v, n);
    float edge = smoothstep(0.75, 1.0, clamp(vUv.y, 0.0, 1.0)); // shadowed by the rim lip
    vec3 col = GL_BASE + envGrad(r) * mix(0.26, 0.9, fr) * mix(1.0, 0.35, edge);
    vec3 h = normalize(uLightDir + v);
    float ndh = max(dot(n, h), 0.0);
    col += KEY_TINT * (1.6 * pow(ndh, 900.0) + 0.12 * pow(ndh, 80.0)) * (1.0 - edge);
    outColor = vec4(min(col, vec3(1.0)), 1.0);
    return;
  }

  if (uPart == 1) {
    // Blackened bronze: a faint patina mottling as relief and tint.
    float fade = 1.0 - smoothstep(0.05, 0.14, cmPerPx);
    float mot = fbm(p * 2.2);
    const float E = 0.03;
    vec3 g = fade * 0.004 * vec3(
      vnoise((p + vec3(E, 0, 0)) * 9.0) - vnoise((p - vec3(E, 0, 0)) * 9.0),
      vnoise((p + vec3(0, E, 0)) * 9.0) - vnoise((p - vec3(0, E, 0)) * 9.0),
      vnoise((p + vec3(0, 0, E)) * 9.0) - vnoise((p - vec3(0, 0, E)) * 9.0)) / (2.0 * E);
    vec3 n = normalize(uNormalMat * perturb(nM, g));
    float rivet = clamp(vUv.y, 0.0, 1.0);
    float worn = max(rivet, smoothstep(0.82, 0.98, ao) * 0.6) * (0.6 + 0.4 * mot);
    vec3 base = mix(MT_BASE * (0.85 + 0.3 * mot), MT_WORN, worn * 0.55);
    float dl = dot(n, uLightDir);
    float diff = max((dl + WRAP) / (1.0 + WRAP), 0.0);
    float amb = mix(0.30, 0.42, 0.5 + 0.5 * n.y);
    vec3 col = base * (AMB_TINT * amb + KEY_TINT * KEY * diff * diff) * mix(0.4, 1.0, ao);
    vec3 r = reflect(-v, n);
    float ndv = max(dot(n, v), 0.0);
    col += envGrad(r) * MT_SPEC * (0.10 + 0.25 * pow(1.0 - ndv, 3.0)) * ao;
    vec3 h = normalize(uLightDir + v);
    float ndh = max(dot(n, h), 0.0);
    col += MT_SPEC * (0.55 * pow(ndh, 70.0) + 0.10 * pow(ndh, 12.0)) * mix(0.5, 1.0, worn) * ao;
    outColor = vec4(min(col, vec3(1.0)), 1.0);
    return;
  }

  // ---------------------------------------------------------------- leather
  vec2 fine = vec2(1.0 - smoothstep(0.06, 0.15, cmPerPx), 1.0 - smoothstep(0.025, 0.07, cmPerPx));
  const float E = 0.02;
  vec3 g = vec3(
    leatherRelief(p + vec3(E, 0, 0), fine) - leatherRelief(p - vec3(E, 0, 0), fine),
    leatherRelief(p + vec3(0, E, 0), fine) - leatherRelief(p - vec3(0, E, 0), fine),
    leatherRelief(p + vec3(0, 0, E), fine) - leatherRelief(p - vec3(0, 0, E), fine)) / (2.0 * E);

  // Seams: across (a), along (s), seam id (0 lapped edge, 1.. butted welts).
  float a = vSeam.x, s = vSeam.y, id = vSeam.z * uSeamIds;
  vec3 dpx = dFdx(p), dpy = dFdy(p);
  vec3 r1 = cross(dpy, nM), r2 = cross(nM, dpx);
  float det = dot(dpx, r1);
  vec3 gradA = abs(det) > 1e-12 ? (dFdx(a) * r1 + dFdy(a) * r2) / det : vec3(0.0);
  // a seam's coordinates are only valid near it, and not on the triangles
  // whose vertices belong to different seams (the id varies across them)
  float valid = (1.0 - smoothstep(1.4, 2.0, abs(a))) * step(fwidth(vSeam.z), 1e-4);
  float butt = step(0.5, id);
  // welt: two folded panel edges either side of a centre crease
  float wA = exp(-(a * a) / 0.09), wC = exp(-(a * a) / 0.0036);
  float welt = 0.06 * wA - 0.03 * wC;
  float dWelt = (-0.06 * wA * 2.0 * a / 0.09 + 0.03 * wC * 2.0 * a / 0.0036);
  g += valid * butt * dWelt * gradA;

  // Stitch rows: two beside a welt (|a| = 0.42), one inside the lapped edge (a = -0.36).
  float row = mix(a + 0.36, abs(a) - 0.42, butt);
  const float PERIOD = 0.40, DASH = 0.12, THICK = 0.034;
  float u = s / PERIOD + row * 0.9; // saddle stitches lean slightly
  float fu = (fract(u) - 0.5) * PERIOD;
  float dd = length(vec2(max(abs(fu) - DASH, 0.0), row)) - THICK;
  float aa = max(cmPerPx * 0.75, 0.004);
  float stitchFade = 1.0 - smoothstep(0.07, 0.14, cmPerPx);
  float thread = valid * smoothstep(aa, -aa, dd);
  // where the dashes would alias, a faint even line instead
  float threadLine = valid * (1.0 - smoothstep(THICK, THICK + aa * 2.0, abs(row))) * 0.45;
  thread = mix(threadLine, thread, stitchFade);
  // the thread is round: tilt the normal across it; the awl holes between dashes
  float tProf = clamp(row / THICK, -1.0, 1.0);
  float dRowDa = mix(1.0, a < 0.0 ? -1.0 : 1.0, butt);
  g += thread * stitchFade * -0.6 * tProf * dRowDa * gradA;
  float awl = valid * stitchFade * smoothstep(aa, -aa, length(vec2(abs(fu) - PERIOD * 0.5, row)) - 0.028);

  // Punched holes: dark, with a slightly raised compressed lip.
  float hole = 0.0;
  for (int i = 0; i < 12; i++) {
    if (i >= uHoleCount) break;
    vec3 q = p - uHoles[i];
    float d = length(q);
    hole = max(hole, smoothstep(uHoleR + aa, uHoleR - aa, d));
    float lip = exp(-pow((d - uHoleR - 0.06) / 0.06, 2.0));
    g += 0.02 * lip * (-2.0 * (d - uHoleR - 0.06) / 0.0036) * q / max(d, 1e-4);
  }

  vec3 n = normalize(uNormalMat * perturb(nM, g));

  // Albedo: charcoal with a slow warm / cool drift and a little grain value.
  float drift = fbm(p * 0.22 + 3.0);
  vec3 albedo = mix(LE_COOL, LE_WARM, smoothstep(0.25, 0.75, drift));
  albedo *= 0.9 + 0.2 * mix(0.5, vnoise(p * 6.5), fine.x);
  float scuff = smoothstep(0.55, 0.85, fbm(p * 0.9 + 11.0));
  float worn = max(clamp(vUv.y, 0.0, 1.0), valid * butt * smoothstep(0.02, 0.05, welt)) * (0.55 + 0.45 * scuff);
  albedo = mix(albedo, LE_WORN, worn * 0.55);
  albedo = mix(albedo, LE_COOL * 0.6, 1.0 - smoothstep(0.3, 0.8, ao));

  float dl = dot(n, uLightDir);
  float diff = max((dl + WRAP) / (1.0 + WRAP), 0.0);
  diff *= diff;
  float amb = mix(0.34, 0.48, 0.5 + 0.5 * n.y);
  float occ = mix(0.4, 1.0, ao);
  vec3 col = albedo * (AMB_TINT * amb * occ + KEY_TINT * KEY * diff * occ);
  // Semi-gloss: a broad lobe, a softer sheen, a Fresnel rim; dulled in pores and on worn spots.
  vec3 h = normalize(uLightDir + v);
  float ndh = max(dot(n, h), 0.0);
  float ndv = max(dot(n, v), 0.0);
  float gloss = (1.0 - 0.35 * worn) * (0.85 + 0.15 * scuff);
  col += KEY_TINT * gloss * (0.16 * pow(ndh, 34.0) + 0.06 * pow(ndh, 8.0)) * ao;
  col += envGrad(reflect(-v, n)) * gloss * (0.025 + 0.20 * pow(1.0 - ndv, 4.0)) * ao;

  // Thread on top: light grey, lit, a little shine along each dash.
  vec3 tc = THREAD * (AMB_TINT * amb + KEY_TINT * KEY * diff) * occ * (0.8 + 0.2 * (1.0 - tProf * tProf));
  col = mix(col, tc, thread);
  col = mix(col, HOLE, max(awl * 0.7 * (1.0 - thread), hole));
  outColor = vec4(min(col, vec3(1.0)), 1.0);
}
