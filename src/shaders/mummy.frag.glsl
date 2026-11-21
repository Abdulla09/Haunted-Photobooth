#version 300 es
precision highp float;

// Procedural decayed mummy head, soft realistic shading (no cel bands, no
// halftone, no ink; the shared grade still adds grain and misregistration).
// uPart: 0 wrap (the head, neck and carved face), 1 loose (torn strip ends
// lifting off the outline), 2 eye (the bulging glowing eyeball), 3 teeth.
// Wrap: two layers on one surface. The linen strips are a strip field on the
// rest surface (vPosModel; passes/mummyMath.ts): strip i = the band
// |dot(q, n) - o - sag| < w' / 2 within the arc a0..a1 around n (w' narrows
// toward the face front), with ragged torn edges, loose threads, torn holes;
// the topmost covering strip (highest index) is visible. Where no strip
// covers, the decayed flesh underneath shows: desiccated grey-blue /
// teal-green leathery skin (#4E6E6A / #3A5A5E, hollows #1E2A2C) with wrinkle
// relief, darkest in the carved hollows (vUv.x = ambient openness) and in
// the deep shadow under the strip edges. No strip lies inside the carved
// openings (the glowing eye's socket, the slit eye, the collapsed nasal
// cavity, the gaping mouth: ellipsoids in rest space, the same as the
// builder's carves). The mouth is dark inside with receding gums at the rim;
// triangles stretched across the lip line when the jaw opens (vUv.y = lip
// side, mixed there) are the dark mouth too. The glowing eye lights the
// flesh around it a little.
// Linen: raised strips (edge roll as a normal perturbation), contact shadow
// and grime in the crevice under every strip edge, creases, weave, slubs,
// tea stains, stippled dirt speckle. Lighting as the skull: one key light
// from the upper left, wrapped diffuse, a warm ambient that never goes
// black, a weak broad sheen.
// Neck tuck: below uNeckTuck.x the wrap vanishes where the camera shows the
// clothing in front of it (skin_cloth.glsl), with a contact shadow just above
// the collar edge; it fades out at its bottom end (uNeckTuck.zw) in any case.
// Output is premultiplied.

#define MAX_STRIPS 32
uniform highp int uPart;
uniform vec3 uLightDir;
uniform mat3 uFaceNormal;   // model normal -> view normal
uniform vec3 uStripCenter;
uniform int uStripCount;
uniform vec4 uStrip[MAX_STRIPS * 3]; // (n, o), (u, w), (a0, a1, sag, narrow)
uniform vec4 uEye;       // glowing eyeball centre (rest), radius
uniform vec4 uGaze;      // gaze (model), socket radius
uniform vec3 uSlitC, uSlitR;
uniform vec3 uMouthC, uMouthR;
uniform vec4 uNoseC;     // centre, spread
uniform vec3 uNoseR;
uniform float uMouthY;
uniform vec4 uNeckTuck;  // rest y: tuck start, full; bottom fade start, end
uniform sampler2D uVideo;   // camera, top-row-first, unmirrored
uniform sampler2D uMask;    // person mask, same orientation
uniform vec2 uViewport;     // target size, px
uniform int uOccluder;      // 1 when the mask is valid (segmenter)
uniform vec2 uClothPt[CLOTH_REFS];
in vec3 vNView;
in vec3 vPosView;
in vec3 vPosModel;
in vec3 vNModel;
in vec2 vUv;
out vec4 outColor;
// skinScore / clothRefs / clothMatch / neutralScore: skin_cloth.glsl (inserted after the header).

const vec3 LINEN = vec3(0.80, 0.735, 0.60);    // aged linen, warm so it survives the grade's neutral mute
const vec3 TEA = vec3(0.62, 0.52, 0.37);
const vec3 STAIN = vec3(0.36, 0.28, 0.18);
const vec3 DIRT = vec3(0.17, 0.13, 0.085);
const vec3 FLESH_A = vec3(0.306, 0.431, 0.416); // #4E6E6A
const vec3 FLESH_B = vec3(0.227, 0.353, 0.369); // #3A5A5E
const vec3 HOLLOW = vec3(0.118, 0.165, 0.173);  // #1E2A2C
const vec3 ROT = vec3(0.24, 0.23, 0.15);
const vec3 GUM = vec3(0.30, 0.13, 0.10);
const vec3 GAP_IN = vec3(0.025, 0.018, 0.014);
const vec3 SCLERA = vec3(0.788, 0.878, 0.353);  // #C9E05A
const vec3 IRIS = vec3(0.878, 0.267, 0.110);    // #E0441C
const vec3 TOOTH_A = vec3(0.710, 0.604, 0.333); // #B59A55
const vec3 TOOTH_B = vec3(0.431, 0.353, 0.180); // #6E5A2E
const vec3 KEY_TINT = vec3(1.0, 0.95, 0.86);
const vec3 FILL_TINT = vec3(0.92, 0.92, 0.88);
const float WRAP = 0.45;
const float KEY = 0.85;
const float THICK = 0.18;   // strip thickness, cm
const float ROUND = 0.30;   // edge rounding radius, cm
const float WEAVE = 0.16;   // thread period, cm
const float TAU = 6.28318531;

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
float ridge(vec3 p) { return 1.0 - abs(2.0 * vnoise(p) - 1.0); }

/** Normalized ellipsoid radius (1 on the surface). */
float ell(vec3 p, vec3 c, vec3 r) { return length((p - c) / r); }

// 0..1: p lies on a carved opening (no linen there); kind: 0 eye socket, 1 slit, 2 nose, 3 mouth.
float opening(vec3 p, out int kind) {
  float n = 0.12 * (vnoise(p * 2.1) - 0.5);
  float best = 0.0;
  kind = -1;
  float s = 1.0 - smoothstep(uGaze.w - 0.05, uGaze.w + 0.3, length(p - uEye.xyz) + n * 2.0);
  if (s > best) { best = s; kind = 0; }
  s = 1.0 - smoothstep(1.03, 1.22, ell(p, uSlitC, uSlitR) + n);
  if (s > best) { best = s; kind = 1; }
  float en = min(ell(p, uNoseC.xyz - vec3(uNoseC.w, 0, 0), uNoseR), ell(p, uNoseC.xyz + vec3(uNoseC.w, 0, 0), uNoseR));
  s = 1.0 - smoothstep(1.02, 1.25, en + n);
  if (s > best) { best = s; kind = 2; }
  s = 1.0 - smoothstep(1.02, 1.12, ell(p, uMouthC, uMouthR) + n * 0.5);
  if (s > best) { best = s; kind = 3; }
  return p.z > 1.0 ? best : 0.0;
}

// Patches where the linen has rotted away entirely (rest space, face front): cm inside the nearest (> 0 inside), ragged.
float rotPatch(vec3 p) {
  if (p.z < 2.0) return -1e3;
  float n = 0.45 * (vnoise(p * 1.3 + 5.0) - 0.5) + 0.18 * (vnoise(p * 4.1) - 0.5);
  float e = -1e3;
  e = max(e, (1.0 - length((p.xy - vec2(-4.3, 0.1)) / vec2(1.7, 1.25))) * 1.3);
  e = max(e, (1.0 - length((p.xy - vec2(2.4, 6.4)) / vec2(1.5, 0.9))) * 1.1);
  e = max(e, (1.0 - length((p.xy - vec2(3.7, -2.4)) / vec2(1.1, 1.4))) * 1.1);
  e = max(e, (1.0 - length((p.xy - vec2(-1.8, -7.4)) / vec2(1.4, 0.75))) * 0.9);
  e = max(e, (1.0 - length((p.xy - vec2(-3.0, 9.8)) / vec2(1.0, 0.7))) * 0.8);
  return e + n;
}

// Distance (cm, > 0 inside) from q to the edges of strip i: x = side edges
// (ragged, frayed threads, torn holes), y = arc ends (frayed; 1e3 for full
// wraps). across = signed distance from the sagged centre plane, ang = angle
// from a0, along = arc length from a0.
vec2 stripInside(int i, vec3 q, float fine, out float across, out float ang, out float along) {
  vec4 a = uStrip[i * 3], b = uStrip[i * 3 + 1], c = uStrip[i * 3 + 2];
  float k = dot(q, a.xyz);
  vec3 qp = q - a.xyz * k;
  float r = max(length(qp), 1e-3);
  vec3 v = cross(a.xyz, b.xyz);
  ang = mod(atan(dot(q, v), dot(q, b.xyz)) - c.x, TAU);
  along = ang * r;
  float span = c.y - c.x;
  bool full = span >= TAU - 1e-3;
  float front = qp.z / r;
  float sagF = full ? 0.5 + 0.5 * front : sin(3.14159265 * clamp(ang / span, 0.0, 1.0));
  float d = k - a.w - c.z * sagF;
  across = d;
  float fi = float(i);
  float halfW = 0.5 * b.w * (1.0 - c.w * smoothstep(0.3, 0.9, front));
  float rag = 0.24 * (vnoise(q * 1.2 + fi * 7.1) - 0.5) + 0.11 * (vnoise(q * 3.7 + fi * 3.3) - 0.5) + 0.05 * (vnoise(q * 11.0 + fi) - 0.5);
  float side = halfW - abs(d) + rag;
  // loose threads hanging off the torn edge
  float tp = along / 0.2;
  float th = hash31(vec3(floor(tp), fi, sign(d)));
  float thin = step(abs(fract(tp) - 0.5), 0.2) * step(0.45, th) * fine;
  if (side < 0.0) side = max(side, side + thin * 0.38 * th);
  // torn holes (the flesh or the strip below shows)
  float hn = 0.7 * vnoise(q * 0.6 + vec3(fi * 7.3, fi * 1.9, 3.0)) + 0.3 * vnoise(q * 2.1 + fi);
  side = min(side, (0.79 - hn) * 5.0);
  if (full) return vec2(side, 1e3);
  // frayed end: a jagged cut (loose threads) over the last ~0.6 cm
  float fray = 0.5 * vnoise(vec3(d * 4.5, fi, 0.0)) + 0.2 * vnoise(vec3(d * 13.0, fi + 3.0, 1.0));
  float endc = min(ang, span - ang) * r - fray;
  return vec2(side, endc);
}

// Soft creases across a strip: ridged noise of the in-plane position (constant across the strip).
float crease(vec3 qp, float across, float seed) {
  float c = vnoise(qp * 0.75 + vec3(seed * 5.3, across * 0.35, seed));
  c = 1.0 - abs(2.0 * c - 1.0);
  float c2 = vnoise(qp * 1.9 + vec3(across * 0.6, seed * 2.1, 7.0));
  return 0.09 * c * c + 0.03 * c2;
}

vec3 perturb(vec3 n, vec3 g) {
  return normalize(n - (g - dot(g, n) * n));
}

// Stippled dirt speckle: 0..1 coverage of small dark dots (cells of 0.3 cm), averaged out when too fine to resolve.
float speckle(vec3 p, float fine) {
  vec3 c = floor(p / 0.3);
  vec3 f = fract(p / 0.3) - 0.5;
  float h = hash31(c + 17.0);
  vec3 j = vec3(hash31(c + 3.1), hash31(c + 7.7), hash31(c + 1.3)) - 0.5;
  float rad = mix(0.14, 0.38, hash31(c + 9.9));
  float dot1 = (1.0 - smoothstep(rad * 0.7, rad, length(f - j * 0.4))) * step(0.42, h);
  float clump = smoothstep(0.25, 0.65, fbm(p * 0.5 + 4.0));
  return mix(0.1 * clump, dot1 * clump, fine);
}

// Aged linen albedo at p on strip `seed` (across / along in cm).
vec3 linenAlbedo(vec3 p, float across, vec3 qp, float seed, float fine, float wv) {
  float tea = fbm(p * 0.32 + seed * 1.7);
  vec3 alb = mix(LINEN, TEA, smoothstep(0.25, 0.75, tea) * 0.95);
  alb *= mix(0.88, 1.04, hash31(vec3(seed, 3.1, 7.7)));
  float st = fbm(p * 0.55 + vec3(11.0, 3.0, seed));
  alb = mix(alb, STAIN, smoothstep(0.55, 0.85, st + 0.08 * vnoise(p * 3.1)) * 0.75);
  float slub = vnoise(qp * 0.45 + vec3(across * 3.2, seed * 9.0, across * 3.2));
  alb *= 0.90 + 0.14 * slub;
  alb *= 1.0 - 0.12 * fine * wv;
  alb = mix(alb, DIRT, 0.85 * speckle(p, fine));
  alb *= mix(0.72, 1.02, fbm(p * 0.22 + seed * 0.3));
  return alb;
}

vec3 shade(vec3 nView, vec3 v, vec3 alb, float occ, float sheen) {
  float d = dot(nView, uLightDir);
  float diff = max((d + WRAP) / (1.0 + WRAP), 0.0);
  diff = pow(diff, 1.4);
  float amb = mix(0.36, 0.50, 0.5 + 0.5 * nView.y);
  vec3 col = alb * (FILL_TINT * amb * occ + KEY_TINT * KEY * diff * mix(0.5, 1.0, occ));
  vec3 h = normalize(uLightDir + v);
  float ndh = max(dot(nView, h), 0.0);
  float ndv = max(dot(nView, v), 0.0);
  col += KEY_TINT * sheen * (0.05 * pow(ndh, 10.0) + 0.03 * pow(1.0 - ndv, 3.0)) * occ;
  return col;
}

// 0..1 where the camera shows the clothing at camera uv `vuv` (the skull spine's test).
float shirtAt(vec2 vuv, vec4 keys[CLOTH_REFS], float kw[CLOTH_REFS], float nRefs) {
  vec3 c = texture(uVideo, vuv).rgb;
  float cloth = nRefs > 0.5 ? clothMatch(c, keys, kw) : 1.0;
  cloth = max(cloth, smoothstep(0.02, 0.08, c.b - c.r));
  float skinC = skinScore(c) * (1.0 - neutralScore(c) * cloth);
  return smoothstep(0.35, 0.65, texture(uMask, vuv).r) * cloth * (1.0 - smoothstep(0.25, 0.6, skinC));
}

// Leathery wrinkle height (cm) of the desiccated flesh.
float wrinkle(vec3 p) {
  return 0.13 * ridge(p * vec3(0.9, 2.4, 0.9) + 3.0) + 0.06 * ridge(p * 3.1 + 9.0) + 0.02 * vnoise(p * 9.0);
}

void eyeball(vec3 v) {
  vec3 d = normalize(vPosModel - uEye.xyz);
  vec3 g = normalize(uGaze.xyz);
  float ang = acos(clamp(dot(d, g), -1.0, 1.0));
  float aa = max(fwidth(ang), 1e-3);
  vec3 t1 = normalize(cross(g, vec3(0, 1, 0)));
  vec3 t2 = cross(t1, g);
  float phi = atan(dot(d, t2), dot(d, t1));
  const float R_IRIS = 0.54, R_PUPIL = 0.11;
  // sclera: sickly yellow-green, bloodshot toward the back, darker where it sinks into the socket
  float vein = smoothstep(0.90, 0.985, ridge(d * 6.0 + 2.0)) + 0.6 * smoothstep(0.92, 0.99, ridge(d * 13.0 + 5.0));
  vec3 alb = SCLERA * (0.92 + 0.12 * vnoise(d * 5.0));
  alb = mix(alb, vec3(0.55, 0.16, 0.06), clamp(vein, 0.0, 1.0) * smoothstep(0.55, 1.2, ang) * 0.85);
  alb *= mix(1.0, 0.35, smoothstep(0.95, 1.65, ang));
  // iris: red-orange fibres, a dark limbal ring, a hot ring around the pupil
  float fib = vnoise(vec3(phi * 9.0, ang * 30.0, 1.0)) * 0.6 + vnoise(vec3(phi * 23.0, ang * 11.0, 4.0)) * 0.4;
  vec3 iris = IRIS * (0.55 + 0.75 * fib);
  iris = mix(iris, vec3(1.0, 0.62, 0.16), (1.0 - smoothstep(R_PUPIL, R_PUPIL + 0.13, ang)) * 0.7);
  iris *= 1.0 - 0.75 * smoothstep(R_IRIS - 0.10, R_IRIS, ang);
  float inIris = 1.0 - smoothstep(R_IRIS - aa, R_IRIS + aa, ang);
  alb = mix(alb, iris, inIris);
  float inPupil = 1.0 - smoothstep(R_PUPIL - aa, R_PUPIL + aa, ang);
  alb = mix(alb, vec3(0.01), inPupil);
  vec3 n = normalize(uFaceNormal * d);
  float dl = dot(n, uLightDir);
  float diff = max((dl + 0.3) / 1.3, 0.0);
  vec3 col = alb * (0.30 + 0.55 * diff);
  // the glow: the sclera and iris emit a little
  col += alb * (1.0 - inPupil) * 0.55 * (1.0 - smoothstep(0.9, 1.6, ang));
  // wet: a sharp highlight and a soft sheen
  vec3 h = normalize(uLightDir + v);
  float ndh = max(dot(n, h), 0.0);
  col += vec3(1.0, 0.98, 0.92) * (1.6 * pow(ndh, 220.0) + 0.12 * pow(ndh, 24.0));
  outColor = vec4(min(col, vec3(1.0)), 1.0);
}

void teeth(vec3 v) {
  vec3 p = vPosModel;
  float seed = vUv.x, t = vUv.y;
  vec3 alb = mix(TOOTH_A, TOOTH_B, clamp(0.25 + 0.75 * vnoise(p * 2.6 + seed * 10.0) + 0.3 * (hash31(vec3(seed * 91.0)) - 0.5), 0.0, 1.0));
  alb *= 0.82 + 0.2 * vnoise(vec3(p.x * 14.0, p.y * 1.6, p.z * 14.0));
  alb = mix(alb, vec3(0.20, 0.12, 0.07), (1.0 - smoothstep(0.05, 0.35, t)) * 0.85); // receding gum line
  alb = mix(alb, vec3(0.09, 0.06, 0.04), smoothstep(0.68, 0.8, vnoise(p * 5.0 + seed * 30.0)) * 0.9); // decay
  alb = mix(alb, vec3(0.32, 0.25, 0.12), smoothstep(0.8, 1.0, t) * 0.4);
  vec3 nM = normalize(vNModel);
  vec3 n = normalize(uFaceNormal * nM);
  // inside the mouth: less light the deeper the tooth sits
  float occ = mix(0.45, 0.85, smoothstep(uMouthC.z - 0.5, uMouthC.z + 1.6, p.z));
  vec3 col = shade(n, v, alb, occ, 2.2);
  vec3 h = normalize(uLightDir + v);
  col += vec3(1.0, 0.95, 0.85) * 0.18 * pow(max(dot(n, h), 0.0), 40.0) * occ;
  outColor = vec4(min(col, vec3(1.0)), 1.0);
}

void main() {
  vec3 p = vPosModel;
  vec3 v = normalize(-vPosView);
  float cmPerPx = length(fwidth(p));
  float fine = 1.0 - smoothstep(0.025, 0.055, cmPerPx);
  float ao = clamp(vUv.x, 0.0, 1.0);

  if (uPart == 2) { eyeball(v); return; }
  if (uPart == 3) { teeth(v); return; }

  if (uPart == 1) {
    // Torn strip end: linen both sides, ragged sides, a frayed torn end.
    float u = vUv.x, s = vUv.y;
    float k = (u - 0.5) * 2.0;
    float edgeRag = 0.08 + 0.10 * vnoise(vec3(s * 14.0, u > 0.5 ? 1.0 : 5.0, 2.0));
    if (abs(k) > 1.0 - edgeRag * smoothstep(0.1, 0.4, s)) discard;
    float fringe = 0.80 + 0.10 * vnoise(vec3(u * 7.0, 0.0, 0.0)) + 0.05 * vnoise(vec3(u * 23.0, 3.0, 0.0));
    if (s > fringe) {
      if (fract(u * 13.0) > 0.45 || s > fringe + 0.04 + 0.12 * hash31(vec3(floor(u * 13.0), 2.0, 0.0))) discard;
    }
    vec3 nM = normalize(vNModel) * (gl_FrontFacing ? 1.0 : -1.0);
    float across = k * 1.2, along = s * 5.0;
    float wv = 1.0 - max(abs(sin(across * 3.14159 / WEAVE)), abs(sin(along * 3.14159 / WEAVE)));
    vec3 alb = linenAlbedo(p, across, vec3(along, 0.0, 0.0), 30.0 + floor(p.y), fine, wv);
    alb = mix(alb, STAIN, smoothstep(0.4, 1.0, s) * 0.6) * 0.88;
    vec3 n = normalize(uFaceNormal * nM);
    float occ = (gl_FrontFacing ? 1.0 : 0.6) * mix(0.45, 1.0, smoothstep(0.0, 0.25, s));
    vec3 col = shade(n, v, alb, occ, 0.8);
    outColor = vec4(col, 1.0);
    return;
  }

  // Neck tuck under the clothing.
  float alpha = smoothstep(uNeckTuck.w, uNeckTuck.z, p.y);
  float collarShadow = 0.0;
  if (p.y < uNeckTuck.x && uOccluder != 0) {
    vec2 uv = gl_FragCoord.xy / uViewport;
    vec2 vuv = vec2(1.0 - uv.x, 1.0 - uv.y);
    vec4 keys[CLOTH_REFS];
    float kw[CLOTH_REFS];
    clothRefs(uVideo, uMask, uClothPt, keys, kw);
    float nRefs = 0.0;
    for (int i = 0; i < CLOTH_REFS; i++) nRefs += kw[i];
    float tuck = 1.0 - smoothstep(uNeckTuck.y, uNeckTuck.x, p.y);
    float here = shirtAt(vuv, keys, kw, nRefs);
    alpha *= 1.0 - here * tuck;
    float dy = 7.0 / uViewport.y;
    float below = max(shirtAt(vuv + vec2(0.0, dy), keys, kw, nRefs), shirtAt(vuv + vec2(0.0, 2.0 * dy), keys, kw, nRefs) * 0.7);
    collarShadow = below * tuck * (1.0 - here);
  }
  if (alpha <= 0.01) discard;

  if (!gl_FrontFacing) {
    outColor = vec4(GAP_IN * alpha, alpha);
    return;
  }

  int kind;
  float open = opening(p, kind);
  vec3 q = p - uStripCenter;
  int top = -1;
  float tAcross = 0.0, tAng = 0.0, tAlong = 0.0;
  vec2 tIn = vec2(0.0);
  float shadow = 1e3; // distance outside the nearest edge of a strip lying on the visible surface
  float patchE = rotPatch(p);
  if (open < 0.5) {
    for (int i = MAX_STRIPS - 1; i >= 0; i--) {
      if (i >= uStripCount) continue;
      float acr, ang, alo;
      vec2 ins = stripInside(i, q, fine, acr, ang, alo);
      ins.x = min(ins.x, -patchE);
      if (ins.x >= 0.0 && ins.y >= 0.0) { top = i; tAcross = acr; tAng = ang; tAlong = alo; tIn = ins; break; }
      if (ins.y >= 0.0) shadow = min(shadow, -ins.x);
      else if (ins.x >= 0.0) shadow = min(shadow, -ins.y);
      else shadow = min(shadow, length(min(ins, vec2(0.0))));
    }
  }

  vec3 nM = normalize(vNModel);
  vec3 g = vec3(0.0);
  vec3 alb;
  float occ;
  float sheen = 1.0;
  float contact = 1.0 - smoothstep(0.0, 0.6, shadow);
  float crev = 1.0 - smoothstep(0.0, 0.25, shadow);
  vec3 toEye = p - uEye.xyz;
  float eyeD = length(toEye);
  if (top >= 0) {
    float seed = float(top);
    vec4 a = uStrip[top * 3], c = uStrip[top * 3 + 2];
    vec3 ax = a.xyz;
    vec3 qp = q - ax * dot(q, ax);
    float r = max(length(qp), 1e-3);
    vec3 tL = cross(ax, q) / r;
    bool sideNear = tIn.x < tIn.y;
    float e = min(tIn.x, tIn.y);
    vec3 gE = sideNear ? -sign(tAcross) * ax : (tAng < 0.5 * (c.y - c.x) ? tL : -tL);
    float x = clamp(e / ROUND, 0.0, 1.0);
    float dh = THICK / ROUND * (1.0 - x) / max(sqrt(max(x * (2.0 - x), 0.0)), 0.25);
    g += dh * step(e, ROUND) * gE;
    const float E = 0.04;
    float c0 = crease(qp, tAcross, seed);
    vec3 gc = vec3(crease(qp + vec3(E, 0, 0), tAcross, seed), crease(qp + vec3(0, E, 0), tAcross, seed), crease(qp + vec3(0, 0, E), tAcross, seed)) - c0;
    g += gc / E;
    float K = 3.14159 / WEAVE;
    float sa = sin(tAcross * K), sl = sin(tAlong * K);
    float wv = 1.0 - max(abs(sa), abs(sl));
    g += fine * 0.012 * K * (sign(sa) * cos(tAcross * K) * ax + sign(sl) * cos(tAlong * K) * tL);
    alb = linenAlbedo(p, tAcross, qp, seed, fine, wv);
    // the torn edge is darker and dirtier (worn, the thickness turning away)
    alb = mix(alb, STAIN, (1.0 - smoothstep(0.0, 0.35, e)) * 0.45);
    alb *= mix(0.8, 1.0, smoothstep(0.0, 0.1, e));
    // crevice under the edge of a strip lying on this one: contact shadow and grime
    alb = mix(alb, STAIN, 0.6 * crev + 0.35 * (1.0 - ao));
    occ = mix(0.4, 1.0, ao) * (1.0 - 0.55 * contact) * (1.0 - 0.35 * crev);
  } else {
    // Decayed flesh: desiccated teal-grey leather, wrinkled, blotched with rot, dark in the hollows.
    float b = fbm(p * 0.55 + 2.0);
    alb = mix(FLESH_A, FLESH_B, smoothstep(0.3, 0.7, b));
    alb = mix(alb, ROT, smoothstep(0.55, 0.85, fbm(p * 0.9 + 7.0)) * 0.6);
    float w0 = wrinkle(p);
    const float E = 0.03;
    vec3 gw = vec3(wrinkle(p + vec3(E, 0, 0)), wrinkle(p + vec3(0, E, 0)), wrinkle(p + vec3(0, 0, E))) - w0;
    g += gw / E;
    float crack = smoothstep(0.86, 0.98, ridge(p * vec3(0.9, 2.4, 0.9) + 3.0));
    alb *= 1.0 - 0.55 * crack;
    alb *= 0.8 + 0.35 * smoothstep(0.2, 0.9, ridge(p * 3.1 + 9.0)); // the raised leather catches light, the creases stay dark
    alb = mix(alb, DIRT, 0.4 * speckle(p * 1.3, fine));
    float hollow = clamp((1.0 - ao) * 1.4, 0.0, 1.0);
    alb = mix(alb, HOLLOW, max(hollow, 0.55 * contact));
    occ = mix(0.25, 1.0, ao) * mix(0.4, 1.0, smoothstep(0.0, 0.7, shadow));
    sheen = 0.7;
    if (open > 0.0) {
      // the openings: deep and dark; the mouth's rim shows receding gums
      float deep = 1.0 - smoothstep(0.25, 0.75, ao);
      vec3 inside = mix(HOLLOW * 0.5, GAP_IN, deep);
      if (kind == 3) {
        float rimT = (p.z - uMouthC.z) / uMouthR.z;
        inside = mix(inside, GUM * (0.6 + 0.4 * vnoise(p * 4.0)), smoothstep(0.25, 0.7, rimT) * 0.85);
        inside = mix(GAP_IN, inside, smoothstep(0.0, 0.45, rimT));
      } else if (kind == 0) {
        inside = mix(GAP_IN, HOLLOW * 0.6, smoothstep(uGaze.w - 0.8, uGaze.w, eyeD) * 0.6);
      }
      alb = mix(alb, inside, open);
      occ = mix(occ, occ * 0.6, open);
    }
  }

  vec3 n = normalize(uFaceNormal * perturb(nM, g));
  vec3 col = shade(n, v, alb, occ, sheen);
  // the glowing eye lights its surroundings
  float glow = exp(-max(eyeD - uEye.w, 0.0) * 1.1) * step(1.0, p.z) * 0.7;
  col += SCLERA * glow * alb * 1.4 + SCLERA * glow * 0.05;
  col *= 1.0 - 0.4 * collarShadow;
  // The lip side is 0 / 1 around the mouth: values in between mean a triangle spanning the lip line (stretched open).
  float side = vUv.y;
  float mx = (p.x - uMouthC.x) / (uMouthR.x + 0.6);
  float stretched = step(0.04, side) * step(side, 0.96) * step(abs(p.y - uMouthY), 1.3) * step(mx * mx, 1.0) * step(1.0, p.z);
  col = mix(col, GAP_IN, stretched * (1.0 - smoothstep(0.75, 1.0, abs(mx))));
  outColor = vec4(min(col, vec3(1.0)) * alpha, alpha);
}
