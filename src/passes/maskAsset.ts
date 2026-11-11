import type { MaskAnchors } from './maskFit.ts';

/*
 * Sculpted mask asset (scripts/build-mask-asset.mjs): public/models/noir_mask.json
 * (header) + noir_mask.bin (Float32 positions cm, Float32 normals, Unorm16
 * UVs, Uint16 indices; CCW front faces) + noir_mask_web.png (web lines = 1).
 */

export const MASK_ASSET_URL = {
  header: '/models/noir_mask.json',
  bin: '/models/noir_mask.bin',
  web: '/models/noir_mask_web.png',
} as const;

interface Range {
  byteOffset: number;
  byteLength: number;
}

export interface MaskAssetHeader {
  version: number;
  vertexCount: number;
  indexCount: number;
  indexType: 'uint16';
  uvType: 'unorm16';
  layout: { positions: Range; normals: Range; uvs: Range; indices: Range };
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
  if (header.version !== 1 || header.indexType !== 'uint16' || header.uvType !== 'unorm16') throw new Error('noir mask: unsupported asset format');
  if (!(Number.isInteger(n) && n > 0 && n < 65536) || !(Number.isInteger(m) && m > 0 && m % 3 === 0)) throw new Error('noir mask: bad counts');
  const view = <T>(r: Range, bytes: number, Ctor: new (b: ArrayBuffer, o: number, l: number) => T, count: number): T => {
    if (r.byteLength !== count * bytes || r.byteOffset % bytes !== 0 || r.byteOffset + r.byteLength > bin.byteLength) throw new Error('noir mask: bad layout');
    return new Ctor(bin, r.byteOffset, count);
  };
  const positions = view(layout.positions, 4, Float32Array, n * 3);
  const normals = view(layout.normals, 4, Float32Array, n * 3);
  const uvs = view(layout.uvs, 2, Uint16Array, n * 2);
  const indices = view(layout.indices, 2, Uint16Array, m);
  for (let i = 0; i < m; i++) if (indices[i] >= n) throw new Error('noir mask: index out of range');
  for (let i = 0; i < n * 3; i++) if (!Number.isFinite(positions[i]) || !Number.isFinite(normals[i])) throw new Error('noir mask: non-finite vertex');
  return { header, positions, normals, uvs, indices };
}

/** Fetches and parses the asset (same-origin). */
export async function loadMaskAsset(): Promise<{ asset: MaskAsset; web: ImageBitmap }> {
  const [h, b, w] = await Promise.all([
    fetch(MASK_ASSET_URL.header),
    fetch(MASK_ASSET_URL.bin),
    fetch(MASK_ASSET_URL.web),
  ]);
  if (!h.ok || !b.ok || !w.ok) throw new Error('noir mask: asset fetch failed');
  const asset = parseMaskAsset((await h.json()) as MaskAssetHeader, await b.arrayBuffer());
  const web = await createImageBitmap(await w.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  return { asset, web };
}
