import type { MaskAnchors } from './maskFit.ts';

/*
 * Spider-Man mask asset (scripts/build-mask-asset.mjs): public/models/spider_mask.json
 * (header) + spider_mask.bin (Float32 positions cm, Float32 normals, Unorm16
 * UVs, Uint16 indices; CCW front faces; three parts: the textured head, the
 * white lens glass and the black lens frames) + spider_mask_color.png (the
 * head's baseColor texture, sRGB).
 */

export const MASK_ASSET_URL = {
  header: '/models/spider_mask.json',
  bin: '/models/spider_mask.bin',
  color: '/models/spider_mask_color.png',
} as const;

interface Range {
  byteOffset: number;
  byteLength: number;
}

export type MaskPartName = 'head' | 'glass' | 'frames';

export interface MaskPart {
  name: MaskPartName;
  firstIndex: number;
  indexCount: number;
  /** true: colour from the texture; false: flat `color`. */
  textured: boolean;
  /** sRGB flat colour (1, 1, 1 for the textured head). */
  color: [number, number, number];
}

export interface MaskAssetHeader {
  version: number;
  vertexCount: number;
  indexCount: number;
  indexType: 'uint16';
  uvType: 'unorm16';
  layout: { positions: Range; normals: Range; uvs: Range; indices: Range };
  parts: MaskPart[];
  anchors: MaskAnchors;
}

export interface MaskAsset {
  header: MaskAssetHeader;
  positions: Float32Array;
  normals: Float32Array;
  /** Unorm16 UVs (glTF convention: v down, origin at the image top). */
  uvs: Uint16Array;
  indices: Uint16Array;
}

/** Validates the header against the binary and returns typed views. Throws on any mismatch. */
export function parseMaskAsset(header: MaskAssetHeader, bin: ArrayBuffer): MaskAsset {
  const { vertexCount: n, indexCount: m, layout } = header;
  if (header.version !== 2 || header.indexType !== 'uint16' || header.uvType !== 'unorm16') throw new Error('spider mask: unsupported asset format');
  if (!(Number.isInteger(n) && n > 0 && n < 65536) || !(Number.isInteger(m) && m > 0 && m % 3 === 0)) throw new Error('spider mask: bad counts');
  const view = <T>(r: Range, bytes: number, Ctor: new (b: ArrayBuffer, o: number, l: number) => T, count: number): T => {
    if (r.byteLength !== count * bytes || r.byteOffset % bytes !== 0 || r.byteOffset + r.byteLength > bin.byteLength) throw new Error('spider mask: bad layout');
    return new Ctor(bin, r.byteOffset, count);
  };
  const positions = view(layout.positions, 4, Float32Array, n * 3);
  const normals = view(layout.normals, 4, Float32Array, n * 3);
  const uvs = view(layout.uvs, 2, Uint16Array, n * 2);
  const indices = view(layout.indices, 2, Uint16Array, m);
  for (let i = 0; i < m; i++) if (indices[i] >= n) throw new Error('spider mask: index out of range');
  for (let i = 0; i < n * 3; i++) if (!Number.isFinite(positions[i]) || !Number.isFinite(normals[i])) throw new Error('spider mask: non-finite vertex');
  const parts = header.parts;
  if (!Array.isArray(parts) || parts.length === 0) throw new Error('spider mask: no parts');
  for (const p of parts) {
    if (!(Number.isInteger(p.firstIndex) && Number.isInteger(p.indexCount) && p.firstIndex >= 0 && p.indexCount > 0 && p.indexCount % 3 === 0 && p.firstIndex + p.indexCount <= m)) {
      throw new Error('spider mask: bad part range');
    }
    if (!(p.color?.length === 3 && p.color.every((c) => c >= 0 && c <= 1))) throw new Error('spider mask: bad part colour');
  }
  return { header, positions, normals, uvs, indices };
}

/** Fetches and parses the asset (same-origin). */
export async function loadMaskAsset(): Promise<{ asset: MaskAsset; color: ImageBitmap }> {
  const [h, b, c] = await Promise.all([fetch(MASK_ASSET_URL.header), fetch(MASK_ASSET_URL.bin), fetch(MASK_ASSET_URL.color)]);
  if (!h.ok || !b.ok || !c.ok) throw new Error('spider mask: asset fetch failed');
  const asset = parseMaskAsset((await h.json()) as MaskAssetHeader, await b.arrayBuffer());
  const color = await createImageBitmap(await c.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  return { asset, color };
}
