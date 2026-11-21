#version 300 es
precision highp float;

// Analog horror (background id 'cursedTv'): the whole portal is a dead
// analog channel glowing in a dark room. Dim cold grey-blue snow with a
// slight green cast, horizontally smeared like a real tuner, scanlines, a
// slow dark roll bar drifting up, small vertical hold jitter with a rare slip
// (cursedTvScene.holdOffset), line wobble, chroma bleed (colour smeared to
// the right of the luma), VHS tracking noise along the bottom, a faint glow
// behind the head, the picture falling off to black at the edges (no bezel).
// Now and then a ghost image shows through the noise for a few frames
// (cursedTvScene.ghostUniform): a dark blurry face, a standing figure, or an
// empty hallway receding behind the person. Everything changes on twos. No
// text, no halftone, no ink, no camera image. Opaque. Units: fh = frame
// heights, y up. scene_noise.glsl is inserted after the header.

uniform vec2 uRes;          // output size, px
uniform vec2 uCenter;       // head centre (eased), uv
uniform vec4 uBox;          // portal box, uv: x0, y0, x1, y1
uniform float uTwos;        // 12 fps frame index
uniform float uMoonR;       // head-scaled radius, fh (nightScene.moonRadiusFh): glow size
uniform vec4 uGhost;        // cursedTvScene.ghostUniform: kind, strength, x01, seed
uniform float uHold;        // cursedTvScene.holdOffset, box heights
in vec2 vUv;
out vec4 outColor;

const vec3 TINT = vec3(0.60, 0.72, 0.75);   // cold grey-blue phosphor, slight green

// Low-frequency picture (luma 0..1) at screen point s (box heights from the
// box centre, y up): the faint glow behind the head, the roll bar and the ghost.
float picture(vec2 s, vec2 head, vec2 boxHalf, float t) {
  float hr = length((s - head) / vec2(1.3, 1.0)) / max(uMoonR, 0.05);
  float l = 0.21 + 0.12 * exp(-hr * hr * 0.25);
  // Slow roll bar drifting up the picture (one pass every 9 s).
  float yb = s.y / (2.0 * boxHalf.y) + 0.5;
  float bar = fract(yb - t / 9.0);
  l *= 1.0 - 0.35 * smoothstep(0.0, 0.08, bar) * smoothstep(0.2, 0.1, bar);
  int kind = int(uGhost.x + 0.5);
  float g = uGhost.y;
  if (kind == 1) {
    // Dark blurry face beside the person: head oval, eye sockets, open mouth.
    vec2 c = vec2((uGhost.z - 0.5) * 2.0 * boxHalf.x, 0.08);
    vec2 q = (s - c) / 0.34;
    float face = smoothstep(1.0, 0.55, length(q / vec2(0.72, 1.0)));
    float eyes = smoothstep(0.2, 0.06, length(vec2(abs(q.x) - 0.26, q.y - 0.12) / vec2(1.0, 0.8)));
    float mouth = smoothstep(0.2, 0.05, length((q - vec2(0.0, -0.42)) / vec2(1.3, 0.75)));
    float cheeks = smoothstep(0.35, 0.1, length(vec2(abs(q.x) - 0.3, q.y + 0.12)));
    l = mix(l, l * 0.45 + 0.05 * cheeks, face * g);
    l *= 1.0 - 0.8 * g * max(eyes, mouth);
  } else if (kind == 2) {
    // A tall standing figure, very soft, darker than the picture.
    vec2 c = vec2((uGhost.z - 0.5) * 2.0 * boxHalf.x, -0.38);
    vec2 q = s - c;
    // Narrow legs widening to sloped shoulders, a thin neck, legs dissolving into the noise.
    float w = mix(0.016, 0.042, smoothstep(0.05, 0.52, q.y)) * (1.0 - 0.72 * smoothstep(0.54, 0.6, q.y));
    float body = smoothstep(0.018, -0.006, abs(q.x) - w) * smoothstep(0.0, 0.25, q.y) * smoothstep(0.63, 0.6, q.y);
    float headF = smoothstep(0.045, 0.02, length((q - vec2(0.004, 0.67)) / vec2(0.78, 1.0)));
    l *= 1.0 - 0.75 * g * max(body, headF);
  } else if (kind == 3) {
    // Empty hallway receding to a lit end behind the person.
    vec2 d = s - head * vec2(1.0, 0.8);
    float k = max(abs(d.x) / 0.55, abs(d.y) / 0.42);
    float z = 1.0 / max(k, 0.02);                 // depth along the hall
    float wall = step(abs(d.y) / 0.42, abs(d.x) / 0.55);
    float shade = mix(0.55, 0.85, wall) * clamp(0.25 + 0.2 * z, 0.0, 1.0);
    float doors = smoothstep(0.08, 0.0, abs(fract(z * 0.9) - 0.5) - 0.42) * wall;
    float end = smoothstep(0.24, 0.16, k);
    float hall = shade * (1.0 - 0.6 * doors) + 0.25 * end;
    l = mix(l, hall * 0.7 + 0.04, g * 0.8);
  }
  return l;
}

void main() {
  vec2 px = gl_FragCoord.xy;
  float pxs = 1.0 / uRes.y;
  float aspect = uRes.x / uRes.y;
  vec2 f = px * pxs;
  vec2 box0 = vec2(uBox.x * aspect, uBox.y);
  vec2 boxS = vec2(max(uBox.z - uBox.x, 0.05) * aspect, max(uBox.w - uBox.y, 0.05));
  float boxH = boxS.y;
  float tw = uTwos;
  float t = tw / 12.0;
  vec2 cen = box0 + 0.5 * boxS;
  vec2 s = (f - cen) / boxH;                    // screen, box heights from the centre
  vec2 boxHalf = 0.5 * boxS / boxH;
  vec2 head = (uCenter * vec2(aspect, 1.0) - cen) / boxH;

  // Vertical hold: the whole picture jumps (on twos).
  s.y -= uHold;
  float yb = s.y + 0.5;                         // 0 at the bottom of the box
  // Scanline index (about 3 px per line) after the hold offset.
  float LINE = 3.0 * pxs / boxH;
  float line = floor(s.y / LINE);
  // Line wobble, and VHS tracking tear along the bottom.
  float wob = (snNoise(vec2(line * 0.07, t * 3.0)) - 0.5) * 0.004;
  float trackH = 0.13 + 0.05 * snNoise(vec2(t * 0.8, 2.0));
  float inTrack = smoothstep(trackH, trackH - 0.02, yb);
  wob += inTrack * (snHash(vec2(line, tw)) - 0.5) * 0.04;
  s.x += wob;

  // Picture with chroma bleed: colour sampled a little to the left (smears right).
  float l = picture(s, head, boxHalf, t);
  float lc = picture(s - vec2(0.012, 0.0), head, boxHalf, t);

  // Snow: per-line noise smeared horizontally, re-rolled each twos frame.
  float sx = s.x / (1.6 * pxs / boxH);
  float n0 = snHash(vec2(floor(sx), line + tw * 131.0));
  float n1 = snHash(vec2(floor(sx) + 1.0, line + tw * 131.0));
  float snow = mix(n0, n1, smoothstep(0.0, 1.0, fract(sx)));
  snow = 0.75 * snow + 0.25 * snHash(vec2(floor(sx * 0.5), line * 0.5 + tw * 17.0));
  // Sparse bright specks.
  float speck = step(0.985, snHash(vec2(floor(sx * 0.7), line + tw * 57.0)));
  float lum = l * (0.25 + 1.7 * snow * snow) + 0.25 * speck;

  // Tracking band: bright broken streaks and heavier noise.
  {
    float streak = step(0.8, snHash(vec2(line, tw * 3.0))) * step(0.5, snNoise(vec2(s.x * 30.0 + tw * 7.0, line)));
    lum = mix(lum, 0.15 + 0.4 * snow + 0.35 * streak, inTrack * 0.85);
  }

  // Scanlines (dark gap between lines), and a per-frame brightness flicker.
  float lf = fract(s.y / LINE);
  lum *= mix(0.6, 1.0, smoothstep(0.0, 0.35, lf) * smoothstep(1.0, 0.65, lf));
  lum *= 0.94 + 0.08 * snHash1(tw * 0.37);

  // Colour: luma in the cold tint, chroma from the bled sample (slightly green / blue).
  vec3 col = TINT * lum;
  col += vec3(-0.02, 0.012, 0.03) * (lc - l) * 6.0 + vec3(-0.004, 0.006, 0.008) * lc;

  // The glow falls off toward the box edges (curved tube in a dark room).
  vec2 e = s / (boxHalf + 0.04);
  float edge = 1.0 - smoothstep(0.7, 1.3, length(e * vec2(0.9, 1.0)));
  col *= mix(0.2, 1.0, edge);
  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
