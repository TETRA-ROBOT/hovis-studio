// @ts-check
'use strict';
/**
 * How values travel between the preview server and the page. Electron copies them between processes
 * as they are; JSON alone would lose typed arrays (robot meshes), undefined and NaN. What JSON cannot
 * say becomes { $: kind, v: value }.
 *
 * Runs in Node (server.js) and in the browser (served in front of bridge.js), so there is one definition.
 */
(function (root) {
  /** Kinds of typed arrays by their short name on the wire. Both sides are little-endian machines. */
  const ARRAYS = {
    f32: Float32Array, f64: Float64Array, i8: Int8Array, u8: Uint8Array, u8c: Uint8ClampedArray,
    i16: Int16Array, u16: Uint16Array, i32: Int32Array, u32: Uint32Array,
  };

  /** @param {Uint8Array} bytes @returns {string} */
  function toBase64(bytes) {
    if (typeof Buffer !== 'undefined') return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
    let text = '';
    // In pieces: one call with a million arguments overflows the stack.
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(text);
  }

  /** @param {string} text @returns {Uint8Array<ArrayBuffer>} in a buffer of its own, so any array type fits on it */
  function fromBase64(text) {
    if (typeof Buffer !== 'undefined') return Uint8Array.from(Buffer.from(text, 'base64'));
    const chars = atob(text);
    const bytes = new Uint8Array(chars.length);
    for (let i = 0; i < chars.length; i += 1) bytes[i] = chars.charCodeAt(i);
    return bytes;
  }

  /** @param {any} value @returns {any} something JSON.stringify keeps complete */
  function pack(value) {
    if (value === undefined) return { $: 'undefined' };
    if (typeof value === 'number' && !Number.isFinite(value)) return { $: 'number', v: String(value) };
    if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') {
      throw new TypeError(`a ${typeof value} cannot be sent`); // Electron refuses functions too
    }
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(pack);
    if (value instanceof Date) return { $: 'date', v: value.getTime() };
    if (value instanceof ArrayBuffer) return { $: 'buffer', v: toBase64(new Uint8Array(value)) };
    if (ArrayBuffer.isView(value)) {
      const kind = Object.keys(ARRAYS).find((k) => value instanceof ARRAYS[/** @type {keyof typeof ARRAYS} */ (k)]);
      if (!kind) throw new TypeError('this kind of array cannot be sent');
      return { $: kind, v: toBase64(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)) };
    }
    if (value instanceof Map) return { $: 'map', v: [...value].map(pack) };
    if (value instanceof Set) return { $: 'set', v: [...value].map(pack) };
    /** @type {Record<string, any>} */
    const out = {};
    for (const [key, v] of Object.entries(value)) if (v !== undefined) out[key] = pack(v);
    return '$' in out ? { $: 'object', v: out } : out;
  }

  /** @param {any} value @returns {any} */
  function unpack(value) {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(unpack);
    if (!('$' in value)) return unpackObject(value);
    const { $: kind, v } = value;
    if (kind === 'undefined') return undefined;
    if (kind === 'number') return Number(v);
    if (kind === 'date') return new Date(v);
    if (kind === 'buffer') return fromBase64(v).buffer;
    if (kind === 'map') return new Map(v.map(unpack));
    if (kind === 'set') return new Set(v.map(unpack));
    if (kind === 'object') return unpackObject(v);
    if (!Object.hasOwn(ARRAYS, kind)) throw new TypeError(`unknown kind of value: ${kind}`);
    return new ARRAYS[/** @type {keyof typeof ARRAYS} */ (kind)](fromBase64(v).buffer);
  }

  /** @param {any} value */
  function unpackObject(value) {
    /** @type {Record<string, any>} */
    const out = {};
    for (const [key, v] of Object.entries(value)) if (key !== '__proto__') out[key] = unpack(v);
    return out;
  }

  const wire = {
    /** @param {any} value */
    encode: (value) => JSON.stringify(pack(value)),
    /** @param {string} text */
    decode: (text) => unpack(JSON.parse(text)),
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = wire;
  else /** @type {any} */ (root).HovisPreviewWire = wire;
})(globalThis);
