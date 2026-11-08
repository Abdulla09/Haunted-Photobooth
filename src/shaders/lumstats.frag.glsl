#version 300 es
precision highp float;

// One point sample per texel of a tiny (32x32) target: R = video luminance,
// G = person mask. Video and mask share the same top-row-first, unmirrored
// layout, so both are sampled at the raw UV (orientation does not matter
// for a histogram).
uniform sampler2D uVideo;
uniform sampler2D uMask;
in vec2 vUv;
out vec4 outColor;

void main() {
  float l = dot(texture(uVideo, vUv).rgb, vec3(0.299, 0.587, 0.114));
  float m = texture(uMask, vUv).r;
  outColor = vec4(l, m, 0.0, 1.0);
}
