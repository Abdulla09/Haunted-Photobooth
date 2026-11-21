#version 300 es
precision highp float;

// Stalker eye bloom (StalkerPass), additive over the composited head: per
// eye a soft orange halo (two falloffs: a tight gaussian and a wide
// exponential tail) and a small hot core, centred on the projected eye
// (uEye[i].xy, px), sized by uEye[i].z (px), weighted by uEye[i].w (0 when
// the eye faces away). Alpha 0 (colour only).

uniform vec4 uEye[2];
uniform vec3 uCore;
uniform vec3 uHalo;
uniform float uFlicker;
uniform vec2 uAspectEye; // almond stretch: horizontal / vertical falloff scale
out vec4 outColor;

void main() {
  vec3 col = vec3(0.0);
  for (int i = 0; i < 2; i++) {
    vec4 e = uEye[i];
    if (e.w <= 0.0 || e.z <= 0.0) continue;
    vec2 d = (gl_FragCoord.xy - e.xy) / (e.z * uAspectEye);
    float r2 = dot(d, d);
    float r = sqrt(r2);
    float halo = 0.55 * exp(-r2 * 1.6) + 0.22 * exp(-r * 1.25);
    float core = exp(-r2 * 14.0);
    col += e.w * (uHalo * halo + uCore * core * 0.35);
  }
  outColor = vec4(col * uFlicker, 0.0);
}
