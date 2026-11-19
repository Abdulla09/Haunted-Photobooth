import type { SkullAnchors } from './maskFit.ts';

/*
 * Procedural skull asset (scripts/build-procedural-skull.mjs, our own SDF +
 * surface nets): public/models/skull.json (header) + skull.bin (Float32
 * positions cm, Float32 normals, Unorm16 UVs, Uint16 indices; CCW front
 * faces; +Y up, +Z out of the face, eyeL on +x). Five parts, each with a
 * flat sRGB colour: cranium, mandible, upper and lower teeth, the cervical
 * spine (C1-C7 below the skull; header.spine: its axis ends). No image
 * texture: uv.x = ambient openness 0..1 (0 = occluded crevice), uv.y =
 * recess depth 0..1 (deep in the orbits / nasal cavity).
 */

export const SKULL_ASSET_URL = {
  header: '/models/skull.json',
  bin: '/models/skull.bin',
} as const;

interface Range {
  byteOffset: number;
  byteLength: number;
}

export type MaskPartName = 'cranium' | 'mandible' | 'teethUpper' | 'teethLower' | 'spine';

export interface MaskPart {
  name: MaskPartName;
  firstIndex: number;
  indexCount: number;
  /** Always false for the skull (no image texture). */
  textured: boolean;
  /** sRGB flat base colour. */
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
  anchors: SkullAnchors;
  /** Cervical spine axis ends, model cm (top under the cranial base, bottom under C7). */
  spine?: { top: [number, number, number]; bottom: [number, number, number] };
}

export interface MaskAsset {
  header: MaskAssetHeader;
  positions: Float32Array;
  normals: Float32Array;
  /** Unorm16 per-vertex data: x = ambient openness, y = recess depth. */
  uvs: Uint16Array;
  indices: Uint16Array;
}

/** Validates the header against the binary and returns typed views. Throws on any mismatch. */
export function parseMaskAsset(header: MaskAssetHeader, bin: ArrayBuffer): MaskAsset {
  const { vertexCount: n, indexCount: m, layout } = header;
  if (header.version !== 2 || header.indexType !== 'uint16' || header.uvType !== 'unorm16') throw new Error('skull: unsupported asset format');
  if (!(Number.isInteger(n) && n > 0 && n < 65536) || !(Number.isInteger(m) && m > 0 && m % 3 === 0)) throw new Error('skull: bad counts');
  const view = <T>(r: Range, bytes: number, Ctor: new (b: ArrayBuffer, o: number, l: number) => T, count: number): T => {
    if (r.byteLength !== count * bytes || r.byteOffset % bytes !== 0 || r.byteOffset + r.byteLength > bin.byteLength) throw new Error('skull: bad layout');
    return new Ctor(bin, r.byteOffset, count);
  };
  const positions = view(layout.positions, 4, Float32Array, n * 3);
  const normals = view(layout.normals, 4, Float32Array, n * 3);
  const uvs = view(layout.uvs, 2, Uint16Array, n * 2);
  const indices = view(layout.indices, 2, Uint16Array, m);
  for (let i = 0; i < m; i++) if (indices[i] >= n) throw new Error('skull: index out of range');
  for (let i = 0; i < n * 3; i++) if (!Number.isFinite(positions[i]) || !Number.isFinite(normals[i])) throw new Error('skull: non-finite vertex');
  const parts = header.parts;
  if (!Array.isArray(parts) || parts.length === 0) throw new Error('skull: no parts');
  for (const p of parts) {
    if (!(Number.isInteger(p.firstIndex) && Number.isInteger(p.indexCount) && p.firstIndex >= 0 && p.indexCount > 0 && p.indexCount % 3 === 0 && p.firstIndex + p.indexCount <= m)) {
      throw new Error('skull: bad part range');
    }
    if (!(p.color?.length === 3 && p.color.every((c) => c >= 0 && c <= 1))) throw new Error('skull: bad part colour');
  }
  return { header, positions, normals, uvs, indices };
}

/** Fetches and parses the asset (same-origin). */
export async function loadSkullAsset(): Promise<MaskAsset> {
  const [h, b] = await Promise.all([fetch(SKULL_ASSET_URL.header), fetch(SKULL_ASSET_URL.bin)]);
  if (!h.ok || !b.ok) throw new Error('skull: asset fetch failed');
  return parseMaskAsset((await h.json()) as MaskAssetHeader, await b.arrayBuffer());
}
