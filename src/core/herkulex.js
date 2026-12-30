// @ts-check
'use strict';
/**
 * HerkuleX packet building and parsing. Pure functions, no I/O, so the same code runs in the
 * Electron main process, in tests and (later) in a Windows build without changes.
 *
 *   FF FF | size | id | cmd | checksum1 | checksum2 | data...
 *
 * Mirrors herkulex_buddy/protocol.py; test/protocol_vectors.json holds packets captured from the
 * C++ herkulex_driver so all three implementations stay byte-identical.
 */

const HEADER = 0xff;
const MIN_PACKET_SIZE = 7;
const MAX_PACKET_SIZE = 223;
const BROADCAST_ID = 0xfe;
const MAX_ID = 0xfd;
const ACK_FLAG = 0x40;
const MAX_PLAYTIME_MS = 2856;

const CMD = Object.freeze({
  EEP_WRITE: 0x01, EEP_READ: 0x02, RAM_WRITE: 0x03, RAM_READ: 0x04,
  I_JOG: 0x05, S_JOG: 0x06, STAT: 0x07, ROLLBACK: 0x08, REBOOT: 0x09,
});

const EEP = Object.freeze({ MODEL: 0, BAUD: 4, ID: 6, KP: 30, KD: 32, KI: 34, VEL_KP: 40, VEL_KI: 42 });
const RAM = Object.freeze({
  ID: 0, ACK_POLICY: 1, MAX_TEMPERATURE: 5, MIN_VOLTAGE: 6, MAX_VOLTAGE: 7, KP: 24, KD: 26, KI: 28, VEL_KP: 34, VEL_KI: 36,
  STATUS_ERROR: 48, STATUS_DETAIL: 49, TORQUE: 52, LED: 53, VOLTAGE: 54, TEMPERATURE: 55,
  CAL_POSITION: 58, ABS_POSITION: 60, PWM: 64,
});
const BLOCK = Object.freeze({ START: 52, LENGTH: 14 });
const TORQUE = Object.freeze({ FREE: 0x00, BRAKE: 0x40, ON: 0x60 });

/**
 * EEP baud register values: the servo divides 2,000,000 by (value + 1).
 * 1 Mbps (0x01) works on the 0x02 series (DRS-0102/0402/0602) but not in HerkuleX Manager,
 * which stops at 666666.
 */
const BAUD_CODES = Object.freeze({
  57600: 0x22, 115200: 0x10, 200000: 0x09, 250000: 0x07, 400000: 0x04, 500000: 0x03, 666666: 0x02,
  1000000: 0x01,
});

const CMD_NAMES = Object.freeze(Object.fromEntries(Object.entries(CMD).map(([name, code]) => [code, name])));

/**
 * @param {number} size @param {number} id @param {number} cmd @param {ArrayLike<number>} data
 * @returns {[number, number]}
 */
function checksums(size, id, cmd, data) {
  let cs1 = size ^ id ^ cmd;
  for (let i = 0; i < data.length; i += 1) cs1 ^= data[i];
  cs1 &= 0xfe;
  return [cs1, ~cs1 & 0xfe];
}

/** @param {number} id @param {number} cmd @param {ArrayLike<number>} [data] @returns {Buffer} */
function buildPacket(id, cmd, data = []) {
  const payload = Buffer.from(Array.from(data, (b) => b & 0xff));
  const size = MIN_PACKET_SIZE + payload.length;
  if (size > MAX_PACKET_SIZE) throw new RangeError(`packet too long (${size} bytes)`);
  const [cs1, cs2] = checksums(size, id, cmd, payload);
  return Buffer.concat([Buffer.from([HEADER, HEADER, size, id, cmd, cs1, cs2]), payload]);
}

/**
 * @typedef {{ id: number, cmd: number, data: Buffer }} Packet
 */

/**
 * Extracts every complete, valid packet from `buffer`.
 * @param {Buffer} buffer
 * @returns {{ packets: Packet[], rest: Buffer }} rest = bytes to keep for the next call
 */
function parsePackets(buffer) {
  /** @type {Packet[]} */
  const packets = [];
  let pos = 0;
  while (true) {
    const start = buffer.indexOf(Buffer.from([HEADER, HEADER]), pos);
    if (start < 0) {
      const keep = buffer.length > pos && buffer[buffer.length - 1] === HEADER ? 1 : 0;
      return { packets, rest: buffer.subarray(buffer.length - keep) };
    }
    pos = start;
    if (buffer.length - pos < MIN_PACKET_SIZE) return { packets, rest: buffer.subarray(pos) };
    const size = buffer[pos + 2];
    if (size < MIN_PACKET_SIZE || size > MAX_PACKET_SIZE) { pos += 1; continue; }
    if (buffer.length - pos < size) return { packets, rest: buffer.subarray(pos) };
    const frame = buffer.subarray(pos, pos + size);
    const data = frame.subarray(7);
    const [cs1, cs2] = checksums(size, frame[3], frame[4], data);
    if (cs1 !== frame[5] || cs2 !== frame[6]) { pos += 1; continue; }
    packets.push({ id: frame[3], cmd: frame[4], data: Buffer.from(data) });
    pos += size;
  }
}

/** @param {Packet} packet @param {number} id @param {number} cmd */
function isReplyTo(packet, id, cmd) {
  return (packet.cmd & ACK_FLAG) !== 0 && packet.id === id && (packet.cmd & ~ACK_FLAG) === cmd;
}

/** READ reply layout: [addr, len, values..., statusError, statusDetail] */
function registerBytes(/** @type {Packet} */ packet) {
  if (packet.data.length < 4) return Buffer.alloc(0);
  return packet.data.subarray(2, 2 + packet.data[1]);
}

/** @returns {{ error: number, detail: number }} */
function statusOf(/** @type {Packet} */ packet) {
  const n = packet.data.length;
  return n < 2 ? { error: 0, detail: 0 } : { error: packet.data[n - 2], detail: packet.data[n - 1] };
}

const word = (/** @type {number} */ value) => [value & 0xff, (value >> 8) & 0xff];
const toSigned16 = (/** @type {number} */ lsb, /** @type {number} */ msb) => {
  const value = (msb << 8) | lsb;
  return value & 0x8000 ? value - 0x10000 : value;
};

/** @param {number} ms */
function msToPlaytime(ms) {
  if (ms <= 0) return 0;
  return Math.trunc(Math.min(ms, MAX_PLAYTIME_MS) / 11.2);
}

const ramWrite = (id, addr, values) => buildPacket(id, CMD.RAM_WRITE, [addr, values.length, ...values]);
const ramRead = (id, addr, length) => buildPacket(id, CMD.RAM_READ, [addr, length]);
const eepWrite = (id, addr, values) => buildPacket(id, CMD.EEP_WRITE, [addr, values.length, ...values]);
const eepRead = (id, addr, length) => buildPacket(id, CMD.EEP_READ, [addr, length]);
const stat = (id) => buildPacket(id, CMD.STAT);
const reboot = (id) => buildPacket(id, CMD.REBOOT);
/** Factory reset. Keeping ID and baud by default so the servo can still be found afterwards. */
const rollback = (id, keepId = true, keepBaud = true) =>
  buildPacket(id, CMD.ROLLBACK, [keepId ? 1 : 0, keepBaud ? 1 : 0]);

/**
 * @typedef {{ id: number, value: number, led?: number, spin?: boolean }} JogTarget
 *   value = goal position, or speed (-1023..1023) when spin is true
 */

/**
 * S_JOG moves several servos with one packet so they start and finish together.
 * @param {JogTarget[]} targets @param {number} playtimeMs
 */
function buildJog(targets, playtimeMs) {
  if (!targets.length) throw new RangeError('no servos to move');
  const data = [msToPlaytime(playtimeMs)];
  for (const t of targets) {
    let value = t.value;
    if (t.spin) {
      value = Math.max(-1023, Math.min(1023, Math.round(value)));
      if (value < 0) value = -value | 0x4000; // bit 14 = reverse
    }
    const setByte = (((t.led ?? 0) & 0x07) << 2) | (t.spin ? 0x02 : 0x00);
    data.push(...word(value), setByte, t.id);
  }
  return buildPacket(targets.length === 1 ? targets[0].id : BROADCAST_ID, CMD.S_JOG, data);
}

/**
 * I_JOG gives every servo its own play time (S_JOG shares one).
 * @param {(JogTarget & { playtimeMs: number })[]} targets
 */
function buildIJog(targets) {
  if (!targets.length) throw new RangeError('no servos to move');
  const data = [];
  for (const t of targets) {
    let value = t.value;
    if (t.spin) {
      value = Math.max(-1023, Math.min(1023, Math.round(value)));
      if (value < 0) value = -value | 0x4000;
    }
    const setByte = (((t.led ?? 0) & 0x07) << 2) | (t.spin ? 0x02 : 0x00);
    data.push(...word(value), setByte, t.id, msToPlaytime(t.playtimeMs));
  }
  return buildPacket(targets.length === 1 ? targets[0].id : BROADCAST_ID, CMD.I_JOG, data);
}

/** Hex text like "FF FF 07 FD 07 FE 00" (spaces, commas or 0x prefixes allowed) -> bytes. */
function parseHex(text) {
  const tokens = String(text ?? '').replace(/0x/gi, ' ').split(/[\s,]+/).filter(Boolean);
  const bytes = tokens.map((tok) => (/^[0-9a-f]{1,2}$/i.test(tok) ? parseInt(tok, 16) : NaN));
  if (!bytes.length || bytes.some(Number.isNaN)) throw new Error('bad_hex');
  return Buffer.from(bytes);
}

const hex = (/** @type {ArrayLike<number>} */ bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');

/**
 * One line for the packet console, in HerkuleX Manager's layout:
 *   FF FF [size] id (cmd) {cs1 cs2} data
 * @param {Buffer} frame a complete packet
 */
function describePacket(frame) {
  if (frame.length < MIN_PACKET_SIZE || frame[0] !== HEADER || frame[1] !== HEADER) return { text: hex(frame), valid: false };
  const cmd = frame[4];
  const base = cmd & ~ACK_FLAG;
  const name = `${CMD_NAMES[base] ?? `0x${base.toString(16)}`}${cmd & ACK_FLAG ? ' ACK' : ''}`;
  const [cs1, cs2] = checksums(frame[2], frame[3], cmd, frame.subarray(7));
  const valid = cs1 === frame[5] && cs2 === frame[6] && frame[2] === frame.length;
  return {
    id: frame[3], cmd, name, valid,
    text: `FF FF [${hex([frame[2]])}] ${hex([frame[3]])} (${name}) {${hex([frame[5], frame[6]])}} ${hex(frame.subarray(7))}`.trim(),
  };
}

module.exports = {
  HEADER, MIN_PACKET_SIZE, MAX_PACKET_SIZE, BROADCAST_ID, MAX_ID, ACK_FLAG, MAX_PLAYTIME_MS,
  CMD, CMD_NAMES, EEP, RAM, BLOCK, TORQUE, BAUD_CODES,
  checksums, buildPacket, parsePackets, isReplyTo, registerBytes, statusOf, word, toSigned16,
  msToPlaytime, ramWrite, ramRead, eepWrite, eepRead, stat, reboot, rollback, buildJog, buildIJog,
  parseHex, hex, describePacket,
};
