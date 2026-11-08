#version 300 es
precision highp float;

uniform sampler2D uVideo;
uniform vec2 uTexel;   // 1 / (half-resolution target size)
uniform int uRadius;   // 1
uniform vec2 uLumRange; // person luminance (lo, hi): robust 5th / 95th percentiles
uniform float uGamma;  // < 1 lifts shadows
uniform float uFloor;  // tone floor: normalized luminance is remapped into [uFloor, 1]
uniform vec3 uIndigo;
uniform vec3 uViolet;
uniform vec3 uLavender;
in vec2 vUv;
out vec4 outColor;

// Video is uploaded top-row-first; mirror X and flip Y to GL orientation.
vec3 fetchVideo(vec2 uv) {
  return texture(uVideo, vec2(1.0 - uv.x, 1.0 - uv.y)).rgb;
}

// Mean (xyz) and variance (w) of one quadrant, (radius + 1)^2 taps.
vec4 quadrant(vec2 uv, vec2 dir) {
  vec3 sum = vec3(0.0);
  float sumSq = 0.0;
  float n = 0.0;
  for (int j = 0; j <= 3; j++) {
    if (j > uRadius) break;
    for (int i = 0; i <= 3; i++) {
      if (i > uRadius) break;
      vec3 c = fetchVideo(uv + vec2(float(i), float(j)) * dir * uTexel);
      float l = dot(c, vec3(0.299, 0.587, 0.114));
      sum += c;
      sumSq += l * l;
      n += 1.0;
    }
  }
  vec3 mean = sum / n;
  float lm = dot(mean, vec3(0.299, 0.587, 0.114));
  return vec4(mean, max(sumSq / n - lm * lm, 0.0));
}

void main() {
  vec4 q0 = quadrant(vUv, vec2(-1.0, -1.0));
  vec4 q1 = quadrant(vUv, vec2(1.0, -1.0));
  vec4 q2 = quadrant(vUv, vec2(-1.0, 1.0));
  vec4 q3 = quadrant(vUv, vec2(1.0, 1.0));

  vec4 best = q0;
  if (q1.w < best.w) best = q1;
  if (q2.w < best.w) best = q2;
  if (q3.w < best.w) best = q3;

  // Brightness normalization (strictly after Kuwahara): stretch the person's
  // luminance range to 0..1, lift with gamma, then raise into a tone floor so
  // faces of every skin tone land in the mid / high bands.
  float l = dot(best.rgb, vec3(0.299, 0.587, 0.114));
  float span = max(uLumRange.y - uLumRange.x, 1e-3);
  float ln = pow(clamp((l - uLumRange.x) / span, 0.0, 1.0), uGamma);
  float lt = mix(uFloor, 1.0, ln);

  // 5 flat, hard bands; the darkest band is a deep violet, never midnight.
  float bandIdx = min(floor(lt * 5.0), 4.0);
  vec3 c = mix(uIndigo, uViolet, 0.6);
  if (bandIdx > 0.5) c = uViolet;
  if (bandIdx > 1.5) c = mix(uViolet, uLavender, 0.33);
  if (bandIdx > 2.5) c = mix(uViolet, uLavender, 0.66);
  if (bandIdx > 3.5) c = uLavender;

  // Alpha carries the normalized luminance for the ink edge detector.
  outColor = vec4(c, ln);
}
