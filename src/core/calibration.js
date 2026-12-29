// @ts-check
'use strict';
/**
 * Servo zero calibration over the DRC-005T (servo packets pass through it), the same steps as
 * herkulex_buddy's calibration.py:
 *
 *   1. torque off, the robot is held in its home pose by hand
 *   2. read the servo's calibrated position (RAM 58) and its calibration difference
 *   3. write difference - (target - position) to RAM, read back; if the servo counts the other way,
 *      try difference + (target - position); keep whichever lands on target, else restore
 *   4. save the value that worked to EEP (kept after power off)
 *
 * Which registers and position bits a model has comes from servo/registers.js and servo/models.js.
 */
const H = require('./herkulex');
const { DEFAULT_MODEL, getSpec, modelFromEep } = require('./servo/models');
const { eepMap, ramMap } = require('./servo/registers');

const TOLERANCE = 2;
/** Largest difference a servo takes, by the size of its register. */
const LIMIT = Object.freeze({ 1: 127, 2: 2047 });

/** @param {number} model1 @param {number} model2 EEP 0 and 1 @returns {string} e.g. "DRS-0101" */
function modelName(model1, model2) {
  return modelFromEep(model1, model2) ?? DEFAULT_MODEL;
}

/** Where a model keeps its calibration difference. @param {string} model @returns {{ ram: number, eep: number, size: 1 | 2, limit: number }} */
function registerFor(model) {
  const [eep, ram] = [eepMap(model), ramMap(model)].map((map) => map.filter((e) => e.key === 'calibration')[0]);
  return { ram: ram.addr, eep: eep.addr, size: eep.size, limit: LIMIT[eep.size] };
}

/** @param {ArrayLike<number>} bytes @param {1 | 2} size */
function decode(bytes, size) {
  if (size === 1) return bytes[0] & 0x80 ? bytes[0] - 256 : bytes[0];
  return H.toSigned16(bytes[0], bytes[1]);
}

/** @param {number} value @param {1 | 2} size @returns {number[]} */
function encode(value, size) {
  return size === 1 ? [value & 0xff] : H.word(value & 0xffff);
}

/**
 * @typedef {{ request: (packet: Buffer, id: number, cmd: number) => Promise<H.Packet | null>,
 *   write: (packet: Buffer) => Promise<void>, sleep?: (ms: number) => Promise<void> }} ServoIo
 */

/** @param {ServoIo} io @param {number} id @returns {Promise<string>} */
async function readModel(io, id) {
  const r = await io.request(H.eepRead(id, H.EEP.MODEL, 2), id, H.CMD.EEP_READ);
  const v = r ? H.registerBytes(r) : Buffer.alloc(0);
  return v.length >= 2 ? modelName(v[0], v[1]) : DEFAULT_MODEL;
}

/**
 * Bits of the position word to look at. The 10-bit models (0-1023) keep 13 bits like DR-SIM does, not
 * just the 10 they move in: a servo whose zero is far off can read 1030, and must not look like 6.
 * @param {string} model
 */
function positionMask(model) {
  const { maxPosition, msbMask } = getSpec(model);
  return maxPosition === 1023 ? 0x1fff : (msbMask << 8) | 0xff;
}

/** @param {ServoIo} io @param {number} id @param {string} [model] @returns {Promise<number | null>} */
async function readPosition(io, id, model = DEFAULT_MODEL) {
  const r = await io.request(H.ramRead(id, H.RAM.CAL_POSITION, 2), id, H.CMD.RAM_READ);
  const v = r ? H.registerBytes(r) : Buffer.alloc(0);
  return v.length >= 2 ? (v[0] | (v[1] << 8)) & positionMask(model) : null;
}

/** @param {ServoIo} io @param {number} id @param {string} model @returns {Promise<number | null>} */
async function readDifference(io, id, model) {
  const reg = registerFor(model);
  const r = await io.request(H.ramRead(id, reg.ram, reg.size), id, H.CMD.RAM_READ);
  const v = r ? H.registerBytes(r) : Buffer.alloc(0);
  return v.length >= reg.size ? decode(v, reg.size) : null;
}

/** @param {ServoIo} io @param {number} id @param {string} model @param {number} value @param {boolean} save */
async function writeDifference(io, id, model, value, save) {
  const reg = registerFor(model);
  if (value < -reg.limit || value > reg.limit) throw calError('cal_range', `${id}번 서보의 보정 값(${value})이 너무 커요. 혼을 한 칸 옮겨 끼워 주세요.`);
  await io.write(H.ramWrite(id, reg.ram, encode(value, reg.size)));
  if (save) await io.write(H.eepWrite(id, reg.eep, encode(value, reg.size)));
}

/** @param {string} code @param {string} message */
function calError(code, message) {
  return Object.assign(new Error(message), { code });
}

/**
 * @param {ServoIo} io @param {number[]} ids
 * @returns {Promise<{ id: number, model: string, position: number, diff: number }[]>} position -1 = no answer
 */
async function readAll(io, ids) {
  const out = [];
  for (const id of ids) {
    const model = await readModel(io, id);
    const position = await readPosition(io, id, model);
    const diff = position === null ? null : await readDifference(io, id, model);
    out.push({ id, model, position: position ?? -1, diff: diff ?? 0 });
  }
  return out;
}

/**
 * Makes the servo's present (hand-held) position read as `target`.
 * @param {ServoIo} io @param {number} id @param {number} target
 * @returns {Promise<{ before: number, after: number, diff: number }>}
 */
async function calibrate(io, id, target) {
  const sleep = io.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  await io.write(H.ramWrite(id, H.RAM.TORQUE, [H.TORQUE.FREE])); // moving the zero under torque jerks the joint
  const model = await readModel(io, id);
  const before = await readPosition(io, id, model);
  const old = before === null ? null : await readDifference(io, id, model);
  if (before === null || old === null) throw calError('cal_no_reply', `${id}번 서보가 대답하지 않아요.`);
  const delta = Math.round(target) - before;
  if (delta === 0) return { before, after: before, diff: old };
  for (const sign of [1, -1]) {
    const value = old - sign * delta;
    if (Math.abs(value) > registerFor(model).limit) continue;
    await writeDifference(io, id, model, value, false);
    await sleep(30);
    const after = await readPosition(io, id, model);
    if (after !== null && Math.abs(after - target) <= TOLERANCE) {
      await writeDifference(io, id, model, value, true);
      return { before, after, diff: value };
    }
  }
  await writeDifference(io, id, model, old, false);
  if (Math.abs(delta) > registerFor(model).limit) throw calError('cal_range', `${id}번 관절이 너무 많이 틀어졌어요(${delta}). 혼을 다시 끼워 주세요.`);
  throw calError('cal_failed', `${id}번 서보의 영점을 맞추지 못했어요. 관절을 손으로 잡고 다시 해 주세요.`);
}

/** @param {ServoIo} io @param {number} id */
async function clear(io, id) {
  await io.write(H.ramWrite(id, H.RAM.TORQUE, [H.TORQUE.FREE]));
  await writeDifference(io, id, await readModel(io, id), 0, true);
}

module.exports = {
  TOLERANCE, modelName, registerFor, positionMask, decode, encode, readModel, readPosition, readDifference,
  writeDifference, readAll, calibrate, clear,
};
