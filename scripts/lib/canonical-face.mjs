// Reads MediaPipe's canonical face mesh (468 vertices + triangulation, Apache-2.0,
// see NOTICE) out of the face landmarker bundle we already ship
// (public/models/face_landmarker.task: a zip holding
// geometry_pipeline_metadata_landmarks.binarypb, a GeometryPipelineMetadata
// proto whose canonical_mesh is a Mesh3d: vertex_type, primitive_type,
// packed float vertex_buffer [x, y, z, u, v] per vertex, packed uint32
// index_buffer). Minimal zip + protobuf readers, written for this project.
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

function zipEntry(buf, name) {
  // End of central directory: scan back for its signature.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('canonical-face: not a zip');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let e = 0; e < count; e++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('canonical-face: bad central directory');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const n = buf.toString('utf8', p + 46, p + 46 + nlen);
    if (n === name) {
      const lnl = buf.readUInt16LE(local + 26), lxl = buf.readUInt16LE(local + 28);
      const data = buf.subarray(local + 30 + lnl + lxl, local + 30 + lnl + lxl + csize);
      if (method === 0) return data;
      if (method === 8) return inflateRawSync(data);
      throw new Error(`canonical-face: unsupported zip method ${method}`);
    }
    p += 46 + nlen + xlen + clen;
  }
  throw new Error(`canonical-face: ${name} not in the bundle`);
}

/** Top-level protobuf fields: [{ field, wire, value (number) | bytes (Buffer) }]. */
function pbFields(buf) {
  const out = [];
  let p = 0;
  const varint = () => {
    let v = 0, s = 1, b;
    do { b = buf[p++]; v += (b & 0x7f) * s; s *= 128; } while (b & 0x80);
    return v;
  };
  while (p < buf.length) {
    const key = varint(), field = Math.floor(key / 8), wire = key & 7;
    if (wire === 0) out.push({ field, wire, value: varint() });
    else if (wire === 2) { const len = varint(); out.push({ field, wire, bytes: buf.subarray(p, p + len) }); p += len; }
    else if (wire === 5) { out.push({ field, wire, bytes: buf.subarray(p, p + 4) }); p += 4; }
    else if (wire === 1) { out.push({ field, wire, bytes: buf.subarray(p, p + 8) }); p += 8; }
    else throw new Error(`canonical-face: unsupported wire type ${wire}`);
  }
  return out;
}
function packedVarints(bytes) {
  const out = [];
  let p = 0;
  while (p < bytes.length) {
    let v = 0, s = 1, b;
    do { b = bytes[p++]; v += (b & 0x7f) * s; s *= 128; } while (b & 0x80);
    out.push(v);
  }
  return out;
}

/** { positions: number[468 * 3] (canonical cm, +x = the subject's left), triangles: number[] (CCW from the front) }. */
export function loadCanonicalFace(taskPath) {
  const pb = zipEntry(readFileSync(taskPath), 'geometry_pipeline_metadata_landmarks.binarypb');
  // GeometryPipelineMetadata.canonical_mesh is field 1 in the shipped bundle.
  const meshField = pbFields(pb).find((f) => f.field === 1 && f.wire === 2);
  if (!meshField) throw new Error('canonical-face: no canonical_mesh');
  const verts = [], idx = [];
  for (const f of pbFields(meshField.bytes)) {
    if (f.field === 3 && f.wire === 2) for (let i = 0; i + 4 <= f.bytes.length; i += 4) verts.push(f.bytes.readFloatLE(i));
    else if (f.field === 3 && f.wire === 5) verts.push(f.bytes.readFloatLE(0));
    else if (f.field === 4 && f.wire === 2) idx.push(...packedVarints(f.bytes));
    else if (f.field === 4 && f.wire === 0) idx.push(f.value);
  }
  if (verts.length !== 468 * 5) throw new Error(`canonical-face: expected 468 vertices, got ${verts.length / 5}`);
  if (idx.length % 3 !== 0 || idx.some((i) => i >= 468)) throw new Error('canonical-face: bad index buffer');
  const positions = [];
  for (let v = 0; v < 468; v++) positions.push(verts[v * 5], verts[v * 5 + 1], verts[v * 5 + 2]);
  return { positions, triangles: idx };
}
