#version 300 es
precision highp float;

// Dead forest (background id 'moonlit'): a cinematic, desaturated night
// still. Near-black cold blue-grey sky (#05070A at the top to #1A2129 at the
// horizon), a small pale hazy moon in the upper left half hidden by thin
// drifting cloud, faint moonlight shafts slanting down through the air, a
// soft distant tree line, three depth layers of bare twisted dead trees
// (deadForestScene.treeLayout; farther layers lighter, softer and foggier),
// a cold haze behind the head so a dark silhouette still reads, ground mist
// drifting along the bottom, and film grain. Now and then a tall thin
// figure stands between the far trees for a moment (deadForestScene
// .watcherUniform). Everything moves on twos (uTwos). No halftone, no ink, no
// camera image. Opaque. Units: fh = frame heights, y up; the scenery is
// framed by the portal box. scene_noise.glsl is inserted after the header.

uniform vec2 uRes;          // output size, px
uniform vec2 uCenter;       // head centre (eased), uv
uniform vec4 uBox;          // portal box, uv: x0, y0, x1, y1
uniform float uTwos;        // 12 fps frame index
uniform float uMoonR;       // head-scaled radius, fh (nightScene.moonRadiusFh): haze size
uniform vec4 uTrees[16];    // deadForestScene.treeLayout: x01, layer, height (box h), lean
uniform vec2 uWatcher;      // deadForestScene.watcherUniform: x01, alpha
in vec2 vUv;
out vec4 outColor;

const vec3 SKY_TOP = vec3(0.020, 0.027, 0.039);   // #05070A
const vec3 SKY_LOW = vec3(0.102, 0.129, 0.161);   // #1A2129
const vec3 FOG     = vec3(0.150, 0.176, 0.203);   // lit mist
const vec3 MOON    = vec3(0.780, 0.800, 0.815);
const vec3 TREE    = vec3(0.010, 0.013, 0.018);
const vec3 LIGHT   = vec3(0.560, 0.610, 0.660);   // cold moonlight

const float LAYER_BASE[3] = float[3](0.30, 0.16, -0.06);
const float LAYER_FOG[3]  = float[3](0.74, 0.46, 0.0);    // mix toward the fog
const float LAYER_SOFT[3] = float[3](3.2, 2.0, 1.2);      // edge softness, px
const float LAYER_R0[3]   = float[3](0.022, 0.026, 0.030); // trunk radius / tree height

float seg(vec2 p, vec2 a, vec2 b, float ra, float rb) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - mix(ra, rb, h);
}

// Bare twisted tree, p in tree heights (trunk base at the origin, top near y = 1).
vec2 rot(vec2 v, float a) {
  float c = cos(a), s = sin(a);
  return vec2(c * v.x - s * v.y, s * v.x + c * v.y);
}

float treeSdf(vec2 p, float s, float lean, float r0) {
  // Gnarl: bend the whole tree with two octaves of noise, more toward the top.
  float k = clamp(p.y + 0.1, 0.0, 1.3);
  p.x += (snNoise(p * 4.0 + s * 17.0) - 0.5) * 0.12 * k + (snNoise(p * 13.0 + s * 5.0) - 0.5) * 0.035 * k;
  p.y += (snNoise(p * 9.0 - s * 3.0) - 0.5) * 0.02 * k;
  float j = snHash1(s);
  vec2 a = vec2(0.0, -0.2);
  vec2 m1 = vec2(lean * 0.03 + (j - 0.5) * 0.06, 0.32);
  vec2 m2 = vec2(lean * 0.1 - (j - 0.5) * 0.05, 0.66);
  vec2 top = vec2(lean * 0.2 + (snHash1(s + 4.0) - 0.5) * 0.08, 1.0);
  float d = seg(p, a, m1, r0 * 1.25, r0 * 0.85);
  d = min(d, seg(p, m1, m2, r0 * 0.85, r0 * 0.5));
  d = min(d, seg(p, m2, top, r0 * 0.5, r0 * 0.06));
  // Root flare.
  d = min(d, seg(p, vec2(0.0, 0.08), vec2(-0.08, -0.03), r0 * 0.8, r0 * 0.25));
  d = min(d, seg(p, vec2(0.0, 0.08), vec2(0.09, -0.03), r0 * 0.8, r0 * 0.25));
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float h1 = snHash1(s * 7.3 + fi);
    float h2 = snHash1(s * 3.1 + fi * 1.7);
    float h3 = snHash1(s * 1.9 + fi * 3.3);
    if (h3 < 0.18) continue;                       // some trees lose branches
    float hy = 0.3 + 0.11 * fi + 0.07 * (h1 - 0.5);
    vec2 st = hy < 0.32 ? mix(a, m1, (hy + 0.2) / 0.52)
            : (hy < 0.66 ? mix(m1, m2, (hy - 0.32) / 0.34) : mix(m2, top, (hy - 0.66) / 0.34));
    float side = mod(fi + floor(s * 3.0), 2.0) < 1.0 ? -1.0 : 1.0;
    if (h2 > 0.85) side = -side;
    float ang = mix(0.45, 1.25, h2) * side;        // from vertical
    float len = ((1.1 - hy) * 0.55 + 0.06) * mix(0.6, 1.2, h3);
    float curl = (h1 - 0.5) * 0.9 - side * 0.25;   // curving, mostly upward
    vec2 dir = vec2(sin(ang), cos(ang));
    vec2 p1 = st + dir * len * 0.42;
    vec2 d2 = rot(dir, curl);
    vec2 p2 = p1 + d2 * len * 0.33;
    vec2 d3 = rot(dir, 2.0 * curl + (h3 - 0.5) * 0.6);
    vec2 p3 = p2 + d3 * len * 0.28;
    float rb = r0 * 0.62 * (1.15 - hy);
    d = min(d, seg(p, st, p1, rb, rb * 0.62));
    d = min(d, seg(p, p1, p2, rb * 0.62, rb * 0.34));
    d = min(d, seg(p, p2, p3, rb * 0.34, rb * 0.05));
    // Twigs off the elbows, thin and crooked.
    d = min(d, seg(p, p1, p1 + rot(d2, side * 0.8 * (0.4 + h2)) * len * 0.32, rb * 0.3, rb * 0.03));
    d = min(d, seg(p, p2, p2 + rot(d3, -side * 0.9 * (0.3 + h1)) * len * 0.24, rb * 0.2, rb * 0.02));
  }
  return d;
}

// Coverage of one layer of trees at f (fh); bx0 / bw / by0 / boxH = portal box in fh.
float treeLayer(int layer, vec2 f, vec2 box0, vec2 boxS, float pxs) {
  float cov = 0.0;
  for (int i = 0; i < 16; i++) {
    vec4 t = uTrees[i];
    if (int(t.y + 0.5) != layer) continue;
    float H = t.z * boxS.y;
    vec2 base = vec2(box0.x + t.x * boxS.x, box0.y + LAYER_BASE[layer] * boxS.y);
    vec2 p = (f - base) / H;
    if (abs(p.x) > 0.75 || p.y < -0.25 || p.y > 1.15) continue;
    float d = treeSdf(p, float(i) + 1.0, t.w, LAYER_R0[layer]) * H;
    float soft = LAYER_SOFT[layer] * pxs;
    cov = max(cov, smoothstep(soft, -soft, d));
  }
  return cov;
}

// Distant tree line height above the box bottom (box heights) at x (fh).
float ridge(float x, float boxH) {
  float u = x / boxH;
  float h = 0.30 + 0.035 * (snNoise(vec2(u * 3.0, 1.7)) - 0.5);
  // Crowns: spiky high-frequency bumps of bare tree tops.
  h += 0.035 * snNoise(vec2(u * 14.0, 4.2)) + 0.018 * snNoise(vec2(u * 55.0, 9.1)) + 0.01 * snNoise(vec2(u * 140.0, 2.3));
  return h;
}

// The watcher: very tall, thin, arms hanging long. p in figure heights (feet at the origin).
float watcherSdf(vec2 p) {
  float d = seg(p, vec2(0.0, 0.05), vec2(0.0, 0.78), 0.022, 0.034);
  d = min(d, seg(p, vec2(-0.012, 0.0), vec2(-0.016, 0.42), 0.012, 0.018));
  d = min(d, seg(p, vec2(0.012, 0.0), vec2(0.016, 0.42), 0.012, 0.018));
  d = min(d, seg(p, vec2(-0.04, 0.78), vec2(-0.06, 0.30), 0.011, 0.007));
  d = min(d, seg(p, vec2(0.04, 0.78), vec2(0.058, 0.32), 0.011, 0.007));
  d = min(d, length((p - vec2(0.004, 0.875)) / vec2(0.034, 0.05)) - 1.0) ;
  return d;
}

void main() {
  vec2 px = gl_FragCoord.xy;
  float pxs = 1.0 / uRes.y;
  float aspect = uRes.x / uRes.y;
  vec2 f = px * pxs;
  vec2 box0 = vec2(uBox.x * aspect, uBox.y);
  vec2 boxS = vec2(max(uBox.z - uBox.x, 0.05) * aspect, max(uBox.w - uBox.y, 0.05));
  vec2 b = (f - box0) / boxS;                 // across the box
  float boxH = boxS.y;
  float t = uTwos / 12.0;                     // seconds, stepping on twos
  vec2 head = uCenter * vec2(aspect, 1.0);

  // Sky: near black at the top, cold grey-blue toward the horizon.
  float sy = clamp((b.y - 0.28) / 0.72, 0.0, 1.0);
  vec3 col = mix(SKY_LOW, SKY_TOP, pow(sy, 0.7));
  col *= 0.88 + 0.24 * snFbm3(f / boxH * 1.3 + vec2(t * 0.004, 0.0));

  // Moon: small, pale, hazy, upper left of the box.
  vec2 mc = box0 + vec2(0.2, 0.79) * boxS;
  float mr = 0.042 * boxH;
  float md = length(f - mc);
  float halo = exp(-md / (0.11 * boxH)) * 0.16 + exp(-md / (0.35 * boxH)) * 0.05;

  // Thin cloud, drifting slowly to the right, denser in bands.
  vec2 cuv = vec2((f.x - box0.x) / boxH * 1.4 - t * 0.012, b.y * 4.2);
  float cl = snFbm(cuv + vec2(0.0, 0.3 * snNoise(cuv * 0.5 + t * 0.01)));
  float dens = smoothstep(0.42, 0.78, cl) * smoothstep(0.38, 0.62, b.y);

  // Moon disc with faint maria, partly veiled by the cloud.
  float disc = smoothstep(mr * 1.12, mr * 0.82, md);
  float maria = snFbm((f - mc) / mr * 1.6 + 3.0);
  vec3 moon = MOON * (0.8 + 0.2 * smoothstep(0.35, 0.7, maria));
  col += LIGHT * halo * (1.0 - 0.5 * dens);
  col = mix(col, moon, disc * (0.85 - 0.7 * dens));
  // Cloud: lit grey near the moon, dark elsewhere.
  vec3 cloudCol = mix(SKY_TOP * 1.6 + 0.012, LIGHT * 0.42, exp(-md / (0.2 * boxH)));
  col = mix(col, cloudCol, dens * 0.75);

  // Haze behind the head and shoulders (moonlight scattered in the mist).
  float hr = length((f - head - vec2(0.0, 0.1 * uMoonR)) / vec2(1.25, 1.0)) / max(uMoonR, 0.05);
  float headHaze = exp(-hr * hr * 0.32);
  col += FOG * 0.55 * headHaze;

  // Distant tree line, washed out by fog.
  float rg = ridge(f.x, boxH);
  float inRidge = smoothstep(4.0 * pxs / boxH, -4.0 * pxs / boxH, b.y - rg);
  vec3 ridgeCol = mix(SKY_LOW * 0.85, FOG, 0.4);
  col = mix(col, ridgeCol, inRidge);
  // Thin distant trunks rising out of the tree line, lost in the haze.
  {
    float u = (f.x - box0.x) / boxH;
    float tr = smoothstep(0.78, 0.9, snNoise(vec2(u * 85.0, 0.5)));
    float hh = 0.06 + 0.1 * snNoise(vec2(u * 9.0, 7.0));
    col = mix(col, ridgeCol * 0.92, tr * smoothstep(rg + hh, rg, b.y) * 0.7);
  }
  // Fog bank just above the tree line.
  col = mix(col, FOG, 0.25 * exp(-abs(b.y - rg) * 14.0));

  // Moonlight shafts slanting down from the moon, broken up in the air.
  vec2 sd = f - mc;
  float ang = atan(sd.x, -sd.y);
  float shaft = snNoise(vec2(ang * 4.5, 3.0 + t * 0.03));
  float sl = length(sd);
  shaft = smoothstep(0.5, 0.9, shaft) * smoothstep(0.15 * boxH, 0.45 * boxH, sl) * smoothstep(0.1, -0.3, sd.y / boxH);
  shaft *= exp(-sl / (0.8 * boxH)) * (0.4 + 0.6 * snFbm3(f / boxH * 2.5 + vec2(t * 0.02, 0.0)));

  // Patchy fog density between the layers (slow drift), and bark mottling.
  float fogPatch = snFbm3(vec2((f.x - box0.x) / boxH * 1.8 + t * 0.02, b.y * 2.6 - t * 0.006));
  float bark = 0.8 + 0.4 * snNoise(f / boxH * vec2(40.0, 9.0));

  // Far layer, the watcher among it, then fog.
  vec3 far = mix(TREE, FOG, clamp(LAYER_FOG[0] + 0.3 * (fogPatch - 0.5), 0.0, 1.0)) * 0.92;
  col = mix(col, far, treeLayer(0, f, box0, boxS, pxs) * (1.0 - 0.45 * fogPatch));
  if (uWatcher.y > 0.0) {
    float WH = 0.34 * boxH;
    vec2 wp = (f - vec2(box0.x + uWatcher.x * boxS.x, box0.y + 0.285 * boxH)) / WH;
    if (abs(wp.x) < 0.2 && wp.y > -0.05 && wp.y < 1.0) {
      float wd = watcherSdf(wp) * WH;
      float wc = smoothstep(2.2 * pxs, -2.2 * pxs, wd);
      col = mix(col, mix(TREE, FOG, 0.45), wc * uWatcher.y * 0.85);
    }
  }
  // Ground between the layers: dark, damp, misty.
  float gy = clamp(b.y / 0.3, 0.0, 1.0);
  float gEdge = 0.3 + 0.02 * (snNoise(vec2((f.x - box0.x) / boxH * 6.0, 2.0)) - 0.5);
  col = mix(col, mix(TREE * 1.6, FOG * 0.6, gy * gy), smoothstep(gEdge + 0.02, gEdge - 0.06, b.y));
  float fogA = snFbm3(vec2((f.x - box0.x) / boxH * 2.2 + t * 0.03, b.y * 6.0));
  col = mix(col, FOG, (0.18 + 0.2 * fogA) * smoothstep(0.42, 0.2, b.y));

  // Mid layer and its fog.
  vec3 mid = mix(TREE * bark, FOG, clamp(LAYER_FOG[1] + 0.35 * (fogPatch - 0.5), 0.0, 1.0));
  col = mix(col, mid, treeLayer(1, f, box0, boxS, pxs) * (1.0 - 0.25 * fogPatch));
  col += LIGHT * 0.075 * shaft;
  col = mix(col, FOG, (0.08 + 0.14 * fogA) * smoothstep(0.3, 0.0, b.y));

  // Near trunks framing the sides, almost black.
  col = mix(col, TREE * bark + LIGHT * 0.012 * bark, treeLayer(2, f, box0, boxS, pxs));

  // Ground mist drifting along the bottom, in front of everything.
  {
    vec2 mu = vec2((f.x - box0.x) / boxH * 1.6 + t * 0.045, b.y * 5.0 - t * 0.01);
    float mist = snFbm(mu + vec2(snFbm3(mu * 0.7 - t * 0.02) * 0.8, 0.0));
    float a = smoothstep(0.32, 0.75, mist) * smoothstep(0.26, 0.02, b.y);
    col = mix(col, FOG * 1.15, a * 0.6);
  }

  // Soft vignette and film grain.
  vec2 v = (vUv - 0.5) * vec2(aspect, 1.0);
  col *= 1.0 - 0.35 * smoothstep(0.35, 1.0, length(v));
  col *= 1.0 + 0.16 * snGrain(px, uTwos);
  col += 0.006 * snGrain(px + 31.0, uTwos + 0.25);
  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
