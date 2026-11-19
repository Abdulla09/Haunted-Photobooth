#version 300 es
precision highp float;

// Cursed TV comic panel: the portal box as an old CRT. A thick rounded ink
// bezel inside the box edges frames a barrel-curved screen: a sickly
// green-cyan glow behind the head in flat posterized bands (halftone dots
// carry each band into the next), coarse 3-tone static that changes each
// twos frame (calm right behind the head), horizontal scan lines, a slow
// bright band rolling down, halftone darkening in the corners and, every
// few seconds, horizontal tear stripes (cursedTvScene.glitchStripes). No
// camera image. Analytic AA. Opaque. Units: fh = frame heights, y up.
// halftone.glsl is inserted after the header.

uniform vec2 uRes;          // output size, px
uniform vec2 uCenter;       // head centre (eased), uv
uniform float uCell;        // bold halftone period, output px
uniform vec4 uFrame;        // TV set (cursedTvScene.tvFrameFh): centre, half size, fh
uniform vec2 uAxis;         // its x axis (cos, sin)
uniform float uTwos;        // 12 fps frame index
uniform float uMoonR;       // glow / calm radius, fh (nightScene.moonRadiusFh)
uniform vec4 uGlitch[3];    // cursedTvScene.glitchStripes: y01, half h, offset (box h), 0
in vec2 vUv;
out vec4 outColor;

const vec3 INK      = vec3(0.039, 0.039, 0.063);   // #0A0A10 bezel
const vec3 BEZEL_HI = vec3(0.110, 0.140, 0.200);   // bevel highlight line
const vec3 SCR_0    = vec3(0.020, 0.070, 0.065);   // darkest screen tone
const vec3 SCR_1    = vec3(0.050, 0.235, 0.215);   // dark green-cyan
const vec3 SCR_2    = vec3(0.184, 0.775, 0.681);   // #22B8D8 mixed with green
const vec3 SCR_3    = vec3(0.760, 0.985, 0.900);   // pale phosphor
const vec3 ST_MID   = vec3(0.300, 0.440, 0.420);   // static mid grey-green

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 d = abs(p) - b + r;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
}

float fill(float d, float pxs) { return clamp(0.5 - d / pxs, 0.0, 1.0); }

void main() {
  vec2 px = gl_FragCoord.xy;
  float pxs = 1.0 / uRes.y;
  float aspect = uRes.x / uRes.y;
  vec2 f = px * pxs;
  // Work in the TV's own (rotated) frame: fh, origin at the set's centre.
  mat2 toLocal = mat2(uAxis.x, -uAxis.y, uAxis.y, uAxis.x);
  vec2 lf = toLocal * (f - uFrame.xy);
  vec2 bh = uFrame.zw;
  float boxH = 2.0 * bh.y;
  float T = 0.07 * boxH;                      // bezel thickness
  vec2 sh = max(bh - vec2(T), vec2(0.02));    // screen half size
  vec2 head = toLocal * (uCenter * vec2(aspect, 1.0) - uFrame.xy);
  float R = uMoonR;
  float t = uTwos;

  // Barrel-curved screen coordinates (fh), relative to the screen centre.
  vec2 s = lf / sh;                           // -1..1 on the screen
  float r2 = dot(s, s);
  vec2 sp = s * (1.0 + 0.06 * r2) * sh;
  float y01 = sp.y / boxH + 0.5;

  // Glitch stripes: horizontal tear + full static inside them.
  float tear = 0.0;
  for (int i = 0; i < 3; i++) {
    vec4 gs = uGlitch[i];
    float inS = step(abs(y01 - gs.x), gs.y);
    sp.x += inS * gs.z * boxH;
    tear = max(tear, inS);
  }

  // Glow behind the head: 0 at the edges, ~0.85 at the head.
  float r = length(sp - head - vec2(0.0, 0.15 * R)) / max(R, 1e-3);
  float glow = 0.85 * pow(1.0 - clamp(r / 3.2, 0.0, 1.0), 1.6);
  // Rolling brighter band (moves down the screen every 6 s).
  float roll = 1.0 - fract(t / 72.0);
  float band = 1.0 - smoothstep(0.03, 0.09, abs(y01 - roll));
  glow += 0.22 * band;

  // Posterize into flat bands, halftone dots across each band edge.
  float l = clamp(glow, 0.0, 0.999) * 3.0;
  float li = floor(l);
  float fr = smoothstep(0.62, 1.0, fract(l));
  vec3 c0 = li < 0.5 ? SCR_0 : (li < 1.5 ? SCR_1 : SCR_2);
  vec3 c1 = li < 0.5 ? SCR_1 : (li < 1.5 ? SCR_2 : SCR_3);
  vec3 col = mix(c1, c0, htCoverage(1.0 - fr, px, uCell * 0.8));

  // Coarse static, 3 tones, re-rolled each twos frame; calm behind the head.
  {
    vec2 cell = floor(sp / (vec2(0.036, 0.012) * boxH));
    float h = hash12(cell + vec2(t * 17.31, t * 5.13));
    float pick = hash12(cell * 1.7 + vec2(t * 3.71, 91.0));
    float amount = mix(0.0, 0.7, smoothstep(0.95, 1.9, r));
    amount = max(amount, 0.8 * tear);
    amount += 0.25 * band * step(0.95, r);
    vec3 st = h < 0.4 ? SCR_0 : (h < 0.8 ? ST_MID : SCR_3);
    col = mix(col, st, step(pick, amount));
  }

  // Scan lines: one dark row every ~4 output px.
  {
    float P = max(3.0, floor(uRes.y / 180.0 + 0.5));
    float yP = lf.y / (P * pxs);
    float fw = max(fwidth(yP), 1e-4);
    float tri = abs(fract(yP) - 0.5);
    col *= mix(1.0, 0.66, smoothstep(0.34 - fw, 0.34 + fw, tri));
  }

  // Corner darkening: halftone toward the curved screen corners.
  {
    float v = smoothstep(1.05, 1.85, r2);
    col = mix(col * 0.22, col, htCoverage(1.0 - v, px, uCell));
  }

  // Bezel: thick rounded ink frame inside the box edges with a bevel line.
  {
    float dS = sdRoundBox(lf, sh, 0.09 * boxH);
    col = mix(col, INK, fill(-dS, pxs));
    col = mix(col, BEZEL_HI, fill(abs(dS - 0.012 * boxH) - 0.9 * pxs, pxs));
    float dO = sdRoundBox(lf, bh - vec2(0.012 * boxH), 0.07 * boxH);
    col = mix(col, BEZEL_HI, fill(abs(dO) - 0.9 * pxs, pxs) * fill(-dS - 0.02 * boxH, pxs));
  }

  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
