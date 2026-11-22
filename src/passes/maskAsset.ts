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

export interface MaskAssetUrl {
  header: string;
  bin: string;
}

export const SKULL_ASSET_URL: MaskAssetUrl = {
  header: '/models/skull.json',
  bin: '/models/skull.bin',
};

/**
 * Procedural rotting jack-o'-lantern (scripts/build-procedural-pumpkin.mjs),
 * same layout, modelled in canonical face space: parts shell (outer skin),
 * interior (inner wall + the cut faces of the carving), jaw (the wall below
 * the split line, rotating about anchors.jawHinge), stem, pulp (strands),
 * seeds; uv.y = wall coordinate on shell / interior / jaw (skin 0..0.5, cut
 * faces 0.5..1, inner wall 1), jaw weight on pulp / seeds; header.candle:
 * the candle position inside, header.drips: wet streaks on the skin (model cm).
 */
export const PUMPKIN_ASSET_URL: MaskAssetUrl = {
  header: '/models/pumpkin.json',
  bin: '/models/pumpkin.bin',
};

/**
 * Procedural plague doctor mask (scripts/build-procedural-plague.mjs), same
 * layout plus a seam block, modelled in canonical face space: parts leather
 * (hood, face piece, beak), metal (lens cups, rims, rivets), glass (lenses);
 * uv.y = edge wear on the leather, 1 on the rivets, radial distance from the
 * lens centre on the glass; header.seams: per vertex across / along the
 * nearest panel seam (cm) and its kind; header.holes: punched hole centres.
 */
export const PLAGUE_ASSET_URL: MaskAssetUrl = {
  header: '/models/plague.json',
  bin: '/models/plague.bin',
};

/**
 * Procedural mummy head wrap (scripts/build-procedural-mummy.mjs), same
 * layout plus a binding block, modelled in canonical face space (its front
 * is the MediaPipe canonical face surface offset outward): parts wrap (the
 * bandaged head), loose (hanging bandage ends); uv.y = lip side on the wrap
 * (1 above the mouth line, 0 below, 0.5 elsewhere), along the ribbon on the
 * loose ends (uv.x = across). header.binding: per vertex 4 Uint16 landmark
 * indices + 4 Unorm16 weights into header.rest (468 mirrored canonical
 * landmarks, model cm).
 */
export const MUMMY_ASSET_URL: MaskAssetUrl = {
  header: '/models/mummy.json',
  bin: '/models/mummy.bin',
};

/**
 * Procedural stalker head (scripts/build-procedural-stalker.mjs), same
 * layout, modelled in canonical face space: parts head (rigid: skull, nose,
 * ears, hair spikes, neck), jaw (below the jagged grin line, rotating about
 * anchors.jawHinge), eye (the two almond eyes, emissive); uv.y on head / jaw
 * = 0 outer skin, 0.5 jaw-split cut face, 1 grin cut face (mouth interior);
 * on the eyes the distance from the eye centre 0..1. header.grin: the grin
 * line for the shader slit.
 */
export const STALKER_ASSET_URL: MaskAssetUrl = {
  header: '/models/stalker.json',
  bin: '/models/stalker.bin',
};

interface Range {
  byteOffset: number;
  byteLength: number;
}

export type MaskPartName =
  | 'cranium'
  | 'mandible'
  | 'teethUpper'
  | 'teethLower'
  | 'spine'
  | 'shell'
  | 'interior'
  | 'stem'
  | 'pulp'
  | 'seeds'
  | 'stump'
  | 'leather'
  | 'metal'
  | 'glass'
  | 'wrap'
  | 'loose'
  | 'eye'
  | 'head'
  | 'jaw';

export interface MaskPart {
  name: MaskPartName;
  firstIndex: number;
  indexCount: number;
  /** Always false for the procedural masks (no image texture). */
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
  /** Pumpkin: candle position inside the hollow, model cm. */
  candle?: [number, number, number];
  /** Pumpkin: wet drips on the front skin, [x, top y, length, half width] model cm. */
  drips?: [number, number, number, number][];
  /** Pumpkin: the jaw split plane behind the face (model z). */
  jaw?: { back: number };
  /** Mummy: per-vertex landmark binding (Uint16 joints x4, Unorm16 weights x4). */
  binding?: { joints: Range; weights: Range };
  /** Mummy: rest landmarks, 468 * 3 model cm (mirrored canonical). */
  rest?: number[];
  /** Plague doctor: per-vertex seam block (3 unorm16: across, along, seam id / ids), the cm ranges across / along map to, the id count (0 = the lapped face-piece edge, 1..ids-1 butted welt seams, ids = none). */
  seams?: Range & { across: [number, number]; along: [number, number]; ids: number };
  /** Plague doctor: punched hole centres, model cm. */
  holes?: [number, number, number][];
  holeRadius?: number;
  /** Stalker: the jagged grin line (model cm): centre height, corner rise, half width, teeth amplitude / period, height beyond the corners. */
  grin?: { y0: number; rise: number; halfWidth: number; teeth: number; period: number; corner: number };
  /** Stalker: the almond eyes (centre on the surface, slant radians, half extents, model cm). */
  eyes?: { centre: [number, number, number]; slant: number; halfWidth: number; halfHeight: number }[];
}

export interface PlagueSeams {
  /** Unorm16, 3 per vertex: across, along, seam id / ids. */
  data: Uint16Array;
  ids: number;
  /** across lo, across span, along lo, along span (cm). */
  range: [number, number, number, number];
}

/** The plague doctor's seam block from a parsed asset's header and binary. Throws on any mismatch. */
export function parsePlagueSeams(header: MaskAssetHeader, bin: ArrayBuffer): PlagueSeams {
  const s = header.seams;
  const n = header.vertexCount;
  if (!s || s.byteLength !== n * 6 || s.byteOffset % 2 !== 0 || s.byteOffset + s.byteLength > bin.byteLength) throw new Error('plague: bad seam block');
  const [a0, a1] = s.across, [l0, l1] = s.along;
  if (![a0, a1, l0, l1].every(Number.isFinite) || !(a1 > a0 && l1 > l0) || !(Number.isInteger(s.ids) && s.ids > 0)) throw new Error('plague: bad seam ranges');
  return { data: new Uint16Array(bin, s.byteOffset, n * 3), range: [a0, a1 - a0, l0, l1 - l0], ids: s.ids };
}

export interface MummyBinding {
  joints: Uint16Array;
  /** Unorm16, 4 per vertex. */
  weights: Uint16Array;
  rest: Float32Array;
}

/** The mummy's landmark binding from a parsed asset's header and binary. Throws on any mismatch. */
export function parseMummyBinding(header: MaskAssetHeader, bin: ArrayBuffer, landmarkCount = 468): MummyBinding {
  const b = header.binding;
  const n = header.vertexCount;
  if (!b || !Array.isArray(header.rest) || header.rest.length !== landmarkCount * 3) throw new Error('mummy: no binding');
  const view = (r: Range): Uint16Array => {
    if (r.byteLength !== n * 8 || r.byteOffset % 2 !== 0 || r.byteOffset + r.byteLength > bin.byteLength) throw new Error('mummy: bad binding layout');
    return new Uint16Array(bin, r.byteOffset, n * 4);
  };
  const joints = view(b.joints);
  const weights = view(b.weights);
  for (let i = 0; i < joints.length; i++) if (joints[i] >= landmarkCount) throw new Error('mummy: joint out of range');
  const rest = Float32Array.from(header.rest);
  if (!rest.every(Number.isFinite)) throw new Error('mummy: non-finite rest landmark');
  return { joints, weights, rest };
}

export interface MaskAsset {
  header: MaskAssetHeader;
  positions: Float32Array;
  normals: Float32Array;
  /** Unorm16 per-vertex data: x = ambient openness, y = recess depth. */
  uvs: Uint16Array;
  indices: Uint16Array;
  /** The whole binary (for extra blocks such as the mummy binding). */
  bin: ArrayBuffer;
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
  return { header, positions, normals, uvs, indices, bin };
}

/** Fetches and parses the skull asset (same-origin). */
export function loadSkullAsset(): Promise<MaskAsset> {
  return loadMaskAsset(SKULL_ASSET_URL);
}

/** Fetches and parses a mask asset (same-origin). */
export async function loadMaskAsset(url: MaskAssetUrl): Promise<MaskAsset> {
  const [h, b] = await Promise.all([fetch(url.header), fetch(url.bin)]);
  if (!h.ok || !b.ok) throw new Error(`mask: asset fetch failed (${url.header})`);
  return parseMaskAsset((await h.json()) as MaskAssetHeader, await b.arrayBuffer());
}
