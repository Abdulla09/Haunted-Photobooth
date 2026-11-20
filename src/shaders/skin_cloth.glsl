// Skin tone and clothing-colour tests, shared by comic_figure.frag.glsl and
// skull.frag.glsl (inserted after the header). Keep in sync with
// SKIN_TONE (skinTone.ts) and CLOTH_TONE / clothDistance (clothTone.ts).

// Skin: BT.601 full-range chroma box, 8-bit units.
const vec2  SKIN_CB = vec2(77.0, 127.0);
const vec2  SKIN_CR = vec2(133.0, 173.0);
const float SKIN_SOFT = 6.0;
const vec2  SKIN_SHADOW = vec2(0.16, 0.28); // luminance: fully shadow below .x, none above .y
// Clothing references (clothTone.ts).
const int   CLOTH_REFS = 12;
const float CLOTH_LUMA_W = 0.25;        // pixel lighter than the reference
const float CLOTH_LUMA_W_DARKER = 0.45; // pixel darker than the reference
const vec2  CLOTH_LIGHT_REF = vec2(0.5, 0.7);     // light neutral reference: luminance range
const vec2  CLOTH_LIGHT_DARKER = vec2(0.3, 0.6);  // its darker weight before / after the knee
const float CLOTH_LIGHT_KNEE = 0.7;               // log ratio
const vec2  CLOTH_NEUTRAL = vec2(0.06, 0.09);     // saturation: neutral below .x, not above .y
const float CLOTH_OFFSET = 0.03;
const vec2  CLOTH_MATCH = vec2(0.2, 0.3);
const float CLOTH_LOOSE = 1.6;                    // match distances for pixels connected to the shirt below
const float CLOTH_MASK_MIN = 0.5;
const float CLOTH_SKIN_MAX = 0.5;

float scLuma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
// (Cb - 128, Cr - 128) / 255.
vec2 scChroma(vec3 c) {
  return vec2(-0.168736 * c.r - 0.331264 * c.g + 0.5 * c.b, 0.5 * c.r - 0.418688 * c.g - 0.081312 * c.b);
}
float boxStep(float v, vec2 r, float soft) {
  return smoothstep(r.x - 0.5 * soft, r.x + 0.5 * soft, v) * (1.0 - smoothstep(r.y - 0.5 * soft, r.y + 0.5 * soft, v));
}
float skinScore(vec3 c) {
  vec2 ch = 128.0 + 255.0 * scChroma(c);
  return boxStep(ch.x, SKIN_CB, SKIN_SOFT) * boxStep(ch.y, SKIN_CR, SKIN_SOFT);
}
float shadowScore(vec3 c) { return 1.0 - smoothstep(SKIN_SHADOW.x, SKIN_SHADOW.y, scLuma(c)); }

// 0..1 neutral (clothTone.ts neutralScore).
float neutralScore(vec3 c) {
  return 1.0 - smoothstep(CLOTH_NEUTRAL.x, CLOTH_NEUTRAL.y, length(scChroma(c)) / (scLuma(c) + CLOTH_OFFSET));
}

// Shading-tolerant colour key: (log luminance, chroma / luminance).
vec3 clothKey(vec3 c) {
  float k = scLuma(c) + CLOTH_OFFSET;
  return vec3(log(k), scChroma(c) / k);
}
// Distance of a pixel key from a reference key (clothTone.ts clothDistance);
// kr.w = the reference's light-neutral score (lightRefScore).
float clothDist(vec3 kc, vec4 kr) {
  float lr = kc.x - kr.x;
  float dl = CLOTH_LUMA_W * lr;
  if (lr < 0.0) {
    vec2 wd = mix(vec2(CLOTH_LUMA_W_DARKER), CLOTH_LIGHT_DARKER, kr.w);
    dl = wd.x * min(-lr, CLOTH_LIGHT_KNEE) + wd.y * max(-lr - CLOTH_LIGHT_KNEE, 0.0);
  }
  return length(vec3(dl, kc.yz - kr.yz));
}

// Reference keys from the camera at pts (camera uv, x < 0 = unused); w = 1 for a valid reference.
void clothRefs(sampler2D video, sampler2D mask, vec2 pts[CLOTH_REFS], out vec4 keys[CLOTH_REFS], out float w[CLOTH_REFS]) {
  for (int i = 0; i < CLOTH_REFS; i++) {
    keys[i] = vec4(0.0);
    w[i] = 0.0;
    if (pts[i].x < 0.0) continue;
    vec3 c = texture(video, pts[i]).rgb;
    float neutral = neutralScore(c);
    if (texture(mask, pts[i]).r > CLOTH_MASK_MIN && (skinScore(c) < CLOTH_SKIN_MAX || neutral > 0.5)) {
      keys[i] = vec4(clothKey(c), smoothstep(CLOTH_LIGHT_REF.x, CLOTH_LIGHT_REF.y, scLuma(c)) * neutral);
      w[i] = 1.0;
    }
  }
}

// 0..1: match of c against the closest reference (0 without references); scale widens the match distances.
float clothMatchScaled(vec3 c, vec4 keys[CLOTH_REFS], float w[CLOTH_REFS], float scale) {
  vec3 k = clothKey(c);
  float d = 1e3;
  for (int i = 0; i < CLOTH_REFS; i++) if (w[i] > 0.5) d = min(d, clothDist(k, keys[i]));
  return 1.0 - smoothstep(CLOTH_MATCH.x * scale, CLOTH_MATCH.y * scale, d);
}
float clothMatch(vec3 c, vec4 keys[CLOTH_REFS], float w[CLOTH_REFS]) { return clothMatchScaled(c, keys, w, 1.0); }
