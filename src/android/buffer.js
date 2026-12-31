// @ts-check
'use strict';
/**
 * The part of Node's Buffer that the services use, for a page that has none. Like Node's it is a
 * Uint8Array: subarray() shares the memory, from() copies. test/android/buffer.test.js holds it against the real one.
 */

/** @param {string} text @returns {number[] | Uint8Array} */
function fromBase64(text) {
  const chars = atob(text.replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, ''));
  const bytes = new Uint8Array(chars.length);
  for (let i = 0; i < chars.length; i += 1) bytes[i] = chars.charCodeAt(i);
  return bytes;
}

/** @param {string} text @param {string} encoding @returns {ArrayLike<number>} */
function encode(text, encoding) {
  switch (encoding.toLowerCase()) {
    case 'utf8': case 'utf-8': return new TextEncoder().encode(text);
    case 'latin1': case 'binary': case 'ascii': return Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff);
    case 'hex': return Uint8Array.from(text.match(/[0-9a-f]{2}/gi) ?? [], (h) => parseInt(h, 16));
    case 'base64': case 'base64url': return fromBase64(text);
    default: throw new TypeError(`Unknown encoding: ${encoding}`);
  }
}

/** @param {Uint8Array} bytes */
function toLatin1(bytes) {
  let text = '';
  // In pieces: one call with a million arguments overflows the stack.
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, /** @type {any} */ (bytes.subarray(i, i + 0x8000)));
  return text;
}

class Buffer extends Uint8Array {
  /** What map(), slice() and so on make: a plain copy would lose the methods below. */
  static get [Symbol.species]() { return Buffer; }

  /** @param {any} value @param {any} [a] encoding, or offset into an ArrayBuffer @param {any} [b] length @returns {Buffer} */
  static from(value, a, b) {
    if (typeof value === 'string') {
      const bytes = encode(value, typeof a === 'string' ? a : 'utf8');
      return Buffer.from(bytes);
    }
    if (value instanceof ArrayBuffer) return new Buffer(value, a ?? 0, b ?? value.byteLength - (a ?? 0));
    const out = new Buffer(value.length ?? 0);
    for (let i = 0; i < out.length; i += 1) out[i] = value[i];
    return out;
  }

  /** @param {number} size @param {number} [fill] @returns {Buffer} */
  static alloc(size, fill = 0) {
    const out = new Buffer(size);
    if (fill) out.fill(fill);
    return out;
  }

  /** @param {number} size */
  static allocUnsafe(size) { return new Buffer(size); }

  /** @param {any} value */
  static isBuffer(value) { return value instanceof Buffer; }

  /** @param {string} text @param {string} [encoding] */
  static byteLength(text, encoding = 'utf8') { return encode(text, encoding).length; }

  /** @param {Uint8Array[]} list @param {number} [total] @returns {Buffer} */
  static concat(list, total = list.reduce((n, b) => n + b.length, 0)) {
    const out = new Buffer(total);
    let at = 0;
    for (const b of list) {
      const part = at + b.length > total ? b.subarray(0, total - at) : b;
      out.set(part, at);
      at += part.length;
      if (at >= total) break;
    }
    return out;
  }

  get view() { return new DataView(this.buffer, this.byteOffset, this.byteLength); }

  /** Shares the memory, as Node's does and Uint8Array's does not. @param {number} [start] @param {number} [end] @returns {any} */
  slice(start, end) { return this.subarray(start, end); }

  /** @param {any} [encoding] @param {number} [start] @param {number} [end] */
  toString(encoding = 'utf8', start = 0, end = this.length) {
    const part = start === 0 && end >= this.length ? this : this.subarray(start, end);
    switch (String(encoding).toLowerCase()) {
      case 'utf8': case 'utf-8': return new TextDecoder('utf-8', { ignoreBOM: true }).decode(part);
      case 'latin1': case 'binary': return toLatin1(part);
      case 'ascii': return toLatin1(Uint8Array.from(part, (b) => b & 0x7f));
      case 'hex': return Array.from(part, (b) => b.toString(16).padStart(2, '0')).join('');
      case 'base64': return btoa(toLatin1(part));
      default: throw new TypeError(`Unknown encoding: ${encoding}`);
    }
  }

  toJSON() { return { type: 'Buffer', data: Array.from(this) }; }

  /** @param {Uint8Array} other */
  equals(other) { return this.length === other.length && this.every((b, i) => b === other[i]); }

  /** @param {any} value bytes, a text or one byte @param {number} [from] @returns {number} */
  indexOf(value, from = 0) {
    if (typeof value === 'number') return super.indexOf(value & 0xff, from);
    const want = typeof value === 'string' ? encode(value, 'utf8') : value;
    if (!want.length) return Math.min(from, this.length);
    for (let i = from < 0 ? Math.max(0, this.length + from) : from; i <= this.length - want.length; i += 1) {
      let k = 0;
      while (k < want.length && this[i + k] === want[k]) k += 1;
      if (k === want.length) return i;
    }
    return -1;
  }

  /** @param {any} value @param {number} [from] */
  includes(value, from = 0) { return this.indexOf(value, from) >= 0; }

  /** @param {Uint8Array} target @param {number} [at] @param {number} [start] @param {number} [end] bytes copied */
  copy(target, at = 0, start = 0, end = this.length) {
    const part = this.subarray(start, Math.min(end, start + Math.max(0, target.length - at)));
    target.set(part, at);
    return part.length;
  }

  /** @param {string} text @param {number} [at] @param {any} [encoding] */
  write(text, at = 0, encoding = 'utf8') {
    const part = Buffer.from(text, encoding);
    return part.copy(this, at);
  }

  /** @param {number} [o] */ readUInt8(o = 0) { return this.view.getUint8(o); }
  /** @param {number} [o] */ readInt8(o = 0) { return this.view.getInt8(o); }
  /** @param {number} [o] */ readUInt16LE(o = 0) { return this.view.getUint16(o, true); }
  /** @param {number} [o] */ readUInt16BE(o = 0) { return this.view.getUint16(o); }
  /** @param {number} [o] */ readInt16LE(o = 0) { return this.view.getInt16(o, true); }
  /** @param {number} [o] */ readUInt32LE(o = 0) { return this.view.getUint32(o, true); }
  /** @param {number} [o] */ readInt32LE(o = 0) { return this.view.getInt32(o, true); }
  /** @param {number} [o] */ readFloatLE(o = 0) { return this.view.getFloat32(o, true); }
  /** @param {number} [o] */ readBigUInt64BE(o = 0) { return this.view.getBigUint64(o); }

  /** @param {number} v @param {number} [o] */ writeUInt8(v, o = 0) { this.view.setUint8(o, v); return o + 1; }
  /** @param {number} v @param {number} [o] */ writeUInt16LE(v, o = 0) { range(v, 0, 0xffff); this.view.setUint16(o, v, true); return o + 2; }
  /** @param {number} v @param {number} [o] */ writeUInt16BE(v, o = 0) { range(v, 0, 0xffff); this.view.setUint16(o, v); return o + 2; }
  /** @param {number} v @param {number} [o] */ writeInt16LE(v, o = 0) { range(v, -0x8000, 0x7fff); this.view.setInt16(o, v, true); return o + 2; }
  /** @param {bigint} v @param {number} [o] */ writeBigUInt64BE(v, o = 0) { this.view.setBigUint64(o, v); return o + 8; }
}

/** Node refuses a number that does not fit; cutting it off silently would send a wrong position to a servo. @param {number} v @param {number} lo @param {number} hi */
function range(v, lo, hi) {
  if (v < lo || v > hi) throw new RangeError(`The value of "value" is out of range. It must be >= ${lo} and <= ${hi}. Received ${v}`);
}

module.exports = { Buffer };
