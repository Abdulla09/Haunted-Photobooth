/*
 * Procedural Spider-Noir fedora (pure, no GL).
 *
 * Hat space (cm): origin at the centre of the crown base on the brim top,
 * +Y up, +Z toward the front of the hat (= the face's +Z, toward the camera),
 * +X to the side. The mesh is symmetric about x = 0, so it can be fed
 * unchanged through the mirrored face matrix (see inference/poseMath).
 * HAT_PLACEMENT maps hat space into MediaPipe's canonical face space.
 *
 * The hat is one closed shell built from rings around the oval (angle theta:
 * 0 = front, +90 deg = +X): crown (pole at the top) -> band top lip -> band
 * wall -> brim top, edge roll and underside -> flat cap closing the head
 * opening (pole at the bottom). Each part has its own vertices so normals
 * break crisply at the crown/band/brim corners and the material can change;
 * the parts meet on exactly equal positions, so the shell is watertight once
 * coincident vertices are welded.
 */

export type V3 = [number, number, number];

/** Hat -> canonical face space: T(offset) * Rx(tilt, + = front down) * scale. Tune here. */
export const HAT_PLACEMENT = {
  /**
   * Crown base centre (brim top) in face space, cm. Landmark 10 (forehead top) is at about y = +8.
   * Seated low and back on the head so the front brim edge rests on top of the goggle frames.
   */
  offset: [0, 8.1, -5] as readonly [number, number, number],
  /** Forward tilt in degrees: the front brim drops over the brow. */
  tiltDeg: 8,
  scale: 1,
};

/**
 * Proportions follow the Spider-Noir close-up: crown about the head width
 * including the hair (canonical temple-to-temple is ~15 cm; the crown sits
 * behind the face, so it projects smaller), brim total width ~1.5x the
 * head on screen, crown ~0.45 face heights above the band, narrow brim.
 */
export const FEDORA = {
  /** Ring resolution around the oval. */
  segments: 72,
  /** Crown half extents at the band (17.6 x 20.6 cm: head plus hair). */
  halfWidth: 8.8,
  halfDepth: 10.3,
  /** Crown height above the brim, before the crease. */
  crownHeight: 11,
  /** Crown cross-section scale at the top. */
  topScale: 0.86,
  /** Slight dome of the top before the crease. */
  topDome: 0.3,
  /** Shoulder rounding: height (cm) and inset (oval-scale units). */
  shoulderHeight: 1.6,
  shoulderInset: 0.2,
  /** Centre crease (front-to-back groove): depth at the front / back, gaussian sigma across x. */
  creaseFront: 2.5,
  creaseBack: 1.6,
  creaseSigma: 1.9,
  /** Front pinches: inward depth, angle from the front, angular sigma. */
  pinchDepth: 1.4,
  pinchAngleDeg: 38,
  pinchSigmaDeg: 22,
  /** Band: height above the brim and outward offset from the crown. */
  bandHeight: 2.5,
  bandOffset: 0.25,
  /** Brim width from the crown base along the oval normal: front/back and sides. */
  brimFront: 3.6,
  brimSide: 4.7,
  brimThickness: 0.35,
  /** Outer edge height relative to the crown base: front snapped down, back/sides up. */
  brimFrontDrop: 1.4,
  brimUp: 1.0,
} as const;

export const MAT_FELT = 0;
export const MAT_BAND = 1;

export interface MeshData {
  /** xyz per vertex. */
  positions: Float32Array;
  /** Unit xyz per vertex (smooth within each part). */
  normals: Float32Array;
  /** Material id per vertex (MAT_FELT, MAT_BAND). */
  materials: Float32Array;
  indices: Uint16Array;
}

const TAU = Math.PI * 2;
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const wrapAngle = (a: number): number => a - TAU * Math.round(a / TAU);

/** Outward horizontal unit normal of the band oval at theta. */
function ovalNormal(theta: number): [number, number] {
  const nx = Math.sin(theta) / FEDORA.halfWidth;
  const nz = Math.cos(theta) / FEDORA.halfDepth;
  const l = Math.hypot(nx, nz);
  return [nx / l, nz / l];
}

/** Crown cross-section scale at height y (1 at the brim, topScale at crownHeight). */
function taper(y: number): number {
  return 1 - (1 - FEDORA.topScale) * (y / FEDORA.crownHeight);
}

/**
 * Crown point at oval scale rho and height y, with the crease and pinches.
 * topW in [0, 1]: how much of the crease applies (1 on the top, fading over the shoulder, 0 on the walls).
 */
function crownPoint(theta: number, rho: number, y: number, topW: number): V3 {
  const F = FEDORA;
  const s = Math.sin(theta);
  const c = Math.cos(theta);
  let x = F.halfWidth * rho * s;
  let z = F.halfDepth * rho * c;
  let yy = y;
  // Crease: groove along x = 0, front to back, deeper at the front.
  if (topW > 0) {
    const zn = clamp(z / (F.halfDepth * F.topScale), -1, 1);
    const depth = mix(F.creaseBack, F.creaseFront, (zn + 1) / 2);
    yy -= depth * Math.exp(-(x * x) / (2 * F.creaseSigma * F.creaseSigma)) * topW;
  }
  // Pinches: inward dents front-left / front-right, upper half; scale with rho on the top so nothing folds.
  const hw = smoothstep(0.45 * F.crownHeight, 0.85 * F.crownHeight, y);
  if (hw > 0) {
    const sig = (F.pinchSigmaDeg * Math.PI) / 180;
    const pa = (F.pinchAngleDeg * Math.PI) / 180;
    let g = 0;
    for (const side of [-1, 1]) {
      const d = wrapAngle(theta - side * pa);
      g += Math.exp(-(d * d) / (2 * sig * sig));
    }
    const amt = F.pinchDepth * g * hw * Math.min(1, rho / (F.topScale - F.shoulderInset));
    const [nx, nz] = ovalNormal(theta);
    x -= nx * amt;
    z -= nz * amt;
  }
  return [x, yy, z];
}

/** Brim outer-edge height relative to the crown base at theta. */
function brimCurl(theta: number): number {
  const c = Math.max(0, Math.cos(theta));
  const f = c * c;
  return mix(FEDORA.brimUp, -FEDORA.brimFrontDrop, f);
}

/** Brim width (from the crown base along the oval normal) at theta. */
function brimWidth(theta: number): number {
  const s = Math.sin(theta);
  return mix(FEDORA.brimFront, FEDORA.brimSide, s * s);
}

/**
 * 2D brim profile at theta: (d, y) with d = distance from the crown base
 * along the oval normal. side +1 = top surface, -1 = underside; the
 * mid-surface is lift(d) - t/2 and the surfaces sit +-t/2 along its normal.
 */
function brimSurface(theta: number, d: number, side: number): [number, number] {
  const t = FEDORA.brimThickness;
  const w = brimWidth(theta);
  const curl = brimCurl(theta);
  const lift = curl * (d / w) ** 2;
  const slope = (2 * curl * d) / (w * w);
  const l = Math.hypot(slope, 1);
  const half = (side * t) / 2;
  return [d + (-slope / l) * half, lift - t / 2 + (1 / l) * half];
}

/** Brim edge roll at theta: phi = +90 deg (top) .. -90 deg (bottom) around the mid-surface end. */
function brimRoll(theta: number, phiRad: number): [number, number] {
  const t = FEDORA.brimThickness;
  const w = brimWidth(theta);
  const de = w - t / 2;
  const curl = brimCurl(theta);
  const slope = (2 * curl * de) / (w * w);
  const l = Math.hypot(slope, 1);
  const tau: [number, number] = [1 / l, slope / l];
  const nu: [number, number] = [-slope / l, 1 / l];
  const my = curl * (de / w) ** 2 - t / 2;
  const r = t / 2;
  const cs = Math.cos(phiRad);
  const sn = Math.sin(phiRad);
  return [de + r * (cs * tau[0] + sn * nu[0]), my + r * (cs * tau[1] + sn * nu[1])];
}

/** Hat-space point from the brim's 2D (d, y) profile at theta. */
function brimPoint(theta: number, dy: [number, number]): V3 {
  const [nx, nz] = ovalNormal(theta);
  const bx = FEDORA.halfWidth * Math.sin(theta);
  const bz = FEDORA.halfDepth * Math.cos(theta);
  return [bx + nx * dy[0], dy[1], bz + nz * dy[0]];
}

/** Lowest point of the brim's outer edge (bottom of the roll) at theta, hat space. */
export function brimEdgePoint(theta: number): V3 {
  const t = FEDORA.brimThickness;
  return brimPoint(theta, brimSurface(theta, brimWidth(theta) - t / 2, -1));
}

class Builder {
  readonly pos: number[] = [];
  readonly mat: number[] = [];
  readonly idx: number[] = [];

  private push(p: V3, m: number): number {
    this.pos.push(p[0], p[1], p[2]);
    this.mat.push(m);
    return this.pos.length / 3 - 1;
  }

  /**
   * Rings of equal length around the oval (theta increasing, CCW seen from
   * +Y), ordered along the profile so that (profile direction x theta
   * direction) points outward; optional poles before / after the rings.
   */
  part(rings: V3[][], m: number, startPole?: V3, endPole?: V3): void {
    const n = rings[0].length;
    const sp = startPole ? this.push(startPole, m) : -1;
    const starts = rings.map((ring) => {
      const s = this.pos.length / 3;
      for (const p of ring) this.push(p, m);
      return s;
    });
    const ep = endPole ? this.push(endPole, m) : -1;
    const I = this.idx;
    for (let j = 0; j < n; j++) {
      const j1 = (j + 1) % n;
      if (sp >= 0) I.push(sp, starts[0] + j, starts[0] + j1);
      for (let k = 0; k + 1 < starts.length; k++) {
        const a = starts[k] + j, b = starts[k] + j1, c = starts[k + 1] + j, d = starts[k + 1] + j1;
        I.push(a, c, d, a, d, b);
      }
      if (ep >= 0) {
        const l = starts[starts.length - 1];
        I.push(l + j, ep, l + j1);
      }
    }
  }

  finish(): MeshData {
    const positions = new Float32Array(this.pos);
    const normals = new Float32Array(positions.length);
    const I = this.idx;
    for (let i = 0; i < I.length; i += 3) {
      const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3;
      const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
      const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
      // Area-weighted face normal.
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const v of [a, b, c]) {
        normals[v] += nx;
        normals[v + 1] += ny;
        normals[v + 2] += nz;
      }
    }
    for (let v = 0; v < normals.length; v += 3) {
      const l = Math.hypot(normals[v], normals[v + 1], normals[v + 2]) || 1;
      normals[v] /= l;
      normals[v + 1] /= l;
      normals[v + 2] /= l;
    }
    return { positions, normals, materials: new Float32Array(this.mat), indices: new Uint16Array(I) };
  }
}

/** Builds the closed fedora in hat space (see the file comment). */
export function buildFedora(): MeshData {
  const F = FEDORA;
  const N = F.segments;
  const thetas = Array.from({ length: N }, (_, j) => (TAU * j) / N);
  const ring = (f: (theta: number) => V3): V3[] => thetas.map(f);
  const b = new Builder();

  // --- Crown: top (from the pole), shoulder arc, side wall down to the band top. ---
  const H = F.crownHeight;
  const ys = H - F.shoulderHeight;
  const rhoS = taper(ys);
  const rhoT = rhoS - F.shoulderInset;
  const crownRings: V3[][] = [];
  const TOP_ROWS = 6;
  for (let k = 1; k <= TOP_ROWS; k++) {
    const rho = (rhoT * k) / TOP_ROWS;
    const y = H + F.topDome * (1 - (rho / rhoT) ** 2);
    crownRings.push(ring((t) => crownPoint(t, rho, y, 1)));
  }
  const ARC_ROWS = 4;
  for (let k = 1; k <= ARC_ROWS; k++) {
    const phi = (Math.PI / 2) * (1 - k / ARC_ROWS);
    const rho = rhoT + F.shoulderInset * Math.cos(phi);
    const y = ys + F.shoulderHeight * Math.sin(phi);
    crownRings.push(ring((t) => crownPoint(t, rho, y, Math.sin(phi))));
  }
  const WALL_ROWS = 6;
  for (let k = 1; k <= WALL_ROWS; k++) {
    const y = ys - ((ys - F.bandHeight) * k) / WALL_ROWS;
    crownRings.push(ring((t) => crownPoint(t, taper(y), y, 0)));
  }
  b.part(crownRings, MAT_FELT, crownPoint(0, 0, H + F.topDome, 1));

  // --- Band: top lip (crown -> offset), wall down to the brim top. ---
  const crownBase = crownRings[crownRings.length - 1];
  const bandTop = ring((t) => {
    const [nx, nz] = ovalNormal(t);
    const p = crownPoint(t, taper(F.bandHeight), F.bandHeight, 0);
    return [p[0] + nx * F.bandOffset, p[1], p[2] + nz * F.bandOffset];
  });
  const brimStart = ring((t) => brimPoint(t, brimSurface(t, F.bandOffset, 1)));
  b.part([crownBase, bandTop], MAT_BAND);
  b.part([bandTop, brimStart], MAT_BAND);

  // --- Brim: top surface outward, edge roll, underside back to the crown base. ---
  const brimRings: V3[][] = [brimStart];
  const TOP_BRIM = 6;
  const de = (t: number) => brimWidth(t) - F.brimThickness / 2;
  for (let k = 1; k <= TOP_BRIM; k++) {
    brimRings.push(ring((t) => brimPoint(t, brimSurface(t, mix(F.bandOffset, de(t), k / TOP_BRIM), 1))));
  }
  for (const deg of [45, 0, -45]) {
    brimRings.push(ring((t) => brimPoint(t, brimRoll(t, (deg * Math.PI) / 180))));
  }
  const UNDER = 3;
  for (let k = 0; k <= UNDER; k++) {
    brimRings.push(ring((t) => brimPoint(t, brimSurface(t, de(t) * (1 - k / UNDER), -1))));
  }
  b.part(brimRings, MAT_FELT);

  // --- Cap: flat disc closing the head opening (faces down). ---
  const capOuter = brimRings[brimRings.length - 1];
  const capY = capOuter[0][1];
  const capMid = capOuter.map((p): V3 => [p[0] * 0.5, capY, p[2] * 0.5]);
  b.part([capOuter, capMid], MAT_FELT, undefined, [0, capY, 0]);

  return b.finish();
}

/** Depth-only head stand-in, in canonical face space: ellipsoid centre (0, 1, -6.5), radii 7.5 x 9.5 x 10 cm. */
export const HEAD_PROXY = { center: [0, 1, -6.5] as const, radii: [7.5, 9.5, 10] as const };

/** UV ellipsoid with the same vertex layout as the fedora (outward CCW faces). */
export function buildHeadProxy(segments = 24, rows = 14): MeshData {
  const b = new Builder();
  const [cx, cy, cz] = HEAD_PROXY.center;
  const [rx, ry, rz] = HEAD_PROXY.radii;
  const rings: V3[][] = [];
  for (let k = 1; k < rows; k++) {
    const v = (Math.PI * k) / rows; // from the top pole down
    const sv = Math.sin(v), cv = Math.cos(v);
    rings.push(
      Array.from({ length: segments }, (_, j): V3 => {
        const t = (TAU * j) / segments;
        return [cx + rx * sv * Math.sin(t), cy + ry * cv, cz + rz * sv * Math.cos(t)];
      }),
    );
  }
  b.part(rings, MAT_FELT, [cx, cy + ry, cz], [cx, cy - ry, cz]);
  return b.finish();
}

// --- Matrices (column-major 4x4) ---

/** Hat space -> canonical face space (HAT_PLACEMENT). */
export function hatPlacementMatrix(out: Float32Array = new Float32Array(16)): Float32Array {
  const { offset, tiltDeg, scale } = HAT_PLACEMENT;
  const a = (tiltDeg * Math.PI) / 180;
  const c = Math.cos(a) * scale;
  const s = Math.sin(a) * scale;
  out.set([scale, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, offset[0], offset[1], offset[2], 1]);
  return out;
}

/** out = a * b. `out` must not alias `a` or `b`. */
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

/** MediaPipe's face projection: vertical FOV 63 degrees, near 1, far 10000. */
export const FACE_FOVY_RAD = (63 * Math.PI) / 180;
export const FACE_NEAR = 1;
export const FACE_FAR = 10000;

/**
 * Projects point p through the column-major `mvp` into GL pixel coordinates
 * (origin bottom-left, y up) of a w x h output. Returns false when the
 * point is behind the camera.
 */
export function projectToPx(mvp: ArrayLike<number>, p: ArrayLike<number>, w: number, h: number, out: number[] | Float32Array): boolean {
  const x = mvp[0] * p[0] + mvp[4] * p[1] + mvp[8] * p[2] + mvp[12];
  const y = mvp[1] * p[0] + mvp[5] * p[1] + mvp[9] * p[2] + mvp[13];
  const cw = mvp[3] * p[0] + mvp[7] * p[1] + mvp[11] * p[2] + mvp[15];
  if (!(cw > 1e-6)) return false;
  out[0] = (x / cw * 0.5 + 0.5) * w;
  out[1] = (y / cw * 0.5 + 0.5) * h;
  return true;
}
