// Minimal indexed-colour (palette) PNG writer for the mask texture build:
// popularity palette on a 5-bit-per-channel histogram, nearest-colour
// mapping, zlib (node:zlib) at level 9. No dependencies.
import { crc32, deflateSync } from 'node:zlib';

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}

/**
 * rgb: Uint8Array of w*h*3 (sRGB). Returns { png, palette } with at most
 * `colors` palette entries (bucket means of the most populated buckets).
 */
export function encodeIndexedPng(rgb, w, h, colors = 256) {
  const B = 32;
  const count = new Uint32Array(B * B * B);
  const sum = new Float64Array(B * B * B * 3);
  const bucket = (i) => ((rgb[i] >> 3) * B + (rgb[i + 1] >> 3)) * B + (rgb[i + 2] >> 3);
  for (let p = 0; p < w * h; p++) {
    const k = bucket(p * 3);
    count[k]++;
    sum[k * 3] += rgb[p * 3]; sum[k * 3 + 1] += rgb[p * 3 + 1]; sum[k * 3 + 2] += rgb[p * 3 + 2];
  }
  const used = [];
  for (let k = 0; k < count.length; k++) if (count[k]) used.push(k);
  used.sort((a, b) => count[b] - count[a]);
  const pal = used.slice(0, colors).map((k) => [0, 1, 2].map((c) => Math.round(sum[k * 3 + c] / count[k])));
  // Nearest palette entry per bucket (cached).
  const map = new Int16Array(B * B * B).fill(-1);
  const idx = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) {
    idx[y * (w + 1)] = 0; // filter: none
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      const k = bucket(i);
      if (map[k] < 0) {
        const r = (k >> 10) * 8 + 4, g = ((k >> 5) & 31) * 8 + 4, b = (k & 31) * 8 + 4;
        let best = 0, bd = Infinity;
        pal.forEach((c, j) => {
          const d = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2;
          if (d < bd) { bd = d; best = j; }
        });
        map[k] = best;
      }
      idx[y * (w + 1) + 1 + x] = map[k];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 3; // indexed
  const plte = Buffer.from(pal.flat());
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('PLTE', plte),
    chunk('IDAT', deflateSync(idx, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  return { png, palette: pal };
}
