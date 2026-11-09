#version 300 es
precision highp float;

// Halation source at 1/4 res: a 4x4 box average of the full-res image
// (four bilinear taps), then a soft threshold above uThreshold. Result in R.

uniform sampler2D uSrc;
uniform vec2 uSrcTexel;   // 1 / source size
uniform float uThreshold;
in vec2 vUv;
out vec4 outColor;

void main() {
  vec2 o = uSrcTexel;
  float l = 0.25 * (texture(uSrc, vUv + vec2(-o.x, -o.y)).g +
                    texture(uSrc, vUv + vec2( o.x, -o.y)).g +
                    texture(uSrc, vUv + vec2(-o.x,  o.y)).g +
                    texture(uSrc, vUv + vec2( o.x,  o.y)).g);
  float b = max(l - uThreshold, 0.0) / (1.0 - uThreshold);
  outColor = vec4(b, b, b, 1.0);
}
