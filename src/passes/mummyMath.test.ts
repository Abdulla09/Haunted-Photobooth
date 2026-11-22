import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FACE_FOVY_RAD } from './faceProjection.ts';
import type { V3 } from './maskFit.ts';
import { BACK_DIAGONALS, bindOffset, buildStrips, GLOW_EYE, KEEP_OPEN, liveDeltas, MAX_DELTA_CM, MOUTH, NOSE, packStrips, SHOULDER_BANDS, SLIT_COVERED, SLIT_EYE, stripCovers, topStrip } from './mummyMath.ts';

interface Feat { centre: V3; radii: V3 }
const header = JSON.parse(readFileSync(new URL('../../public/models/mummy.json', import.meta.url), 'utf8')) as {
  rest: number[];
  features: { eye: { centre: V3; radius: number; socket: number; gaze: V3 }; slit: Feat; mouth: Feat; nose: Feat & { spread: number } };
};
const rest = Float32Array.from(header.rest);

describe('mummy strip field', () => {
  it('is deterministic for a seed and differs between seeds', () => {
    expect(packStrips(buildStrips(7))).toEqual(packStrips(buildStrips(7)));
    expect(packStrips(buildStrips(7))).not.toEqual(packStrips(buildStrips(8)));
    expect(buildStrips().length).toBe(12 + SHOULDER_BANDS.length + BACK_DIAGONALS + 8);
    expect(buildStrips().length).toBeLessThanOrEqual(32); // the shader's MAX_STRIPS
  });

  it('leaves the glowing eye, the mouth, the nasal cavity and the inner slit eye open; the slack strip covers the slit outer half', () => {
    const s = buildStrips();
    for (const p of KEEP_OPEN) expect(topStrip(s, p)).toBe(-1);
    expect(topStrip(s, SLIT_COVERED)).toBe(s.length - 1);
  });

  it('crosses the face at many angles, not just horizontally', () => {
    const tilts = buildStrips().map((st) => Math.round((Math.acos(Math.min(Math.abs(st.n[1]), 1)) * 180) / Math.PI / 15));
    expect(new Set(tilts).size).toBeGreaterThanOrEqual(4);
  });

  it('covers the back and sides of the head and the neck fully', () => {
    const s = buildStrips();
    let n = 0, hit = 0;
    for (let y = -18; y <= 14; y += 0.5) {
      for (let a = 70; a <= 290; a += 10) {
        const t = (a * Math.PI) / 180;
        const p: V3 = y > -9 ? [8 * Math.sin(t), y, -4 + 8 * Math.cos(t)] : [5.9 * Math.sin(t), y, -3.4 + 5.4 * Math.cos(t)];
        n++;
        if (topStrip(s, p) >= 0) hit++;
      }
    }
    expect(hit / n).toBeGreaterThan(0.98);
  });

  it('shows the decayed flesh between the strips on the face front', () => {
    const s = buildStrips();
    let n = 0, open = 0;
    for (let y = -8; y <= 10; y += 0.25) {
      for (let x = -5; x <= 5; x += 0.25) {
        n++;
        if (topStrip(s, [x, y, 5]) < 0) open++;
      }
    }
    expect(open / n).toBeGreaterThan(0.12);
    expect(open / n).toBeLessThan(0.6);
  });

  it('orders strips by index: a later strip covering a point is on top', () => {
    const s = buildStrips();
    const p: V3 = [0, 7.5, 4.5];
    const top = topStrip(s, p);
    for (let i = top + 1; i < s.length; i++) expect(stripCovers(s[i], p)).toBe(false);
  });

  it('matches the carved features stored by the builder', () => {
    const f = header.features;
    expect(f.eye.centre).toEqual(GLOW_EYE.centre);
    expect([f.eye.radius, f.eye.socket]).toEqual([GLOW_EYE.radius, GLOW_EYE.socket]);
    expect(f.eye.gaze).toEqual(GLOW_EYE.gaze);
    expect([f.slit.centre, f.slit.radii]).toEqual([SLIT_EYE.centre, SLIT_EYE.radii]);
    expect([f.mouth.centre, f.mouth.radii]).toEqual([MOUTH.centre, MOUTH.radii]);
    expect([f.nose.centre, f.nose.radii, f.nose.spread]).toEqual([NOSE.centre, NOSE.radii, NOSE.spread]);
    // the glowing eye is the wearer's left (mirrored model space: -x)
    expect(GLOW_EYE.centre[0]).toBeLessThan(0);
  });
});

/** Mirrored face matrix: uniform scale s, yaw a, translation t (column-major). */
function pose(a: number, t: V3, s = 1): Float32Array {
  const c = Math.cos(a), sn = Math.sin(a);
  return Float32Array.from([c * s, 0, -sn * s, 0, 0, s, 0, 0, sn * s, 0, c * s, 0, t[0], t[1], t[2], 1]);
}
/** Landmarks where the rigid pose puts the rest points (aspect 16:9). */
function project(m: Float32Array, aspect: number): Float32Array {
  const f = 1 / Math.tan(FACE_FOVY_RAD / 2);
  const out = new Float32Array(478 * 3);
  for (let i = 0; i < 468; i++) {
    const [x, y, z] = [rest[i * 3], rest[i * 3 + 1], rest[i * 3 + 2]];
    const px = m[0] * x + m[4] * y + m[8] * z + m[12], py = m[1] * x + m[5] * y + m[9] * z + m[13], pz = m[2] * x + m[6] * y + m[10] * z + m[14];
    out[i * 3] = ((f * px) / -pz / aspect + 1) / 2;
    out[i * 3 + 1] = (1 - (f * py) / -pz) / 2;
  }
  return out;
}

describe('mummy live landmark offsets', () => {
  const aspect = 16 / 9;
  const m = pose(0.3, [2, -1, -55]);
  const d = new Float32Array(468 * 4);

  it('are zero when the landmarks match the rigid pose', () => {
    expect(liveDeltas(project(m, aspect), m, rest, aspect, FACE_FOVY_RAD, d)).toBeCloseTo(1, 5);
    for (const v of d) expect(Math.abs(v)).toBeLessThan(1e-3);
  });

  it('follow a moved landmark (the lower lip dropping 1 cm) in model space', () => {
    const L = project(m, aspect);
    const i = 14;
    const moved = pose(0.3, [2, -1, -55]);
    // the same landmark 1 cm lower in model space
    const drop = Float32Array.from(rest);
    drop[i * 3 + 1] -= 1;
    const f = 1 / Math.tan(FACE_FOVY_RAD / 2);
    const [x, y, z] = [drop[i * 3], drop[i * 3 + 1], drop[i * 3 + 2]];
    const px = moved[0] * x + moved[8] * z + moved[12], py = y + moved[13], pz = moved[2] * x + moved[10] * z + moved[14];
    L[i * 3] = ((f * px) / -pz / aspect + 1) / 2;
    L[i * 3 + 1] = (1 - (f * py) / -pz) / 2;
    liveDeltas(L, m, rest, aspect, FACE_FOVY_RAD, d);
    expect(d[i * 4 + 1]).toBeCloseTo(-1, 1);
    expect(Math.hypot(d[0], d[1], d[2])).toBeLessThan(1e-3);
    // a vertex fully bound to that landmark moves with it
    expect(bindOffset(d, [i, 0, 0, 0], [1, 0, 0, 0])[1]).toBeCloseTo(-1, 1);
  });

  it('are clamped, and fade out when the matrix and landmarks disagree', () => {
    const L = project(pose(0.3 + 0.7, [2, -1, -55]), aspect);
    expect(liveDeltas(L, m, rest, aspect, FACE_FOVY_RAD, d)).toBe(0);
    for (const v of d) expect(Math.abs(v)).toBe(0);
    const L2 = project(m, aspect);
    L2[152 * 3 + 1] += 0.2; // the chin far off
    liveDeltas(L2, m, rest, aspect, FACE_FOVY_RAD, d);
    expect(Math.hypot(d[152 * 4], d[152 * 4 + 1], d[152 * 4 + 2])).toBeLessThanOrEqual(MAX_DELTA_CM + 1e-5);
  });
});
