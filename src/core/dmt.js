// @ts-check
'use strict';
/**
 * DR-SIM motion files (*.dmt).
 *
 *   0   "DMT1.0"
 *   6   name, 21 bytes (DR-SIM leaves old text here; the file name is what counts)
 *   27  byte, copied to the robot as is
 *   28  uint16 frame count
 *   30..37 DR-SIM bookkeeping (sometimes frame count / total time), kept as read
 *   38  robot kind (1/2 HOVIS Lite, 0 Fighter), 39 reserved, 40 axis count n
 *   41  frames, (2n + 35) bytes each:
 *         flag | n x uint16 position | uint16 time ms | int16 delay ms | 30 bytes extra
 *       A frame moves to its positions in `time` ms; the next starts `time + delay` ms later
 *       (a negative delay overlaps the frames).
 *   then "ME" and a DR-SIM-only section (kept byte for byte when a file is saved again).
 */

const timeline = require('./timeline');

const MAGIC = 'DMT1.0';
const HEADER = 41;

/**
 * @typedef {{ flag: number, positions: number[], time: number, delay: number, extra: Buffer }} Frame
 * @typedef {{ name: string, axes: number, kind: number, header: Buffer, frames: Frame[], trailer: Buffer,
 *   sourceFrames: number }} Motion
 */

/** @param {number} n */
function frameSize(n) {
  return 2 * n + 35;
}

/** @param {Buffer} buf @param {string} [name] @returns {Motion} */
function parseDmt(buf, name = '') {
  if (buf.length < HEADER || buf.subarray(0, 6).toString('latin1') !== MAGIC) throw new Error('not a DR-SIM motion (.dmt)');
  const axes = buf[40];
  const count = buf.readUInt16LE(28);
  const size = frameSize(axes);
  if (HEADER + count * size + 2 > buf.length) throw new Error('motion file is cut short');
  /** @type {Frame[]} */
  const frames = [];
  for (let f = 0; f < count; f += 1) {
    const o = HEADER + f * size;
    const positions = [];
    for (let i = 0; i < axes; i += 1) positions.push(buf.readUInt16LE(o + 1 + i * 2));
    frames.push({
      flag: buf[o], positions,
      time: buf.readUInt16LE(o + 1 + axes * 2), delay: buf.readInt16LE(o + 3 + axes * 2),
      extra: Buffer.from(buf.subarray(o + 5 + axes * 2, o + size)),
    });
  }
  const end = HEADER + count * size;
  if (buf.subarray(end, end + 2).toString('latin1') !== 'ME') throw new Error('motion file: end mark missing');
  return {
    name, axes, kind: buf[38], header: Buffer.from(buf.subarray(0, HEADER)), frames,
    trailer: Buffer.from(buf.subarray(end + 2)), sourceFrames: count,
  };
}

/** @param {Motion} m @returns {Buffer} */
function writeDmt(m) {
  const size = frameSize(m.axes);
  const header = Buffer.alloc(HEADER);
  m.header.copy(header, 0, 0, Math.min(HEADER, m.header.length));
  header.write(MAGIC, 0, 'latin1');
  header.writeUInt16LE(m.frames.length, 28);
  header[38] = m.kind;
  header[40] = m.axes;
  const body = Buffer.alloc(m.frames.length * size);
  m.frames.forEach((f, k) => {
    const o = k * size;
    body[o] = f.flag;
    for (let i = 0; i < m.axes; i += 1) body.writeUInt16LE(clampPosition(f.positions[i] ?? 512), o + 1 + i * 2);
    body.writeUInt16LE(Math.max(0, Math.min(0xffff, Math.round(f.time))), o + 1 + m.axes * 2);
    body.writeInt16LE(Math.max(-0x8000, Math.min(0x7fff, Math.round(f.delay))), o + 3 + m.axes * 2);
    (f.extra || Buffer.alloc(30)).copy(body, o + 5 + m.axes * 2, 0, 30);
  });
  // DR-SIM's trailer describes the frames it saved; keep it only while the frame count is unchanged.
  const keep = m.sourceFrames === m.frames.length && m.trailer.length ? m.trailer : Buffer.from('FE', 'latin1');
  return Buffer.concat([header, body, Buffer.from('ME', 'latin1'), keep]);
}

/** @param {number} p */
function clampPosition(p) {
  return Math.max(0, Math.min(0xffff, Math.round(p))); // DR-SIM files sometimes hold values above 1023; keep them
}

/** @param {number} axes @param {number[]} positions @param {number} [kind] @returns {Motion} */
function newMotion(axes, positions, kind = 2) {
  return {
    name: '', axes, kind, header: Buffer.alloc(HEADER), trailer: Buffer.from('FE', 'latin1'), sourceFrames: 1,
    frames: [{ flag: 1, positions: positions.slice(0, axes), time: 1000, delay: 0, extra: Buffer.alloc(30) }],
  };
}

/** @param {Motion} m */
function duration(m) {
  return timeline.duration(m.frames);
}

/** @param {Motion} m @param {number} t @param {number[]} start */
function poseAt(m, t, start) {
  return timeline.poseAt(m.frames, t, start);
}

module.exports = { parseDmt, writeDmt, newMotion, duration, poseAt, frameSize, HEADER };
