#version 300 es
precision highp float;

// Fog cemetery (background id 'graveyard'): a cold, low-contrast,
// desaturated grey-green dusk. A pale overcast sky brightest at the horizon,
// a faint tree line lost in the haze, three rows of weathered gravestones
// (fogCemeteryScene.gravestoneLayout: arched headstones, crosses, obelisks,
// shouldered slabs; leaning, broken, sunk, lichen-mottled, soft light from
// the upper left) receding into heavy layered fog, a wrought iron fence
// with missing bars behind the middle row, one leafless tree
// (dead_tree.glsl), damp ground with faint wet sheen, ground fog drifting on
// twos, film grain. No halftone, no ink, no camera image. Opaque. Units:
// fh = frame heights, y up; the scenery is framed by the portal box.
// scene_noise.glsl and dead_tree.glsl are inserted after the header.

uniform vec2 uRes;          // output size, px
uniform vec2 uCenter;       // head centre (eased), uv
uniform vec4 uBox;          // portal box, uv: x0, y0, x1, y1
uniform float uTwos;        // 12 fps frame index
uniform float uMoonR;       // head-scaled radius, fh (nightScene.moonRadiusFh): haze size
uniform vec4 uStonesA[16];  // fogCemeteryScene.gravestoneLayout a: x01, halfW, h, tilt
uniform vec4 uStonesB[16];  // b: kind, row, broken, sink
uniform vec2 uTree;         // fogCemeteryScene.CEMETERY_TREE: x01, height
in vec2 vUv;
out vec4 outColor;

const vec3 SKY_TOP  = vec3(0.150, 0.170, 0.160);
const vec3 SKY_LOW  = vec3(0.400, 0.430, 0.405);
const vec3 FOG      = vec3(0.390, 0.420, 0.400);
const vec3 STONE    = vec3(0.150, 0.165, 0.155);
const vec3 LICHEN   = vec3(0.120, 0.150, 0.115);
const vec3 IRON     = vec3(0.035, 0.040, 0.038);
const vec3 GROUND   = vec3(0.075, 0.085, 0.078);

const float ROW_BASE[3] = float[3](0.40, 0.28, 0.08);
const float ROW_FOG[3]  = float[3](0.62, 0.36, 0.1);     // mix toward the fog
const float ROW_SOFT[3] = float[3](2.4, 1.6, 1.1);       // edge softness, px

// Gravestone, q in box heights (base centre at the origin, y up), w / h its half width / height.
float stoneSdf(vec2 q, int kind, float w, float h, float broken, float s) {
  float ax = abs(q.x);
  float d;
  if (kind == 0) {          // arched headstone
    float top = h - 0.32 * w + 0.32 * w * sqrt(max(0.0, 1.0 - (q.x / w) * (q.x / w)));
    d = max(ax - w, max(-q.y - 0.05, q.y - top));
  } else if (kind == 1) {   // cross on a low block
    float block = max(ax - 0.75 * w, max(-q.y - 0.05, q.y - 0.12 * h));
    float shaft = max(ax - 0.2 * w, max(-q.y, q.y - h));
    float arm = max(ax - w, abs(q.y - 0.72 * h) - 0.065 * h);
    d = min(block, min(shaft, arm));
  } else if (kind == 2) {   // obelisk on a plinth
    float plinth = max(ax - w, max(-q.y - 0.05, q.y - 0.1 * h));
    float k = clamp((q.y - 0.1 * h) / (0.78 * h), 0.0, 1.0);
    float shaft = max(ax - mix(0.6 * w, 0.36 * w, k), max(-q.y, q.y - 0.88 * h));
    float tip = max(ax - (h - q.y) * (0.36 * w / (0.12 * h)), max(0.88 * h - q.y - 0.002, q.y - h));
    d = min(plinth, min(shaft, tip));
  } else {                  // shouldered slab with a small capstone
    float body = max(ax - w, max(-q.y - 0.05, q.y - h));
    body = max(body, (ax + q.y - (h + 0.7 * w)) * 0.7071);
    float cap = max(ax - 0.32 * w, max(-q.y, q.y - h - 0.05 * h));
    d = min(body, cap);
  }
  if (broken > 0.0) {
    float cut = broken * h + (snNoise(vec2(q.x / w * 4.0, s * 7.0)) - 0.5) * 0.3 * w + q.x * 0.35;
    d = max(d, q.y - cut);
  }
  // Weathered, chipped edges.
  d += (snNoise(q * 260.0 + s) - 0.5) * 0.0025;
  return d;
}

// Draws one row of stones over col.
vec3 stoneRow(int row, vec3 col, vec2 f, vec2 box0, vec2 boxS, float pxs, vec3 fogCol, float fogPatch) {
  for (int i = 0; i < 16; i++) {
    vec4 A = uStonesA[i];
    vec4 B = uStonesB[i];
    if (int(B.y + 0.5) != row) continue;
    vec2 base = vec2(box0.x + A.x * boxS.x, box0.y + (ROW_BASE[row] - B.w) * boxS.y);
    vec2 p = (f - base) / boxS.y;
    float c = cos(A.w), s = sin(A.w);
    vec2 q = vec2(c * p.x + s * p.y, -s * p.x + c * p.y);
    if (abs(q.x) > A.y * 1.4 + 0.01 || q.y < -0.06 || q.y > A.z * 1.1 + 0.01) continue;
    float d = stoneSdf(q, int(B.x + 0.5), A.y, A.z, B.z, float(i)) * boxS.y;
    float soft = ROW_SOFT[row] * pxs;
    float cov = smoothstep(soft, -soft, d);
    // Soft light from the upper left; lichen and grime mottling; darker foot.
    float lit = 0.8 + 0.35 * clamp(0.5 - 0.5 * q.x / A.y, 0.0, 1.0) + 0.15 * clamp(q.y / A.z, 0.0, 1.0);
    float m = snFbm(q * 38.0 + float(i) * 3.1);
    vec3 sc = mix(STONE, LICHEN, smoothstep(0.45, 0.75, m)) * lit * (0.85 + 0.3 * snNoise(q * 140.0));
    sc *= mix(0.7, 1.0, smoothstep(0.0, 0.05, q.y));
    // Faint lighter edge on the lit side.
    sc += FOG * 0.08 * smoothstep(-3.0 * pxs, 0.0, d) * step(q.x, 0.0);
    sc = mix(sc, fogCol, clamp(ROW_FOG[row] + 0.3 * (fogPatch - 0.5), 0.0, 1.0));
    col = mix(col, sc, cov);
  }
  return col;
}

// Wrought iron fence: bars with spear tips, two rails, missing and bent bars.
// b across the box, xu = x across the box in box heights.
float fence(vec2 b, float xu, float boxH, float pxs) {
  const float BASE = 0.345, H = 0.1, GAP = 0.017;
  float u = xu / GAP;                               // bar units
  float id = floor(u);
  float section = floor(id / 9.0);
  float lean = (snHash1(section * 3.7) - 0.5) * 0.25;
  float y = (b.y - BASE) / H;                       // 0..1 up the bar
  float fx = fract(u + lean * y) - 0.5;
  float hb = 1.0 + 0.08 * (snHash1(id * 1.3) - 0.5);
  float missing = max(step(snHash1(id * 7.1 + 2.0), 0.2), step(snHash1(section * 2.9 + 1.0), 0.3));
  float w = 0.0018 / GAP;
  float px = pxs / (GAP * boxH);
  float bar = smoothstep(w + px, w - px, abs(fx)) * step(-0.05, y) * step(y, hb) * (1.0 - missing);
  float tip = smoothstep(px, -px, abs(fx) * 3.2 - (hb + 0.12 - y) * 0.9) * step(hb, y) * step(y, hb + 0.12) * (1.0 - missing);
  float ry = pxs / (H * boxH);
  float rail = (smoothstep(0.03 + ry, 0.03 - ry, abs(y - 0.18)) + smoothstep(0.03 + ry, 0.03 - ry, abs(y - 0.8 - lean * fx * 0.2)))
             * (1.0 - step(snHash1(section * 2.9 + 1.0), 0.3));
  return clamp(max(max(bar, tip), rail), 0.0, 1.0);
}

void main() {
  vec2 px = gl_FragCoord.xy;
  float pxs = 1.0 / uRes.y;
  float aspect = uRes.x / uRes.y;
  vec2 f = px * pxs;
  vec2 box0 = vec2(uBox.x * aspect, uBox.y);
  vec2 boxS = vec2(max(uBox.z - uBox.x, 0.05) * aspect, max(uBox.w - uBox.y, 0.05));
  vec2 b = (f - box0) / boxS;
  float boxH = boxS.y;
  float t = uTwos / 12.0;
  vec2 head = uCenter * vec2(aspect, 1.0);
  float xu = (f.x - box0.x) / boxH;                // across the box, box heights

  // Overcast dusk sky: brightest at the horizon, slow heavy cloud.
  float sy = clamp((b.y - 0.4) / 0.6, 0.0, 1.0);
  vec3 col = mix(SKY_LOW, SKY_TOP, pow(sy, 0.8));
  float cl = snFbm(vec2(xu * 1.1 - t * 0.008, b.y * 2.6));
  col *= 0.86 + 0.26 * cl;

  // Haze behind the head.
  float hr = length((f - head - vec2(0.0, 0.1 * uMoonR)) / vec2(1.3, 1.0)) / max(uMoonR, 0.05);
  col = mix(col, FOG * 1.12, 0.35 * exp(-hr * hr * 0.3));

  // Faint tree line on the horizon.
  float rg = 0.42 + 0.03 * snNoise(vec2(xu * 3.0, 1.0)) + 0.025 * snNoise(vec2(xu * 18.0, 3.0)) + 0.01 * snNoise(vec2(xu * 60.0, 5.0));
  col = mix(col, mix(SKY_LOW, GROUND, 0.25), smoothstep(5.0 * pxs / boxH, -5.0 * pxs / boxH, b.y - rg) * 0.8);

  // Ground: dark, damp, mottled, faint wet sheen catching the sky.
  {
    float gy = clamp(b.y / 0.41, 0.0, 1.0);
    vec3 g = mix(GROUND * 0.7, mix(GROUND, FOG, 0.55), gy);
    g *= 0.8 + 0.4 * snFbm(vec2(xu * 6.0, b.y * 20.0));
    float sheen = smoothstep(0.62, 0.8, snFbm(vec2(xu * 2.5, b.y * 26.0 + 3.0)));
    g += SKY_LOW * 0.12 * sheen * (1.0 - gy * 0.5);
    col = mix(col, g, smoothstep(0.415, 0.39, b.y));
  }

  float fogPatch = snFbm3(vec2(xu * 1.6 + t * 0.025, b.y * 2.4 - t * 0.005));

  // Far row, then heavy fog.
  col = stoneRow(0, col, f, box0, boxS, pxs, FOG, fogPatch);
  col = mix(col, FOG, (0.2 + 0.25 * fogPatch) * smoothstep(0.6, 0.35, b.y) * smoothstep(0.15, 0.35, b.y));

  // Iron fence and the leafless tree, mid distance.
  vec3 ironCol = mix(IRON, FOG, 0.55 + 0.2 * (fogPatch - 0.5));
  col = mix(col, ironCol, fence(b, xu, boxH, pxs));
  {
    float H = uTree.y * boxH;
    vec2 tp = (f - vec2(box0.x + uTree.x * boxS.x, box0.y + 0.28 * boxH)) / H;
    if (abs(tp.x) < 0.75 && tp.y > -0.25 && tp.y < 1.15) {
      float d = treeSdf(tp, 3.0, -0.5, 0.03) * H;
      vec3 tc = mix(IRON * (0.8 + 0.4 * snNoise(f / boxH * vec2(40.0, 9.0))), FOG, 0.28 + 0.2 * (fogPatch - 0.5));
      col = mix(col, tc, smoothstep(1.4 * pxs, -1.4 * pxs, d));
    }
  }

  // Middle row, fog, near row.
  col = stoneRow(1, col, f, box0, boxS, pxs, FOG, fogPatch);
  col = mix(col, FOG, (0.1 + 0.2 * fogPatch) * smoothstep(0.48, 0.15, b.y));
  col = stoneRow(2, col, f, box0, boxS, pxs, FOG, fogPatch);

  // Ground fog drifting across the bottom, in front of everything.
  {
    vec2 mu = vec2(xu * 1.4 + t * 0.04, b.y * 4.5 - t * 0.008);
    float mist = snFbm(mu + vec2(snFbm3(mu * 0.6 - t * 0.015) * 0.9, 0.0));
    float a = smoothstep(0.3, 0.78, mist) * smoothstep(0.3, 0.0, b.y);
    col = mix(col, FOG * 1.05, a * 0.65);
  }

  // Soft vignette and film grain.
  vec2 v = (vUv - 0.5) * vec2(aspect, 1.0);
  col *= 1.0 - 0.38 * smoothstep(0.35, 1.0, length(v));
  col *= 1.0 + 0.14 * snGrain(px, uTwos);
  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
