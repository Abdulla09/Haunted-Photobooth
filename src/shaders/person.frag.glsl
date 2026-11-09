#version 300 es
precision highp float;

uniform sampler2D uStyled;   // flat cloak bands (rgb) + normalized luminance (a), half-res, NEAREST
uniform sampler2D uLum;      // same texture through a LINEAR sampler (smooth luminance for edges)
uniform sampler2D uMask;     // R8 person mask, unmirrored, top-row-first
uniform vec2 uTexel;         // 1 / output size
uniform vec2 uInkEdge;       // Sobel magnitude smoothstep (start, full ink)
uniform int uHasSegmenter;
uniform vec3 uInk;
uniform vec3 uLight;         // rim line
uniform vec3 uHalo;          // outer halo colour
uniform float uRimWidth;     // rim line width, output px
uniform float uHaloAlpha;    // peak halo alpha
in vec2 vUv;
out vec4 outColor;

// Raw (bilinear) mask; inferred on the unmirrored frame: mirror X, flip Y.
float maskRaw(vec2 uv) {
  return texture(uMask, vec2(1.0 - uv.x, 1.0 - uv.y)).r;
}

float lumAt(vec2 uv) {
  return texture(uLum, uv).a;
}

// 3x3 Sobel of normalized luminance with output-resolution texel offsets.
vec2 sobel(vec2 uv) {
  vec2 t = uTexel;
  float tl = lumAt(uv + vec2(-t.x,  t.y));
  float tc = lumAt(uv + vec2( 0.0,  t.y));
  float tr = lumAt(uv + vec2( t.x,  t.y));
  float ml = lumAt(uv + vec2(-t.x,  0.0));
  float mr = lumAt(uv + vec2( t.x,  0.0));
  float bl = lumAt(uv + vec2(-t.x, -t.y));
  float bc = lumAt(uv + vec2( 0.0, -t.y));
  float br = lumAt(uv + vec2( t.x, -t.y));
  float gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
  float gy = (tl + 2.0 * tc + tr) - (bl + 2.0 * bc + br);
  return vec2(gx, gy);
}

// Thin ink lines on luminance edges only (never on dark fills): gradient
// magnitude above threshold, thinned by non-max suppression along the
// gradient direction so lines stay 1-2 output pixels wide.
float inkEdge(vec2 uv) {
  vec2 g = sobel(uv);
  float mag = length(g);
  float ink = smoothstep(uInkEdge.x, uInkEdge.y, mag);
  if (ink <= 0.0) return 0.0;
  vec2 d = (g / mag) * uTexel;
  float magP = length(sobel(uv + d));
  float magN = length(sobel(uv - d));
  // Small tolerance keeps ties (bilinear plateaus) so lines do not break up.
  return (mag + 1e-3 >= magP && mag + 1e-3 >= magN) ? ink : 0.0;
}

void main() {
  vec3 color = texture(uStyled, vUv).rgb;
  float ink = inkEdge(vUv);

  if (uHasSegmenter == 0) {
    outColor = vec4(mix(color, uInk, ink), 1.0); // full frame cloak, ink lines, no rim
    return;
  }

  // Signed distance to the mask edge in output px (+ inside), from the mask
  // value and its gradient (y up after the flip in maskRaw).
  float m = maskRaw(vUv);
  vec2 t2 = 2.0 * uTexel;
  vec2 grad = vec2(maskRaw(vUv + vec2(t2.x, 0.0)) - maskRaw(vUv - vec2(t2.x, 0.0)),
                   maskRaw(vUv + vec2(0.0, t2.y)) - maskRaw(vUv - vec2(0.0, t2.y))) * 0.25; // per px
  float gLen = length(grad);
  float sd = gLen > 1e-4 ? (m - 0.5) / gLen : (m > 0.5 ? 1e3 : -1e3);
  float cover = clamp(0.5 + sd, 0.0, 1.0);

  vec4 inside = vec4(0.0);
  if (cover > 0.0) {
    vec3 c = mix(color, uInk, ink);
    // Backlit rim: thin light line just inside the edge, strongest where the
    // outward normal points up.
    vec2 n = gLen > 1e-4 ? -grad / gLen : vec2(0.0, 1.0);
    float up = mix(0.2, 1.0, smoothstep(-0.35, 0.75, n.y));
    float rim = clamp(uRimWidth + 0.5 - sd, 0.0, 1.0) * up;
    c = mix(c, uLight, rim);
    inside = vec4(c * cover, cover);
  }

  vec4 halo = vec4(0.0);
  if (cover < 1.0) {
    // Soft outer halo: mask coverage on rings around the pixel.
    float ringSum = 0.0;
    for (int k = 0; k < 8; k++) {
      float a = float(k) * 0.78539816 + 0.3926991;
      vec2 d = vec2(cos(a), sin(a)) * uTexel;
      ringSum += smoothstep(0.35, 0.65, maskRaw(vUv + d * 4.0)) * 1.0;
      ringSum += smoothstep(0.35, 0.65, maskRaw(vUv + d * 10.0)) * 0.75;
      ringSum += smoothstep(0.35, 0.65, maskRaw(vUv + d * 18.0)) * 0.5;
      ringSum += smoothstep(0.35, 0.65, maskRaw(vUv + d * 30.0)) * 0.3;
    }
    float g = clamp(ringSum / (8.0 * 2.55) * 2.0, 0.0, 1.0);
    g = g * g * uHaloAlpha;
    halo = vec4(uHalo * g, g);
  }

  outColor = inside + halo * (1.0 - inside.a);
}
