#version 300 es
precision highp float;

// Composites the resolved (antialiased, premultiplied) hat over the scene
// and darkens a soft band on the face right under the brim's front edge
// (the brim's shadow, -40% at the edge). The edge is a quadratic through
// three projected brim-edge points A (one side), C (front centre), B (other
// side); "down" points from the edge toward the face. Pixels in GL px.

uniform sampler2D uHat;
uniform vec2 uResolution;
uniform int uShadowOn;
uniform vec2 uShadowA;
uniform vec2 uShadowB;
uniform vec2 uShadowC;
uniform vec2 uShadowDown;    // unit
uniform float uShadowDepth;  // px
uniform float uShadowAlpha;
in vec2 vUv;
out vec4 outColor;

const float SHADOW_SOFT_START = 0.35;  // fraction of the depth that stays at full strength
const float SHADOW_ABOVE      = 0.3;   // the band also reaches this far above the edge (under the hat)

void main() {
  vec4 hat = texture(uHat, vUv);
  float shadow = 0.0;
  if (uShadowOn != 0) {
    vec2 p = gl_FragCoord.xy;
    vec2 ab = uShadowB - uShadowA;
    float len2 = max(dot(ab, ab), 1.0);
    float t = dot(p - uShadowA, ab) / len2;
    vec2 dn = uShadowDown;
    float sag = dot(uShadowC - 0.5 * (uShadowA + uShadowB), dn);
    float edge = mix(dot(uShadowA, dn), dot(uShadowB, dn), t) + 4.0 * t * (1.0 - t) * sag;
    float dist = dot(p, dn) - edge; // > 0 below the edge
    float depth = max(uShadowDepth, 1.0);
    float vert = smoothstep(-SHADOW_ABOVE * depth, 0.0, dist) * (1.0 - smoothstep(SHADOW_SOFT_START * depth, depth, dist));
    float lateral = smoothstep(-0.12, 0.08, t) * (1.0 - smoothstep(0.92, 1.12, t));
    shadow = uShadowAlpha * vert * lateral;
  }
  // Hat over a black, partly transparent shadow (both premultiplied).
  outColor = hat + vec4(0.0, 0.0, 0.0, shadow) * (1.0 - hat.a);
}
