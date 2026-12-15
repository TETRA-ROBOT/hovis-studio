// @ts-check
'use strict';
/**
 * DR-SIM part meshes (00.dat ... 57.dat). Layout, little-endian:
 *
 *   GUID magic (16) | int32 version 0x100 | int32 submeshCount
 *   per submesh:
 *     name[292] | int32 4 | int32 FVF (0x12 = XYZ|NORMAL) | int32 triangleCount | int32 stride (24)
 *     triangleCount * 3 vertices of { float x, y, z, nx, ny, nz }   (not indexed)
 *     material: 19 floats (diffuse RGBA, ambient RGBA, specular RGBA, emissive RGBA, power, ...)
 *
 * Vertices are in the part's own coordinates, millimetres, in Direct3D's left-handed axes: DR-SIM
 * negates Z when it places parts (CRenderWnd.RenderRobot). parseDat returns them right-handed like the
 * design files (Z negated, triangle order swapped so faces still point outwards).
 */

const MAGIC = Buffer.from('b98d38a7694d84419531cbe3490db97f', 'hex');

/**
 * @typedef {{ name: string, positions: Float32Array, normals: Float32Array,
 *   diffuse: [number, number, number, number] }} Submesh
 */

/** @param {Buffer} buf @returns {Submesh[]} */
function parseDat(buf) {
  if (buf.length < 24 || !buf.subarray(0, 16).equals(MAGIC)) throw new Error('not a DR-SIM mesh (.dat)');
  let o = 16;
  const version = buf.readInt32LE(o); o += 4;
  if (version !== 0x100) throw new Error(`unknown mesh version 0x${version.toString(16)}`);
  const count = buf.readInt32LE(o); o += 4;
  /** @type {Submesh[]} */
  const subs = [];
  for (let s = 0; s < count; s += 1) {
    const nameBytes = buf.subarray(o, o + 292); o += 292;
    const end = nameBytes.indexOf(0);
    const name = nameBytes.subarray(0, end < 0 ? 292 : end).toString('latin1');
    o += 4; // always 4
    const fvf = buf.readInt32LE(o); o += 4;
    const tris = buf.readInt32LE(o); o += 4;
    const stride = buf.readInt32LE(o); o += 4;
    if (fvf !== 0x12 || stride !== 24) throw new Error(`unsupported vertex format ${fvf}/${stride}`);
    const n = tris * 3;
    if (o + n * stride + 76 > buf.length) throw new Error('mesh file is cut short');
    const positions = new Float32Array(n * 3);
    const normals = new Float32Array(n * 3);
    for (let v = 0; v < n; v += 1) {
      const dst = v - (v % 3) + [0, 2, 1][v % 3]; // swap the 2nd and 3rd vertex of each triangle
      for (let k = 0; k < 3; k += 1) {
        const sign = k === 2 ? -1 : 1;
        positions[dst * 3 + k] = sign * buf.readFloatLE(o + k * 4);
        normals[dst * 3 + k] = sign * buf.readFloatLE(o + 12 + k * 4);
      }
      o += stride;
    }
    /** @type {[number, number, number, number]} */
    const diffuse = [buf.readFloatLE(o), buf.readFloatLE(o + 4), buf.readFloatLE(o + 8), buf.readFloatLE(o + 12)];
    o += 76;
    subs.push({ name, positions, normals, diffuse });
  }
  if (o !== buf.length) throw new Error(`mesh file has ${buf.length - o} unexpected trailing bytes`);
  return subs;
}

module.exports = { parseDat, MAGIC };
