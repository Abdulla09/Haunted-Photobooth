#version 300 es
precision highp float;

// Downsamples the mirrored camera image to luminance at 1/4 resolution.
// Four bilinear taps at +-1/4 output texel cover the 4x4 source block.

uniform sampler2D uVideo;
uniform vec2 uTexel; // 1 / output size
in vec2 vUv;
out vec4 outColor;

float lumaAt(vec2 uv) {
  // Mirrored video, flipped Y for GL orientation (same as feed.frag.glsl).
  vec3 c = texture(uVideo, vec2(1.0 - uv.x, 1.0 - uv.y)).rgb;
  return dot(c, vec3(0.299, 0.587, 0.114));
}

void main() {
  vec2 o = uTexel * 0.25;
  float l = 0.25 * (lumaAt(vUv + vec2(-o.x, -o.y)) + lumaAt(vUv + vec2(o.x, -o.y))
                  + lumaAt(vUv + vec2(-o.x, o.y)) + lumaAt(vUv + vec2(o.x, o.y)));
  outColor = vec4(l, l, l, 1.0);
}
