#version 300 es
precision highp float;

// point_in_quad.glsl is inserted after the header by withIncludes:
// pointInQuad(p, q0, q1, q2, q3) and segDist(p, a, b).
// Portal composite (GL_Space px, y up): plain mirrored feed outside the scaled
// Portal_Quad, targets.grade inside, then the border on top (glow, cyan plate,
// red plate, white core). uScale == 0 outputs the pure feed.

uniform sampler2D uVideo;        // camera, top row first (as FeedPass)
uniform sampler2D uGrade;        // targets.grade, canvas size
uniform vec2 uQ0;                // scaled Portal_Quad corners, GL_Space px
uniform vec2 uQ1;
uniform vec2 uQ2;
uniform vec2 uQ3;
uniform float uScale;            // Portal_Scale
uniform vec2 uOffset;            // filmFrame(twos).offset, px (red plate; cyan = -offset)
uniform vec3 uRed;
uniform vec3 uCyan;
uniform vec3 uWhite;
in vec2 vUv;
out vec4 outColor;

const float CORE_HALF = 1.5;     // BORDER_CORE_HALF_PX
const float GLOW = 6.0;          // BORDER_GLOW_PX

float edgeDist(vec2 p) {
  return min(min(segDist(p, uQ0, uQ1), segDist(p, uQ1, uQ2)),
             min(segDist(p, uQ2, uQ3), segDist(p, uQ3, uQ0)));
}

// borderAlpha in portalBorder.ts: 1 inside the core, (1 - t)^2 over the glow, 0 beyond.
float borderA(float d) {
  float t = clamp((d - CORE_HALF) / GLOW, 0.0, 1.0);
  return (1.0 - t) * (1.0 - t);
}

// plateAlpha in portalBorder.ts: core only, 1 px antialiased edge.
float plateA(float d) {
  return 1.0 - smoothstep(CORE_HALF, CORE_HALF + 1.0, d);
}

void main() {
  // Identical to feed.frag.glsl, so pixels outside the portal match FeedPass.
  vec3 col = texture(uVideo, vec2(1.0 - vUv.x, 1.0 - vUv.y)).rgb;
  if (uScale > 0.0) {
    vec2 p = gl_FragCoord.xy; // pixel centre
    if (pointInQuad(p, uQ0, uQ1, uQ2, uQ3)) col = texelFetch(uGrade, ivec2(p), 0).rgb;
    float d = edgeDist(p);
    col = mix(col, uWhite, borderA(d) * step(CORE_HALF, d));  // glow under the plates
    col = mix(col, uCyan, plateA(edgeDist(p - uOffset)));     // cyan plate (grade's g/b at vUv - o)
    col = mix(col, uRed, plateA(edgeDist(p + uOffset)));      // red plate (grade's r at vUv + o)
    col = mix(col, uWhite, step(d, CORE_HALF));               // white core on top
  }
  outColor = vec4(col, 1.0);
}
