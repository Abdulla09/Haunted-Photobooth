// Point_In_Quad_Test, mirrored by geometry.ts pointInQuadGlslRef. Keep both in sync (source-lock test).
float pqCross(vec2 a, vec2 b, vec2 p) { return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x); }
bool pointInQuad(vec2 p, vec2 q0, vec2 q1, vec2 q2, vec2 q3) {
  // Twice the signed area as the diagonal cross product: translation-invariant, so small
  // quads far from the origin keep their sign in float (no shoelace cancellation).
  float area2 = (q2.x - q0.x) * (q3.y - q1.y) - (q2.y - q0.y) * (q3.x - q1.x);
  if (area2 == 0.0) return false;
  float s = sign(area2);
  return s * pqCross(q0, q1, p) >= 0.0 && s * pqCross(q1, q2, p) >= 0.0
      && s * pqCross(q2, q3, p) >= 0.0 && s * pqCross(q3, q0, p) >= 0.0;
}
float segDist(vec2 p, vec2 a, vec2 b) {
  vec2 ab = b - a;
  float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
  return length(p - a - t * ab);
}
