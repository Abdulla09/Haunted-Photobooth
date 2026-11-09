#version 300 es
precision highp float;

// Flat cartoon skull locked to the head. Everything is a 2D signed distance
// field in skull space: origin = head centre (between eyes and chin), y up,
// 1 unit = forehead-to-chin height, rotated with the head roll.

uniform vec2 uCenterPx;   // head centre, GL pixel coords (y up)
uniform float uSizePx;    // pixels per skull unit
uniform vec2 uRot;        // (cos roll, sin roll), roll CCW-positive with y up
uniform float uYaw;       // [-1, 1], + = nose toward screen-right
uniform float uJaw;       // 0..1
uniform float uStepTime;  // stepped clock seconds (18 Hz) for the sketch boil
uniform vec3 uInk;
uniform vec3 uCharcoal;
uniform vec3 uSlate;
uniform vec3 uAsh;
uniform vec3 uMist;
uniform vec3 uBone;
uniform vec3 uLight;
out vec4 outColor;

float px; // skull units per output pixel

// Coverage of a shape with signed distance d (~1 px antialiasing).
float cov(float d) {
  return clamp(0.5 - d / px, 0.0, 1.0);
}

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

float dot2(vec2 v) { return dot(v, v); }

float sdBox(vec2 p, vec2 b) {
  vec2 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
}

// Box with separate corner radii for the top and bottom halves.
float sdRoundBox2(vec2 p, vec2 b, float rTop, float rBot) {
  float r = p.y > 0.0 ? rTop : rBot;
  vec2 q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h);
}

// Approximate ellipse distance (good near the boundary for mild eccentricity).
float sdEllipse(vec2 p, vec2 r) {
  return (length(p / r) - 1.0) * min(r.x, r.y);
}

float sdEllipseRot(vec2 p, vec2 r, float a) {
  float c = cos(a);
  float s = sin(a);
  return sdEllipse(vec2(c * p.x + s * p.y, -s * p.x + c * p.y), r);
}

// Superellipse |x/rx|^n + |y/ry|^n = 1 (n > 2: flatter sides).
float sdSuperellipse(vec2 p, vec2 r, float n) {
  vec2 q = abs(p) / r;
  float k = pow(pow(q.x, n) + pow(q.y, n), 1.0 / n);
  return (k - 1.0) * min(r.x, r.y);
}

// Isosceles trapezoid: half-width r1 at y = -he, r2 at y = +he (iq).
float sdTrapezoid(vec2 p, float r1, float r2, float he) {
  vec2 k1 = vec2(r2, he);
  vec2 k2 = vec2(r2 - r1, 2.0 * he);
  p.x = abs(p.x);
  vec2 ca = vec2(p.x - min(p.x, (p.y < 0.0) ? r1 : r2), abs(p.y) - he);
  vec2 cb = p - k1 + k2 * clamp(dot(k1 - p, k2) / dot(k2, k2), 0.0, 1.0);
  float s = (cb.x < 0.0 && ca.y < 0.0) ? -1.0 : 1.0;
  return s * sqrt(min(dot2(ca), dot2(cb)));
}

// Heart with the point at (0, 0) and lobes on top, about 1.2 wide x 1.1 tall (iq).
float sdHeart(vec2 p) {
  p.x = abs(p.x);
  if (p.y + p.x > 1.0) return sqrt(dot2(p - vec2(0.25, 0.75))) - sqrt(2.0) / 4.0;
  return sqrt(min(dot2(p - vec2(0.0, 1.0)), dot2(p - 0.5 * max(p.x + p.y, 0.0)))) * sign(p.x - p.y);
}

vec3 hash3(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.xxy + q.yzz) * q.zyx);
}

// One wraparound lens. q.x is measured outward (mirrored per side).
float sdLens(vec2 f) {
  vec2 q = vec2(abs(f.x) - 0.29, f.y - 0.27);
  float t = smoothstep(-0.27, 0.27, q.x);
  q.y -= 0.03 * t;                       // outer end lifts
  float hTop = 0.14;
  float hBot = 0.14 + 0.05 * t;          // lower edge sags at the outer corner
  float r = 0.11;
  vec2 b = vec2(0.27, q.y > 0.0 ? hTop : hBot);
  vec2 qq = abs(q) - b + r;
  return min(max(qq.x, qq.y), 0.0) + length(max(qq, 0.0)) - r;
}

// Sunglasses band: two lenses joined by a lower bridge.
float sdSockets(vec2 f) {
  float lenses = sdLens(f);
  float bridge = sdRoundBox2(f - vec2(0.0, 0.27), vec2(0.12, 0.08), 0.04, 0.04);
  return smin(lenses, bridge, 0.04);
}

// Ink socket fill with sketchy streaks and glint stripes. `inside` clips the
// detail to an inset of the socket.
vec3 socketColor(vec2 f, float inside) {
  float side = f.x >= 0.0 ? 1.0 : -1.0;
  vec2 l = vec2(f.x - side * 0.29, f.y - 0.27); // lens-local, not mirrored
  // Hand-drawn boil: the wobble changes only on the stepped clock.
  float boil = mod(floor(uStepTime * 18.0 + 0.5), 997.0);

  vec3 col = uInk;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    vec3 h = hash3(vec2(fi * 3.7 + side * 11.0 + 5.0, boil));
    float x0 = -0.21 + h.z * 0.07;
    float x1 = 0.10 + h.x * 0.12;
    float yc = -0.02 - fi * 0.028 + (h.x - 0.5) * 0.012
             + 0.30 * l.x * l.x
             + (h.y - 0.5) * 0.008 * sin(l.x * 22.0 + h.z * 6.2832);
    float taper = smoothstep(x0, x0 + 0.06, l.x) * smoothstep(x1, x1 - 0.06, l.x);
    float w = 0.0065 * taper;
    float s = min(cov(abs(l.y - yc) - w), cov(max(x0 - l.x, l.x - x1)));
    s *= taper > 0.02 ? 1.0 : 0.0;
    float sa = s * (0.32 + 0.12 * h.y) * inside;
    vec3 sc = (i == 1 || i == 3) ? uAsh : uSlate;
    col = mix(col, sc, sa);
  }

  // Diagonal glints on the upper-left of each lens, 35 deg from vertical.
  vec2 dir = vec2(0.5736, 0.8192);
  float g1 = sdSegment(l, vec2(-0.13, 0.04) - dir * 0.06, vec2(-0.13, 0.04) + dir * 0.06) - 0.0175;
  float g2 = sdSegment(l, vec2(-0.06, 0.05) - dir * 0.045, vec2(-0.06, 0.05) + dir * 0.045) - 0.010;
  float g = max(cov(g1), cov(g2)) * 0.9 * inside;
  return mix(col, uMist, g);
}

void main() {
  px = 1.0 / uSizePx;
  vec2 d = gl_FragCoord.xy - uCenterPx;
  // s = R(-roll) * d / size
  vec2 p = vec2(uRot.x * d.x + uRot.y * d.y, -uRot.y * d.x + uRot.x * d.y) * px;
  if (dot(p, p) > 1.96) {
    outColor = vec4(0.0);
    return;
  }

  float yaw = clamp(uYaw, -1.0, 1.0);
  float squeeze = 1.0 - 0.15 * abs(yaw);
  // Face features: shifted with yaw, far side compressed.
  vec2 f = vec2(p.x - yaw * 0.12, p.y);
  if (f.x * yaw > 0.0) f.x /= squeeze;
  // Jaw silhouette moves a little less than the features so it stays under the cranium.
  float jawShift = yaw * 0.08;
  vec2 mp = vec2(p.x - jawShift, p.y);
  vec2 jf = vec2(p.x - yaw * 0.12, p.y);
  if (jf.x * yaw > 0.0) jf.x /= squeeze;
  float o = clamp(uJaw, 0.0, 1.0) * 0.22;

  // ---- Silhouette ----
  float cran = sdSuperellipse(p - vec2(0.0, 0.42), vec2(0.70, 0.66), 2.4);
  cran = max(cran, -0.10 - p.y); // underside is hidden by the muzzle
  float muzzle = sdTrapezoid(mp - vec2(0.0, -0.155), 0.25 - 0.06, 0.30 - 0.06, 0.205 - 0.06) - 0.06;
  float upper = smin(cran, muzzle, 0.03);
  vec2 np = vec2(abs(mp.x), mp.y);
  float notch = sdSegment(np, vec2(0.46, -0.08), vec2(0.46, -0.60)) - 0.17; // cheek bites
  upper = max(upper, -notch);

  float lowTop = -0.36 - o;
  vec2 lp = mp - vec2(0.0, lowTop - 0.085);
  float lower = sdRoundBox2(lp, vec2(0.23, 0.085), 0.02, 0.08);
  float gap = sdBox(mp - vec2(0.0, -0.36 - o * 0.5), vec2(0.21, o * 0.5 + 0.01));
  float sil = min(min(upper, lower), gap);
  float alpha = cov(sil);

  // Contact shadow on the neck below the chin.
  float sh = sdEllipse(mp - vec2(0.0, lowTop - 0.20), vec2(0.27, 0.10));
  float shadowA = 0.35 * smoothstep(0.03, -0.03, sh);

  if (alpha <= 0.0 && shadowA <= 0.0) {
    outColor = vec4(0.0);
    return;
  }

  // ---- Upper skull colour ----
  vec3 up = uBone;
  // Cel shade: outside an offset lit ellipse (light from the upper left).
  float lit = sdEllipse(p - vec2(-0.12 + yaw * 0.10, 0.40), vec2(0.68, 0.80));
  float mistM = cov(-lit);
  mistM = max(mistM, cov(max(0.11 - mp.x, p.y)));                 // right side of the jaw
  float dnL = length(mp - vec2(-0.46, -0.08)) - 0.17;
  float dnR = length(mp - vec2(0.46, -0.08)) - 0.17;
  mistM = max(mistM, cov(abs(dnL - 0.02) - 0.02));                // under the left cheekbone
  float ashM = cov(abs(dnR - 0.025) - 0.025);                     // under the right brow / cheekbone
  ashM = max(ashM, cov(max(0.20 - mp.x, p.y + 0.02)));             // far right of the jaw
  up = mix(up, uMist, mistM);
  up = mix(up, uAsh, ashM);
  // Soft white brow highlights (the only feathered elements).
  float h1 = sdEllipseRot(p - vec2(-0.30, 0.86), vec2(0.15, 0.07), 0.59);
  float h2 = sdEllipseRot(p - vec2(0.20, 0.92), vec2(0.07, 0.05), -0.38);
  float hl = max(smoothstep(0.015, -0.015, h1), smoothstep(0.015, -0.015, h2));
  up = mix(up, uLight, hl);

  // Upper teeth: vertical ink lines in the bottom 0.11 of the muzzle.
  float tx = abs(jf.x);
  float tl1 = sdSegment(vec2(tx, mp.y), vec2(0.05, -0.37), vec2(0.05, -0.25));
  float tl2 = sdSegment(vec2(tx, mp.y), vec2(0.15, -0.37), vec2(0.15, -0.25));
  up = mix(up, uInk, cov(min(tl1, tl2) - 0.006));

  // Nose hole.
  float ns = 0.0917;
  float nose = sdHeart((f - vec2(0.0, 0.02 - 0.05)) / ns) * ns - 0.004;
  up = mix(up, uInk, cov(nose));

  // Sunglasses sockets.
  float sock = sdSockets(f);
  float sockM = cov(sock);
  if (sockM > 0.0) up = mix(up, socketColor(f, cov(sock + 0.02)), sockM);

  // ---- Lower jaw colour ----
  vec3 lo = uBone;
  float lmist = max(cov(0.07 - mp.x), cov(-(lowTop - 0.13) + mp.y));
  lo = mix(lo, uMist, lmist);
  lo = mix(lo, uAsh, cov(0.16 - mp.x));
  float bl1 = sdSegment(vec2(tx, mp.y), vec2(0.05, lowTop + 0.01), vec2(0.05, lowTop - 0.07));
  float bl2 = sdSegment(vec2(tx, mp.y), vec2(0.15, lowTop + 0.01), vec2(0.15, lowTop - 0.07));
  lo = mix(lo, uInk, cov(min(bl1, bl2) - 0.006));

  // ---- Composite regions: mouth gap (ink) < lower jaw < upper skull ----
  vec3 col = uInk;
  col = mix(col, lo, cov(lower));
  col = mix(col, up, cov(upper));
  // Mouth line along the seam.
  float mouth = max(abs(mp.y + 0.36) - 0.007, abs(mp.x) - 0.24);
  col = mix(col, uInk, cov(mouth));

  // Outline: ~2.5 px, thicker on the shaded lower-right side.
  float shadeSide = clamp(0.5 + 0.5 * dot(normalize(p - vec2(0.0, 0.25) + 1e-5), vec2(0.7071, -0.7071)), 0.0, 1.0);
  float ow = px * (2.0 + 1.5 * shadeSide);
  col = mix(col, uCharcoal, 1.0 - cov(sil + ow));

  vec4 skull = vec4(col * alpha, alpha);
  vec4 shadow = vec4(uInk * shadowA, shadowA);
  outColor = skull + shadow * (1.0 - alpha);
}
