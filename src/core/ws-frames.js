// @ts-check
'use strict';
/** WebSocket frames (RFC 6455) as bytes, for both ends: the practice robots' server and the Android version's client. */

/**
 * One text frame. @param {string} text
 * @param {Uint8Array} [mask] 4 bytes; a client has to mask what it sends, a server must not
 * @returns {Buffer}
 */
function frame(text, mask) {
  const payload = Buffer.from(text, 'utf8');
  const n = payload.length;
  let head;
  if (n < 126) head = Buffer.from([0x81, n]);
  else if (n < 65536) {
    head = Buffer.alloc(4);
    head[0] = 0x81; head[1] = 126; head.writeUInt16BE(n, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2);
  }
  if (!mask) return Buffer.concat([head, payload]);
  head[1] |= 0x80;
  for (let i = 0; i < n; i += 1) payload[i] ^= mask[i % 4];
  return Buffer.concat([head, Buffer.from(mask), payload]);
}

/**
 * Pulls whole frames off the front of buf.
 * @param {Buffer} buf @returns {{ frames: { op: number, fin: boolean, data: Buffer }[], rest: Buffer }}
 */
function readFrames(buf) {
  const frames = [];
  let off = 0;
  for (;;) {
    if (buf.length - off < 2) break;
    const op = buf[off] & 0x0f;
    const fin = (buf[off] & 0x80) !== 0;
    const masked = (buf[off + 1] & 0x80) !== 0;
    let len = buf[off + 1] & 0x7f;
    let p = off + 2;
    if (len === 126) {
      if (buf.length - p < 2) break;
      len = buf.readUInt16BE(p); p += 2;
    } else if (len === 127) {
      if (buf.length - p < 8) break;
      len = Number(buf.readBigUInt64BE(p)); p += 8;
    }
    const maskLen = masked ? 4 : 0;
    if (buf.length - p < maskLen + len) break;
    const mask = masked ? buf.subarray(p, p + 4) : null;
    p += maskLen;
    const data = Buffer.from(buf.subarray(p, p + len));
    if (mask) for (let i = 0; i < data.length; i += 1) data[i] ^= mask[i % 4];
    frames.push({ op, fin, data });
    off = p + len;
  }
  return { frames, rest: buf.subarray(off) };
}

module.exports = { frame, readFrames };
