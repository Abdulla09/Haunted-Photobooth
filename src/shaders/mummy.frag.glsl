#version 300 es
precision highp float;

// Procedural mummy head wrap, comic shading. uPart: 0 wrap (the head), 1
// loose (hanging bandage ends).
// Wrap: the bandage strips are a strip field on the rest surface (vPosModel;
// passes/mummyMath.ts): strip i = the band |dot(p - C, n) - o| < w / 2 within
// the arc a0..a1 around n; the topmost covering strip (highest index) is
// visible. Each strip is a slightly raised band (soft rounded edges via the
// shading normal), its edge inked (thin, ragged by noise), its frayed arc ends
// ragged, and a cel shadow falls on the strip below just outside the edge of
// any strip above. Aged linen in three flat bands (#E8DCC0 lit, #BFA982 mid
// with halftone dots, #8C7552 shadow), darker flat stain patches (fbm), the
// eye slits and the mouth gap near-black brown (the mouth gap also covers the
// triangles stretched across the lip line: vUv.y = lip side, mixed there),
// thin ink silhouette. vUv.x = ambient openness.
// Loose: vUv = (across, along); inked long edges, a fringed end.
// Output is premultiplied (opaque). htCoverage: halftone.glsl.

#define MAX_STRIPS 24
uniform highp int uPart;
uniform vec3 uLightDir;
uniform float uCell;
uniform mat3 uFaceNormal;
uniform vec3 uStripCenter;
uniform int uStripCount;
uniform vec4 uStrip[MAX_STRIPS * 3]; // (n, o), (u, w), (a0, a1, -, -)
uniform vec2 uEyeSlit;   // rest y lo, hi
uniform vec2 uMouthSlit; // rest y lo, hi
in vec3 vNView;
in vec3 vPosView;
in vec3 vPosModel;
in vec3 vNModel;
in vec2 vUv;
out vec4 outColor;

const vec3 INK = vec3(0.039, 0.039, 0.063);     // #0A0A10
const vec3 LIT = vec3(0.910, 0.863, 0.753);     // #E8DCC0
const vec3 MID = vec3(0.749, 0.663, 0.510);     // #BFA982
const vec3 SHADE = vec3(0.549, 0.459, 0.322);   // #8C7552
const vec3 DOTS = vec3(0.600, 0.506, 0.361);    // halftone dots in the mid band
const vec3 GAP = vec3(0.075, 0.051, 0.035);     // near-black brown
const vec3 GAP_RIM = vec3(0.180, 0.125, 0.082); // the inner lip of a gap
const float WRAP = 0.35;
const float TAU = 6.28318531;

float hash3(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fbm(vec3 p) {
  return 0.55 * vnoise(p) + 0.3 * vnoise(p * 2.1 + 3.7) + 0.15 * vnoise(p * 4.3 + 9.1);
}

vec3 celBands(float t) {
  if (t > 0.6) return LIT;
  if (t < 0.3) return SHADE;
  float k = (t - 0.3) / 0.3;
  return mix(DOTS, MID, htCoverage(mix(0.55, 1.0, k), gl_FragCoord.xy, uCell));
}

float rimInk(vec3 n, vec3 v, float th) {
  float ndv = dot(n, v);
  float aa = max(fwidth(ndv), 1e-3);
  return 1.0 - smoothstep(th - aa, th + aa, ndv);
}

// Thin line where e (cm, >= 0 inside) approaches 0: ~1.3 px or 0.05 cm, whichever is wider.
float edgeLine(float e) {
  float aa = max(fwidth(e), 1e-4);
  float lw = max(0.05, 1.3 * aa);
  return 1.0 - smoothstep(lw - aa, lw + aa, e);
}

// Distance (cm, > 0 inside) from p to the edges of strip i: x = side edges, y = arc ends (1e3 for full wraps); -1 when outside.
vec2 stripInside(int i, vec3 q, out float across) {
  vec4 a = uStrip[i * 3], b = uStrip[i * 3 + 1], c = uStrip[i * 3 + 2];
  float d = dot(q, a.xyz) - a.w;
  across = d;
  // slightly ragged side edges
  float rag = 0.07 * (vnoise(q * 2.3 + float(i) * 7.1) - 0.5);
  float side = b.w * 0.5 - abs(d) + rag;
  if (c.y - c.x >= TAU - 1e-3) return vec2(side, 1e3);
  vec3 v = cross(a.xyz, b.xyz);
  float ang = atan(dot(q, v), dot(q, b.xyz));
  ang = c.x + mod(ang - c.x, TAU);
  float r = length(q - a.xyz * dot(q, a.xyz));
  // frayed end: a jagged cut (loose threads) over the last ~0.5 cm
  float fray = 0.45 * vnoise(vec3(d * 4.5, float(i), 0.0)) + 0.12 * vnoise(vec3(d * 13.0, float(i) + 3.0, 1.0));
  float endc = min(ang - c.x, c.y - ang) * r - fray;
  return vec2(side, endc);
}

void main() {
  vec3 n = normalize(vNView);
  vec3 v = normalize(-vPosView);
  if (!gl_FrontFacing) n = -n;
  float ao = clamp(vUv.x, 0.0, 1.0);
  vec3 col;

  if (uPart == 1) {
    // Loose end: one strip.
    float u = vUv.x, s = vUv.y;
    float fringe = 0.9 + 0.05 * vnoise(vec3(u * 9.0, 0.0, 0.0));
    if (s > fringe) {
      // threads at the end
      if (fract(u * 15.0) > 0.45 || s > fringe + 0.05 + 0.04 * vnoise(vec3(u * 31.0, 2.0, 0.0))) discard;
    }
    float k = (u - 0.5) * 2.0;
    float dl = dot(n, uLightDir);
    float t = max((dl + WRAP) / (1.0 + WRAP), 0.0) * (gl_FrontFacing ? 1.0 : 0.6) - 0.15 * pow(abs(k), 6.0);
    float stain = fbm(vPosModel * 0.55);
    t -= 0.12 * smoothstep(0.55, 0.6, stain);
    col = celBands(t);
    col *= mix(1.0, 0.84, smoothstep(0.58, 0.61, stain));
    float e = min(u, 1.0 - u) * 2.9;
    col = mix(col, INK, edgeLine(e));
    col = mix(col, INK, rimInk(n, v, 0.08));
    outColor = vec4(col, 1.0);
    return;
  }

  vec3 p = vPosModel;
  vec3 q = p - uStripCenter;
  int top = -1;
  float topAcross = 0.0;
  vec2 topIn = vec2(0.0);
  float shadow = 1e3; // outside distance to the nearest edge of a strip above the visible one
  for (int i = MAX_STRIPS - 1; i >= 0; i--) {
    if (i >= uStripCount) continue;
    float acr;
    vec2 ins = stripInside(i, q, acr);
    if (ins.x >= 0.0 && ins.y >= 0.0) { top = i; topAcross = acr; topIn = ins; break; }
    // a strip above, not covering p: how far outside its nearest edge
    if (ins.y >= 0.0) shadow = min(shadow, -ins.x);
    else if (ins.x >= 0.0) shadow = min(shadow, -ins.y);
  }

  // Raised band: the shading normal rolls over the strip's side edges.
  float dl;
  if (top >= 0) {
    vec4 a = uStrip[top * 3], b = uStrip[top * 3 + 1];
    float hw = b.w * 0.5;
    float k = clamp(topAcross / hw, -1.0, 1.0);
    float slope = 1.6 * pow(abs(k), 7.0) * sign(k);
    vec3 g = normalize(uFaceNormal * a.xyz);
    g = g - n * dot(g, n);
    vec3 ns = normalize(n + g * slope * 0.9);
    dl = dot(ns, uLightDir);
  } else {
    dl = dot(n, uLightDir);
  }
  float diff = max((dl + WRAP) / (1.0 + WRAP), 0.0);
  float stain = fbm(p * 0.3 + 1.3);
  float t = diff * mix(0.6, 1.0, ao) + 0.06;
  // cel shadow under the overlapping edge of a strip above
  if (shadow < 0.32) t = min(t, 0.27);
  col = celBands(t);
  // a few stained patches: flat, slightly darker tints of the same hue
  col *= mix(1.0, 0.88, smoothstep(0.62, 0.65, stain));
  // ink on the visible strip's edges (sides and frayed ends): the upper strip's edge where it lies on another
  if (top >= 0) col = mix(col, INK, edgeLine(min(topIn.x, topIn.y)));

  // Eye slits and the mouth gap (rest space, face front).
  float front = smoothstep(1.0, 2.5, p.z);
  float ex = abs(p.x);
  float eyeSlit = step(uEyeSlit.x, p.y) * step(p.y, uEyeSlit.y) * step(0.95, ex) * step(ex, 5.5) * front;
  float eyeY = (p.y - uEyeSlit.x) / (uEyeSlit.y - uEyeSlit.x);
  float mouthEll = (p.x / 2.6) * (p.x / 2.6);
  float mouthSlit = step(uMouthSlit.x, p.y) * step(p.y, uMouthSlit.y) * step(mouthEll, 1.0) * front;
  float side = vUv.y;
  // The lip side is 0 / 1 around the mouth: values in between mean a triangle spanning the lip line (stretched open).
  float stretched = step(0.04, side) * step(side, 0.96) * step(abs(p.y + 4.28), 0.8) * step(p.x * p.x / 9.0, 1.0) * front;
  if (eyeSlit > 0.5) {
    // tapered (lens-shaped) slit ends, a slightly lighter inner rim along the strip edges
    float endx = min(ex - 0.95, 5.5 - ex);
    float taper = smoothstep(0.0, 1.2, endx);
    float inside = abs(eyeY - 0.5) * 2.0;
    float e = (taper - inside) * 0.35 * (uEyeSlit.y - uEyeSlit.x) / 0.7; // cm inside the slit outline
    if (e >= 0.0) col = mix(GAP, GAP_RIM, smoothstep(0.55, 0.95, inside / max(taper, 1e-3)) * 0.6);
    col = mix(col, INK, edgeLine(abs(e)));
  }
  if (mouthSlit > 0.5 || stretched > 0.5) col = GAP;

  col = mix(col, INK, rimInk(n, v, 0.15));
  outColor = vec4(col, 1.0);
}
