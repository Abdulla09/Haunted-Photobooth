#version 300 es
precision highp float;

uniform sampler2D uStyled;   // flat tone bands (rgb) + normalized luminance (a), half-res, NEAREST
uniform sampler2D uLum;      // same texture through a LINEAR sampler (smooth luminance for edges)
uniform sampler2D uMask;     // R8 person mask, unmirrored, top-row-first
uniform vec2 uTexel;         // 1 / output size
uniform vec2 uInkEdge;       // Sobel magnitude smoothstep (start, full ink)
uniform int uHasSegmenter;
uniform vec3 uInk;           // midnight
uniform vec3 uMint;          // ghost mint
in vec2 vUv;
out vec4 outColor;

// Mask is inferred on the unmirrored frame: mirror X, flip Y.
float maskAt(vec2 uv) {
  float m = texture(uMask, vec2(1.0 - uv.x, 1.0 - uv.y)).r;
  return smoothstep(0.45, 0.55, m);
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
    outColor = vec4(mix(color, uInk, ink), 1.0); // full frame, ink lines, no glow
    return;
  }

  float m = maskAt(vUv);

  // Silhouette: hard mint line at the mask edge, ink line just inside it.
  float mintLine = 0.0;
  float inkLine = 0.0;
  float ringSum = 0.0;
  float ringW = 0.0;
  for (int k = 0; k < 8; k++) {
    float a = float(k) * 0.78539816;
    vec2 d = vec2(cos(a), sin(a));
    if (m > 0.5) {
      if (maskAt(vUv + d * 2.0 * uTexel) <= 0.5) mintLine = 1.0;
      if (maskAt(vUv + d * 4.0 * uTexel) <= 0.5) inkLine = 1.0;
    } else {
      ringSum += maskAt(vUv + d * 6.0 * uTexel) * 1.0;
      ringSum += maskAt(vUv + d * 12.0 * uTexel) * 0.8;
      ringSum += maskAt(vUv + d * 20.0 * uTexel) * 0.6;
      ringW += 2.4;
    }
  }

  if (m > 0.5) {
    vec3 c = color;
    c = mix(c, uInk, max(ink, inkLine));
    c = mix(c, uMint, mintLine);
    outColor = vec4(c, 1.0);
  } else {
    // Soft outer glow falling off away from the silhouette (premultiplied).
    float g = clamp(ringSum / ringW * 2.2, 0.0, 1.0);
    g = g * g * 0.85;
    outColor = vec4(uMint * g, g);
  }
}
