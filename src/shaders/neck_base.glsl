// Neck base helpers, shared by comic_figure.frag.glsl and the mask passes
// whose neck grows into the body (pumpkin stump, mummy base; inserted after
// the header). Keep in sync with headZone.ts (neckLineDistance, HEAD_ZONE
// neckLine*) and neckBase.ts (NECK_BASE).
//
// The neckline is the crew-neck arc of the head zone's neck capsule (zone
// space: top A, bottom B, bottom radius rb): high at the sides of the neck,
// dipping at the front, continued beyond the neck's sides as a line sloping
// down over the shoulders. The figure pass hides the neck above it; a mask
// base is drawn down to BASE_OVERLAP_CM below it (over the collar) and the
// figure gets a soft contact shadow on the shirt just below that edge.

const float NECK_LINE_SIDE = 0.6;     // HEAD_ZONE.neckLineSide
const float NECK_LINE_CENTRE = 0.97;  // HEAD_ZONE.neckLineCentre
const float BASE_OVERLAP_CM = 0.8;    // NECK_BASE.overlapCm
const float BASE_SHOULDER = 0.32;     // NECK_BASE.shoulder
const float BASE_SHADOW_CM = 2.6;     // NECK_BASE.shadowCm
const vec2  BASE_SHADOW_W = vec2(0.95, 1.3); // NECK_BASE.shadowWidth (bottom radii: full, gone)

// Signed distance (zone units, + above) to the neckline; shoulder > 0 continues it down past the sides.
float neckLineSd(vec2 zp, vec2 a, vec2 b, float rb, float shoulder) {
  vec2 ab = b - a;
  float len = max(length(ab), 1e-9);
  float t = dot(zp - a, ab) / (len * len);
  vec2 rel = zp - a;
  float uRaw = abs(rel.x * ab.y - rel.y * ab.x) / len / max(rb, 1e-9);
  float u = min(uRaw, 1.0);
  float dip = NECK_LINE_CENTRE - NECK_LINE_SIDE;
  float tLine = NECK_LINE_CENTRE - dip * u * u;
  float slope = u < 1.0 ? 2.0 * dip * u * len / rb : 0.0;
  if (uRaw > 1.0 && shoulder > 0.0) {
    tLine += shoulder * (uRaw - 1.0);
    slope = shoulder * len / rb;
  }
  return (tLine - t) * len * inversesqrt(1.0 + slope * slope);
}

// Lateral offset from the neck axis in bottom radii.
float neckLateral(vec2 zp, vec2 a, vec2 b, float rb) {
  vec2 ab = b - a;
  float len = max(length(ab), 1e-9);
  vec2 rel = zp - a;
  return abs(rel.x * ab.y - rel.y * ab.x) / len / max(rb, 1e-9);
}

// Contact shadow (0..1) on the shirt below the base edge: sd = neckLineSd(.., BASE_SHOULDER), cm = 1 cm in zone units.
float collarShadow(float sd, float lateral, float cm) {
  float d = -(sd + BASE_OVERLAP_CM * cm); // below the base edge, zone units
  if (d <= 0.0) return 0.0;
  float fall = 1.0 - smoothstep(0.0, BASE_SHADOW_CM * cm, d);
  return fall * fall * (1.0 - smoothstep(BASE_SHADOW_W.x, BASE_SHADOW_W.y, lateral));
}

// Camera-space position of model point p (canonical cm) hanging from the neck pivot top:
// w = 0 rigid with the head (face matrix), w = 1 hanging straight from the pivot without the
// head's rotation (the body under a turned / tilted head), linear in between.
vec3 neckHang(mat4 face, vec3 p, vec3 top, float w) {
  vec3 rigid = (face * vec4(p, 1.0)).xyz;
  float s = length(face[0].xyz);
  vec3 body = (face * vec4(top, 1.0)).xyz + s * (p - top);
  return mix(rigid, body, w);
}
