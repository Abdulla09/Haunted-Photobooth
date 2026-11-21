#version 300 es
precision highp float;

// Blood red panel: a flat, saturated red field (uCentre #D80F1A, deepening
// to uEdge #7A060C toward the far corners), centred a little toward the
// head, a very soft vignette, a faint darker floor at the bottom, and fine
// film grain that grows toward the bottom of the frame (bloodRedScene.ts
// grainAmount), re-seeded on twos (uGrainSeed). Minimalist: no halftone, no
// rays, no props, no camera image. Opaque.

uniform vec2 uRes;          // output size, px
uniform vec2 uCenter;       // head centre (eased), uv
uniform vec3 uCentre;       // field colour at the centre
uniform vec3 uEdge;         // field colour in the far corners
uniform vec2 uGrain;        // grain amplitude at the top, at the bottom
uniform vec2 uGrainSeed;    // grain offset, px (bloodRedScene.grainSeed)
in vec2 vUv;
out vec4 outColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// bloodRedScene.ts grainAmount.
float grainAmount(float y) {
  float k = max(0.0, 1.0 - clamp(y, 0.0, 1.0) / 0.6);
  return uGrain.x + (uGrain.y - uGrain.x) * k * k;
}

void main() {
  vec2 uv = vUv;
  float aspect = uRes.x / uRes.y;
  // Field: flat in the middle, deepening only toward the corners.
  vec2 c = mix(vec2(0.5, 0.55), uCenter, 0.3);
  vec2 d = (uv - c) * vec2(aspect / max(aspect, 1.0), 1.0);
  float r = length(d) * 1.41;
  float t = smoothstep(0.3, 1.15, r);
  vec3 col = mix(uCentre, uEdge, t * t * (0.6 + 0.4 * t));
  // Very soft vignette on top (multiplicative, keeps the hue).
  col *= 1.0 - 0.1 * smoothstep(0.55, 1.3, r);
  // Faint darker floor.
  col *= mix(0.8, 1.0, smoothstep(0.0, 0.24, uv.y));

  // Film grain: fine 1 px noise plus a softer 2 px layer, multiplicative so
  // the red stays red; stronger toward the bottom.
  vec2 px = floor(gl_FragCoord.xy) + uGrainSeed;
  float n1 = hash12(px) - 0.5;
  float n2 = hash12(floor(px * 0.5) + 17.0) - 0.5;
  float n = 0.65 * n1 + 0.35 * n2;
  float g = grainAmount(uv.y);
  col *= 1.0 + 2.0 * g * n;
  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
