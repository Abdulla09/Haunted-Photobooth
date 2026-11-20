#version 300 es
precision highp float;

// Procedural mummy head wrap, soft realistic linen shading (no cel bands, no
// halftone, no ink; the shared grade still adds grain and misregistration).
// uPart: 0 wrap (the head and neck), 1 loose (the short frayed end).
// Wrap: the bandage strips are a strip field on the rest surface (vPosModel;
// passes/mummyMath.ts): strip i = the band |dot(p - C, n) - o| < w / 2 within
// the arc a0..a1 around n; the topmost covering strip (highest index) is
// visible. Each strip is a raised linen band ~0.15 cm thick: its side edges
// and frayed ends roll over (quarter-round profile as a normal perturbation),
// the strip below darkens near the edge of every strip lying on it (contact
// shadow + grime in the crevice), soft creases run across the strip, a fine
// crosshatch weave (normal + albedo, faded before it aliases) and lengthwise
// slubs, aged colour (#D9CDB0 linen, tea stains #A8977A, dark stains
// #6E5E45, darker in crevices: vUv.x = ambient openness), a few small tears
// showing the darker layer underneath. Lighting as the skull: one key light
// from the upper left, wrapped diffuse, a warm ambient that never goes black,
// a weak broad sheen.
// Openings (rest space, face front): narrow lens-shaped eye slits and a
// small mouth slit, deep brown-black inside with a slightly lighter lower
// wall, the bandage edges around them shadowed; the mouth gap also covers
// the triangles stretched across the lip line when the jaw opens (vUv.y = lip
// side, mixed there). The mesh is closed, so the gaps are always backed.
// Neck tuck: below uNeckTuck.x the wrap vanishes where the camera shows the
// clothing in front of it (the same clothing test as the skull's spine,
// skin_cloth.glsl), with a contact shadow just above the collar edge; it
// fades out at its bottom end (uNeckTuck.zw) in any case.
// Loose: vUv = (across, along); linen with a fringed end, both sides lit.
// Output is premultiplied.

#define MAX_STRIPS 24
uniform highp int uPart;
uniform vec3 uLightDir;
uniform mat3 uFaceNormal;   // model normal -> view normal
uniform vec3 uStripCenter;
uniform int uStripCount;
uniform vec4 uStrip[MAX_STRIPS * 3]; // (n, o), (u, w), (a0, a1, -, -)
uniform vec2 uEyeSlit;   // rest y lo, hi
uniform vec2 uMouthSlit; // rest y lo, hi
uniform float uMouthHalfW;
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

const vec3 LINEN = vec3(0.875, 0.805, 0.655);  // #D9CDB0, pushed warm so it survives the grade's neutral mute
const vec3 TEA = vec3(0.690, 0.590, 0.440);    // #A8977A, warmer
const vec3 STAIN = vec3(0.450, 0.360, 0.240);  // #6E5E45, warmer
const vec3 UNDER = vec3(0.30, 0.24, 0.165);    // the older layer seen through a tear
const vec3 GAP_IN = vec3(0.075, 0.050, 0.032); // deep inside a gap
const vec3 GAP_LIP = vec3(0.17, 0.12, 0.08);   // the lit lower wall of a gap
const vec3 KEY_TINT = vec3(1.0, 0.95, 0.86);
const vec3 FILL_TINT = vec3(1.0, 0.90, 0.78);
const float WRAP = 0.45;
const float KEY = 0.82;
const float THICK = 0.15;   // strip thickness, cm
const float ROUND = 0.32;   // edge rounding radius, cm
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

// Distance (cm, > 0 inside) from q to the edges of strip i: x = side edges
// (ragged), y = arc ends (frayed; 1e3 for full wraps). across = signed
// distance from the centre plane, ang = angle from a0.
vec2 stripInside(int i, vec3 q, out float across, out float ang) {
  vec4 a = uStrip[i * 3], b = uStrip[i * 3 + 1], c = uStrip[i * 3 + 2];
  float d = dot(q, a.xyz) - a.w;
  across = d;
  float fi = float(i);
  float rag = 0.10 * (vnoise(q * 2.3 + fi * 7.1) - 0.5) + 0.05 * (vnoise(q * 9.0 + fi * 3.3) - 0.5);
  float side = b.w * 0.5 - abs(d) + rag;
  vec3 v = cross(a.xyz, b.xyz);
  ang = atan(dot(q, v), dot(q, b.xyz));
  ang = mod(ang - c.x, TAU);
  if (c.y - c.x >= TAU - 1e-3) return vec2(side, 1e3);
  float r = length(q - a.xyz * dot(q, a.xyz));
  // frayed end: a jagged cut (loose threads) over the last ~0.5 cm
  float fray = 0.45 * vnoise(vec3(d * 4.5, fi, 0.0)) + 0.15 * vnoise(vec3(d * 13.0, fi + 3.0, 1.0));
  float endc = min(ang, (c.y - c.x) - ang) * r - fray;
  return vec2(side, endc);
}

// Soft creases across a strip: ridged noise of the in-plane position (constant across the strip).
float crease(vec3 qp, float across, float seed) {
  float c = vnoise(qp * 0.75 + vec3(seed * 5.3, across * 0.35, seed));
  c = 1.0 - abs(2.0 * c - 1.0);
  float c2 = vnoise(qp * 1.9 + vec3(across * 0.6, seed * 2.1, 7.0));
  return 0.08 * c * c + 0.025 * c2;
}

vec3 perturb(vec3 n, vec3 g) {
  return normalize(n - (g - dot(g, n) * n));
}

// Aged linen albedo at p on strip `seed` (across / along in cm).
vec3 linenAlbedo(vec3 p, float across, vec3 qp, float seed, float fine, float wv) {
  float tea = fbm(p * 0.32 + seed * 1.7);
  vec3 alb = mix(LINEN, TEA, smoothstep(0.30, 0.80, tea) * 0.9);
  alb *= mix(0.93, 1.04, hash31(vec3(seed, 3.1, 7.7)));
  float st = fbm(p * 0.55 + vec3(11.0, 3.0, seed));
  alb = mix(alb, STAIN, smoothstep(0.60, 0.86, st + 0.08 * vnoise(p * 3.1)) * 0.7);
  // lengthwise slubs: thread thickness drifting along the strip
  float slub = vnoise(qp * 0.45 + vec3(across * 3.2, seed * 9.0, across * 3.2));
  alb *= 0.92 + 0.12 * slub;
  // weave: the gaps between threads are darker
  alb *= 1.0 - 0.10 * fine * wv;
  return alb;
}

vec3 shade(vec3 nView, vec3 v, vec3 alb, float occ, float sheen) {
  float d = dot(nView, uLightDir);
  float diff = max((d + WRAP) / (1.0 + WRAP), 0.0);
  diff = pow(diff, 1.4);
  float amb = mix(0.40, 0.54, 0.5 + 0.5 * nView.y);
  vec3 col = alb * (FILL_TINT * amb * occ + KEY_TINT * KEY * diff * mix(0.55, 1.0, occ));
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
  // skin is never bluer than red: blue / navy fabric (a tie, a suit) is clothing even when it matches no reference
  cloth = max(cloth, smoothstep(0.02, 0.08, c.b - c.r));
  float skinC = skinScore(c) * (1.0 - neutralScore(c) * cloth);
  return smoothstep(0.35, 0.65, texture(uMask, vuv).r) * cloth * (1.0 - smoothstep(0.25, 0.6, skinC));
}

void main() {
  vec3 p = vPosModel;
  vec3 v = normalize(-vPosView);
  float cmPerPx = length(fwidth(p));
  float fine = 1.0 - smoothstep(0.025, 0.055, cmPerPx);
  float ao = clamp(vUv.x, 0.0, 1.0);

  if (uPart == 1) {
    // Loose end: one strip, both sides linen.
    float u = vUv.x, s = vUv.y;
    float fringe = 0.86 + 0.06 * vnoise(vec3(u * 9.0, 0.0, 0.0));
    if (s > fringe) {
      if (fract(u * 15.0) > 0.5 || s > fringe + 0.06 + 0.06 * vnoise(vec3(u * 31.0, 2.0, 0.0))) discard;
    }
    vec3 nM = normalize(vNModel) * (gl_FrontFacing ? 1.0 : -1.0);
    float across = (u - 0.5) * 2.6, along = s * 7.0;
    float wv = 1.0 - max(abs(sin(across * 3.14159 / WEAVE)), abs(sin(along * 3.14159 / WEAVE)));
    vec3 alb = linenAlbedo(p, across, vec3(along, 0.0, 0.0), 30.0, fine, wv);
    alb = mix(alb, STAIN, smoothstep(0.6, 1.0, s) * 0.35);
    float k = (u - 0.5) * 2.0;
    vec3 n = normalize(uFaceNormal * nM);
    vec3 col = shade(n, v, alb, (gl_FrontFacing ? 1.0 : 0.7) * (1.0 - 0.25 * pow(abs(k), 6.0)), 1.0);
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
    // the collar edge just below shades the bandage it covers
    float dy = 7.0 / uViewport.y;
    float below = max(shirtAt(vuv + vec2(0.0, dy), keys, kw, nRefs), shirtAt(vuv + vec2(0.0, 2.0 * dy), keys, kw, nRefs) * 0.7);
    collarShadow = below * tuck * (1.0 - here);
  }
  if (alpha <= 0.01) discard;

  if (!gl_FrontFacing) {
    outColor = vec4(GAP_IN * alpha, alpha); // the inside, seen through a gap
    return;
  }

  vec3 q = p - uStripCenter;
  int top = -1;
  float tAcross = 0.0, tAng = 0.0;
  vec2 tIn = vec2(0.0);
  float shadow = 1e3; // distance outside the nearest edge of a strip lying on the visible one
  for (int i = MAX_STRIPS - 1; i >= 0; i--) {
    if (i >= uStripCount) continue;
    float acr, ang;
    vec2 ins = stripInside(i, q, acr, ang);
    if (ins.x >= 0.0 && ins.y >= 0.0) { top = i; tAcross = acr; tAng = ang; tIn = ins; break; }
    if (ins.y >= 0.0) shadow = min(shadow, -ins.x);
    else if (ins.x >= 0.0) shadow = min(shadow, -ins.y);
  }

  vec3 nM = normalize(vNModel);
  vec3 g = vec3(0.0);
  vec3 alb;
  float seed = float(top);
  float tear = 0.0;
  if (top >= 0) {
    vec4 a = uStrip[top * 3], c = uStrip[top * 3 + 2];
    vec3 ax = a.xyz;
    vec3 qp = q - ax * dot(q, ax);
    float r = max(length(qp), 1e-3);
    vec3 tL = cross(ax, q) / r; // direction of increasing angle
    float along = tAng * r;
    // edge profile: quarter-round over ROUND cm from the outline
    bool sideNear = tIn.x < tIn.y;
    float e = min(tIn.x, tIn.y);
    vec3 gE = sideNear ? -sign(tAcross) * ax : (tAng < 0.5 * (c.y - c.x) ? tL : -tL);
    float x = clamp(e / ROUND, 0.0, 1.0);
    float dh = THICK / ROUND * (1.0 - x) / max(sqrt(max(x * (2.0 - x), 0.0)), 0.25);
    g += dh * step(e, ROUND) * gE;
    // creases (central differences in model space)
    const float E = 0.04;
    float c0 = crease(qp, tAcross, seed);
    vec3 gc = vec3(crease(qp + vec3(E, 0, 0), tAcross, seed), crease(qp + vec3(0, E, 0), tAcross, seed), crease(qp + vec3(0, 0, E), tAcross, seed)) - c0;
    g += gc / E;
    // weave: threads along (vary across) and across (vary along)
    float K = 3.14159 / WEAVE;
    float sa = sin(tAcross * K), sl = sin(along * K);
    float wv = 1.0 - max(abs(sa), abs(sl));
    g += fine * 0.012 * K * (sign(sa) * cos(tAcross * K) * ax + sign(sl) * cos(along * K) * tL);
    alb = linenAlbedo(p, tAcross, qp, seed, fine, wv);
    // a few small tears: the darker, older layer underneath
    float tn = vnoise(q * 0.5 + vec3(seed * 13.1, seed * 3.7, 1.0)) * vnoise(q * 0.31 + vec3(4.0, seed, 2.0)) + 0.05 * vnoise(q * 7.0) - 0.03 * vnoise(q * 15.0);
    float inner = smoothstep(0.6, 1.0, e);
    tear = smoothstep(0.80, 0.815, tn) * inner;
    float tearRim = smoothstep(0.76, 0.80, tn) * (1.0 - tear) * inner;
    alb = mix(alb, UNDER, tear);
    alb = mix(alb, mix(alb, TEA, 0.6), tearRim);
    // the very edge is a little darker (worn, the thickness turning away)
    alb *= mix(0.86, 1.0, smoothstep(0.0, 0.12, e));
  } else {
    alb = linenAlbedo(p, 0.0, q, 0.0, 0.0, 0.0);
  }
  // crevice under the edge of a strip lying on this one: contact shadow and grime
  float contact = 1.0 - smoothstep(0.0, 0.75, shadow);
  float crev = 1.0 - smoothstep(0.0, 0.22, shadow);
  alb = mix(alb, STAIN, 0.55 * crev + 0.3 * (1.0 - ao));
  float occ = mix(0.45, 1.0, ao) * (1.0 - 0.45 * contact) * (1.0 - 0.35 * crev) * (1.0 - 0.45 * tear);

  // Eye slits and the mouth gap (rest space, face front).
  float front = smoothstep(1.0, 2.5, p.z);
  float ex = abs(p.x);
  // gapE: cm inside the nearest gap outline (> 0 inside), continuous everywhere (its fwidth is the AA width)
  float gapE, gapV; // gapV: 0 at the lower wall .. 1 at the upper one
  {
    float hh = 0.5 * (uEyeSlit.y - uEyeSlit.x);
    float cy = 0.5 * (uEyeSlit.x + uEyeSlit.y);
    float tx = min(ex - 1.1, 5.2 - ex);
    gapE = min(smoothstep(0.0, 1.3, tx) * hh - abs(p.y - cy), tx);
    gapV = clamp((p.y - cy) / hh * 0.5 + 0.5, 0.0, 1.0);
  }
  {
    float hh = 0.5 * (uMouthSlit.y - uMouthSlit.x);
    float cy = 0.5 * (uMouthSlit.x + uMouthSlit.y);
    float tx = uMouthHalfW - ex;
    float e = min(smoothstep(0.0, 0.9, tx) * hh - abs(p.y - cy), tx);
    if (e > gapE) { gapE = e; gapV = clamp((p.y - cy) / hh * 0.5 + 0.5, 0.0, 1.0); }
  }
  gapE = mix(-2.0, max(gapE, -2.0), front);
  float side = vUv.y;
  // The lip side is 0 / 1 around the mouth: values in between mean a triangle spanning the lip line (stretched open).
  float stretched = step(0.04, side) * step(side, 0.96) * step(abs(p.y + 4.28), 0.8) * step(p.x * p.x / 6.25, 1.0) * front;
  // bandage around a gap: shadowed toward its outline
  if (gapE > -0.6 && gapE < 0.0) occ *= mix(0.45, 1.0, smoothstep(0.0, 0.5, -gapE));

  vec3 n = normalize(uFaceNormal * perturb(nM, g));
  vec3 col = shade(n, v, alb, occ, 1.0 - tear);
  col *= 1.0 - 0.4 * collarShadow;
  float gaa = max(fwidth(gapE), 1e-4);
  if (gapE > -gaa || stretched > 0.5) {
    // deep inside: darkest under the upper edge, the lower wall catching a little light
    float lip = (1.0 - smoothstep(0.0, 0.45, gapV)) * (1.0 - smoothstep(0.0, 0.12, gapE) * 0.6);
    vec3 gc = mix(GAP_IN, GAP_LIP, lip * 0.8);
    // the opened mouth: dark in the middle, its corners closing softly (the stretched linen shows there)
    float open = stretched * (1.0 - smoothstep(1.3, 2.4, ex + 0.6 * abs(p.y + 4.28)));
    col = mix(col, gc, max(smoothstep(-gaa, gaa, gapE), open));
  }
  outColor = vec4(min(col, vec3(1.0)) * alpha, alpha);
}
