/** MediaPipe's face projection: vertical FOV 63 degrees, near 1, far 10000. */
export const FACE_FOVY_RAD = (63 * Math.PI) / 180;
export const FACE_NEAR = 1;
export const FACE_FAR = 10000;

/** out = a * b (column-major 4x4). `out` must not alias `a` or `b`. */
export function mulMat4(a: ArrayLike<number>, b: ArrayLike<number>, out: Float32Array): Float32Array {
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

/** OpenGL perspective projection (camera looking down -Z). */
export function perspectiveMat4(fovyRad: number, aspect: number, near: number, far: number, out: Float32Array): Float32Array {
  const f = 1 / Math.tan(fovyRad / 2);
  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) / (near - far);
  out[11] = -1;
  out[14] = (2 * far * near) / (near - far);
  return out;
}

/**
 * Normal matrix (column-major 3x3) of a 4x4's upper 3x3: inverse transpose,
 * rescaled so a pure rotation * uniform scale gives the rotation. Returns
 * false (out untouched) when singular.
 */
export function normalMat3(m: ArrayLike<number>, out: Float32Array): boolean {
  const a = m[0], b = m[4], c = m[8];
  const d = m[1], e = m[5], f = m[9];
  const g = m[2], h = m[6], i = m[10];
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!(Math.abs(det) > 1e-12)) return false;
  // Inverse transpose = cofactor matrix / det; column-major cofactors.
  const s = Math.cbrt(Math.abs(det)) / det; // removes the uniform scale
  // out[col * 3 + row] = cofactor(row, col).
  out[0] = A * s; out[3] = B * s; out[6] = C * s;
  out[1] = -(b * i - c * h) * s; out[4] = (a * i - c * g) * s; out[7] = -(a * h - b * g) * s;
  out[2] = (b * f - c * e) * s; out[5] = -(a * f - c * d) * s; out[8] = (a * e - b * d) * s;
  return true;
}
