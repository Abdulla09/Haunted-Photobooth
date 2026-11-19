// Software preview of public/models/skull.* (or PMODEL=pumpkin / plague: public/models/<name>.*; front, 3/4, side and a 3/4 from
// below), Lambert key light from the upper left + the per-vertex cavity
// values in the UV channel. Development aid only; output goes outside the repo.
//
//   node scripts/preview-skull.mjs <out.png>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PNG } from 'pngjs';

const ROOT = join(import.meta.dirname, '..');
const out = process.argv[2];
if (!out) throw new Error('usage: node scripts/preview-skull.mjs <out.png>');
const MODEL = process.env.PMODEL ?? 'skull';
const header = JSON.parse(readFileSync(join(ROOT, `public/models/${MODEL}.json`), 'utf8'));
const buf = readFileSync(join(ROOT, `public/models/${MODEL}.bin`));
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const L = header.layout;
const pos = new Float32Array(ab, L.positions.byteOffset, L.positions.byteLength / 4);
const nor = new Float32Array(ab, L.normals.byteOffset, L.normals.byteLength / 4);
const uv = new Uint16Array(ab, L.uvs.byteOffset, L.uvs.byteLength / 2);
const idx = new Uint16Array(ab, L.indices.byteOffset, L.indices.byteLength / 2);
const partOf = new Uint8Array(idx.length / 3);
header.parts.forEach((p, pi) => { for (let t = p.firstIndex / 3; t < (p.firstIndex + p.indexCount) / 3; t++) partOf[t] = pi; });

const W = Number(process.env.PW ?? 500), H = Number(process.env.PH ?? 540), SCALE = Number(process.env.PSCALE ?? 21);
const CEN = (process.env.PCEN ?? '0,0.5,-1.5').split(',').map(Number);
const VIEWS = process.env.PVIEWS ? JSON.parse(process.env.PVIEWS) : [
  { yaw: 0, pitch: 0 },
  { yaw: 35, pitch: 0 },
  { yaw: 90, pitch: 0 },
  { yaw: -30, pitch: -18 },
];
const img = new PNG({ width: W * VIEWS.length, height: H });
const light = (() => { const v = [-0.55, 0.6, 0.6]; const m = Math.hypot(...v); return v.map((c) => c / m); })();

VIEWS.forEach((view, vi) => {
  const cy = Math.cos((view.yaw * Math.PI) / 180), sy = Math.sin((view.yaw * Math.PI) / 180);
  const cp = Math.cos((view.pitch * Math.PI) / 180), sp = Math.sin((view.pitch * Math.PI) / 180);
  const rot = (x, y, z) => {
    const x1 = cy * x + sy * z, z1 = -sy * x + cy * z;
    return [x1, cp * y - sp * z1, sp * y + cp * z1];
  };
  const nv = pos.length / 3;
  const sxy = new Float32Array(nv * 3), rn = new Float32Array(nv * 3);
  for (let v = 0; v < nv; v++) {
    const p = rot(pos[v * 3] - CEN[0], pos[v * 3 + 1] - CEN[1], pos[v * 3 + 2] - CEN[2]);
    sxy[v * 3] = W / 2 + p[0] * SCALE; sxy[v * 3 + 1] = H / 2 - p[1] * SCALE; sxy[v * 3 + 2] = p[2];
    const q = rot(nor[v * 3], nor[v * 3 + 1], nor[v * 3 + 2]);
    rn.set(q, v * 3);
  }
  const zb = new Float32Array(W * H).fill(-Infinity);
  const col = new Float32Array(W * H * 3);
  for (let i = 0; i < W * H; i++) { col[i * 3] = 0.25; col[i * 3 + 1] = 0.27; col[i * 3 + 2] = 0.32; }
  for (let t = 0; t < idx.length / 3; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    const ax = sxy[a * 3], ay = sxy[a * 3 + 1], bx = sxy[b * 3], by = sxy[b * 3 + 1], cx = sxy[c * 3], cyy = sxy[c * 3 + 1];
    const area = (bx - ax) * (cyy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-9) continue;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cyy))), y1 = Math.min(H - 1, Math.ceil(Math.max(ay, by, cyy)));
    const part = header.parts[partOf[t]];
    // plague: the dark leather brightened so the forms read; its uv.y is not a recess
    const base = MODEL === 'plague' && part.name === 'leather' ? part.color.map((c) => c * 3.2) : part.color;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const w0 = ((bx - px) * (cyy - py) - (by - py) * (cx - px)) / area;
      const w1 = ((cx - px) * (ay - py) - (cyy - py) * (ax - px)) / area;
      const w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const z = w0 * sxy[a * 3 + 2] + w1 * sxy[b * 3 + 2] + w2 * sxy[c * 3 + 2];
      const pi = y * W + x;
      if (z <= zb[pi]) continue;
      zb[pi] = z;
      let n0 = 0, n1 = 0, n2 = 0;
      for (const [v, w] of [[a, w0], [b, w1], [c, w2]]) { n0 += rn[v * 3] * w; n1 += rn[v * 3 + 1] * w; n2 += rn[v * 3 + 2] * w; }
      const m = Math.hypot(n0, n1, n2) || 1;
      n0 /= m; n1 /= m; n2 /= m;
      const ao = (w0 * uv[a * 2] + w1 * uv[b * 2] + w2 * uv[c * 2]) / 65535;
      const rec = MODEL === 'plague' ? 0 : (w0 * uv[a * 2 + 1] + w1 * uv[b * 2 + 1] + w2 * uv[c * 2 + 1]) / 65535;
      const lam = Math.max(0, n0 * light[0] + n1 * light[1] + n2 * light[2]);
      const cav = ao * (1 - Math.min(1, rec * 1.6));
      const k = (0.3 * cav + 0.8 * lam * (0.4 + 0.6 * cav));
      for (let ch = 0; ch < 3; ch++) col[pi * 3 + ch] = base[ch] * k;
    }
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W * VIEWS.length + vi * W + x) * 4, pi = y * W + x;
    for (let ch = 0; ch < 3; ch++) img.data[o + ch] = Math.round(255 * Math.pow(Math.min(1, col[pi * 3 + ch]), 1 / 2.2));
    img.data[o + 3] = 255;
  }
});
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, PNG.sync.write(img));
console.log('wrote', out);
