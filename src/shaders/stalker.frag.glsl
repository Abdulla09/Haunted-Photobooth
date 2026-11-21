#version 300 es
precision highp float;

// Procedural stalker head: a matte near-black silhouette (#060506) with only
// a very faint cold rim light so the shape reads, no interior detail.
// uPart: 0 head, 1 jaw, 2 eye. The almond eyes are emissive: a burning
// pale core (#FFF4D8) going to an orange halo colour (#FF8A1E) toward the
// rim, scaled by uFlicker (stalkerMath.ts eyeFlicker, on twos); the bloom
// onto the surroundings is StalkerPass's screen-space glow
// (stalker_glow.frag.glsl). The grin: a thin, sharp slit along the jagged
// grin line (uGrin, model space before the jaw rotation, so it stays on both
// lips) with a dim orange glow, and the same dim glow on the cut faces
// inside the grin (vUv.y = 1) as the jaw opens; other cut faces are black.
// Neck tuck: as mummy.frag.glsl, below uNeckTuck.x the neck vanishes where
// the camera shows the clothing in front of it (skin_cloth.glsl), and it
// fades out at its bottom end (uNeckTuck.zw) in any case.
// Output is premultiplied.

uniform highp int uPart;
uniform vec3 uLightDir;
uniform float uFlicker;
uniform vec4 uGrin;   // y0, rise, half width, teeth amplitude
uniform vec2 uGrin2;  // teeth period, height beyond the corners
uniform vec3 uEyeCore;
uniform vec3 uEyeHalo;
uniform vec4 uNeckTuck;     // rest y: tuck start, full; bottom fade start, end
uniform sampler2D uVideo;   // camera, top-row-first, unmirrored
uniform sampler2D uMask;    // person mask, same orientation
uniform vec2 uViewport;     // target size, px
uniform int uOccluder;      // 1 when the mask is valid (segmenter)
uniform vec2 uClothPt[CLOTH_REFS];
in vec3 vNView;
in vec3 vPosView;
in vec3 vPosModel;
in vec2 vUv;
out vec4 outColor;
// skinScore / clothRefs / clothMatch / neutralScore: skin_cloth.glsl (inserted after the header).

const vec3 BODY = vec3(0.0235, 0.0196, 0.0235);   // #060506
const vec3 RIM = vec3(0.50, 0.58, 0.72);          // cold rim tint
const float RIM_GAIN = 0.11;
const vec3 MOUTH = vec3(0.40, 0.10, 0.018);       // dim orange glow in the grin
const vec3 EYE_RIM = vec3(0.70, 0.17, 0.02);

// stalker builder grinY.
float grinY(float x) {
  float ax = abs(x);
  if (ax >= uGrin.z) return uGrin2.y;
  float k = ax / uGrin.z;
  float ph = ax / uGrin2.x;
  float tri = 1.0 - 4.0 * abs(fract(ph) - 0.5);
  return uGrin.x + uGrin.y * pow(k, 2.6) + uGrin.w * tri * (1.0 - k * k * k);
}

// 0..1 where the camera shows the clothing at camera uv `vuv` (mummy.frag.glsl shirtAt).
float shirtAt(vec2 vuv, vec4 keys[CLOTH_REFS], float kw[CLOTH_REFS], float nRefs) {
  vec3 c = texture(uVideo, vuv).rgb;
  float cloth = nRefs > 0.5 ? clothMatch(c, keys, kw) : 1.0;
  cloth = max(cloth, smoothstep(0.02, 0.08, c.b - c.r));
  float skinC = skinScore(c) * (1.0 - neutralScore(c) * cloth);
  return smoothstep(0.35, 0.65, texture(uMask, vuv).r) * cloth * (1.0 - smoothstep(0.25, 0.6, skinC));
}

void main() {
  vec3 p = vPosModel;
  if (uPart == 2) {
    float t = clamp(vUv.y, 0.0, 1.0);
    vec3 col = mix(uEyeCore, uEyeHalo, smoothstep(0.2, 0.85, t));
    col = mix(col, EYE_RIM, smoothstep(0.86, 1.0, t));
    outColor = vec4(min(col * uFlicker, vec3(1.0)), 1.0);
    return;
  }

  // Neck tuck under the clothing.
  float alpha = smoothstep(uNeckTuck.w, uNeckTuck.z, p.y);
  if (p.y < uNeckTuck.x && uOccluder != 0) {
    vec2 uv = gl_FragCoord.xy / uViewport;
    vec2 vuv = vec2(1.0 - uv.x, 1.0 - uv.y);
    vec4 keys[CLOTH_REFS];
    float kw[CLOTH_REFS];
    clothRefs(uVideo, uMask, uClothPt, keys, kw);
    float nRefs = 0.0;
    for (int i = 0; i < CLOTH_REFS; i++) nRefs += kw[i];
    float tuck = 1.0 - smoothstep(uNeckTuck.y, uNeckTuck.x, p.y);
    alpha *= 1.0 - shirtAt(vuv, keys, kw, nRefs) * tuck;
  }
  if (alpha <= 0.01) discard;

  vec3 col = BODY;
  if (gl_FrontFacing) {
    vec3 n = normalize(vNView);
    vec3 v = normalize(-vPosView);
    float fres = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 3.0);
    float side = 0.45 + 0.55 * clamp(dot(n, uLightDir) + 0.3, 0.0, 1.0);
    col += RIM * RIM_GAIN * fres * side;

    float tag = vUv.y;
    float mouth = smoothstep(0.6, 0.9, tag);
    float cut = smoothstep(0.2, 0.4, tag);
    // Deep inside the mouth is black; only the band just behind the teeth smoulders.
    float front = smoothstep(2.5, 6.2, p.z);
    vec3 glow = mix(BODY, MOUTH * 0.55 * uFlicker, front * front);
    col = mix(col, BODY, cut * (1.0 - mouth));
    col = mix(col, glow, mouth);

    // The thin grin slit on the lips (front only).
    float ax = abs(p.x);
    if (ax < uGrin.z && p.z > 2.0 && tag < 0.25) {
      float k = ax / uGrin.z;
      float dy = abs(p.y - grinY(p.x));
      float w = 0.035 + 0.075 * (1.0 - k * k);
      float fw = max(fwidth(p.y) * 0.75, 1e-4);
      float slit = 1.0 - smoothstep(w - fw, w + fw, dy);
      col = mix(col, MOUTH * uFlicker * 1.15, slit);
    }
  }
  outColor = vec4(col * alpha, alpha);
}
