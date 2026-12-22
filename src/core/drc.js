// @ts-check
'use strict';
/**
 * DRC-005T controller packets (HOVIS Lite / Eco Plus / Genie), from the "Hovis Lite DRC Register &
 * Protocol Manual". Same frame and checksums as HerkuleX servos; the controller answers to ID 253
 * and passes servo commands (S_JOG, RAM_WRITE ...) through to the servos on its bus.
 */
const H = require('./herkulex');

const DRC_ID = 0xfd;
const CMD = Object.freeze({
  EEP_WRITE: 0x11, EEP_READ: 0x12, RAM_WRITE: 0x13, RAM_READ: 0x14, CON_CHECK: 0x15,
  PLAY_MOTION: 0x16, PLAY_TASK: 0x17, PLAY_BUZZ: 0x18, STAT: 0x19, ROLLBACK: 0x1a, REBOOT: 0x1b,
  ZIGBEE: 0x1c, REMOCON: 0x1d,
});
const RAM = Object.freeze({ PLAYING_MOTION: 68, PLAYING_TASK: 69 });
const TASK = Object.freeze({ RUN: 0, DEBUG: 1, STEP: 2, STOP: 254 });
const STOP_MOTION = 254;

/** @param {number} no 0..127, or 254 to stop @param {boolean} [readyOnly] only ease into the first frame */
function playMotion(no, readyOnly = false) {
  return H.buildPacket(DRC_ID, CMD.PLAY_MOTION, [no, readyOnly ? 1 : 0]);
}

function stopMotion() {
  return playMotion(STOP_MOTION);
}

/** @param {number} instruction TASK.* */
function playTask(instruction) {
  return H.buildPacket(DRC_ID, CMD.PLAY_TASK, [instruction]);
}

/** @param {number} no 1..63 */
function playBuzz(no) {
  return H.buildPacket(DRC_ID, CMD.PLAY_BUZZ, [0, no]);
}

function reboot() {
  return H.buildPacket(DRC_ID, CMD.REBOOT, []);
}

function status() {
  return H.buildPacket(DRC_ID, CMD.STAT, []);
}

/** @param {number} address @param {number} length */
function ramRead(address, length) {
  return H.buildPacket(DRC_ID, CMD.RAM_READ, [address, length]);
}

/**
 * Moves DRS-0101 servos behind the controller together (S_JOG, passed through by the DRC).
 * @param {{ id: number, position: number }[]} targets positions 0..1023
 * @param {number} ms travel time (11.2 ms units on the wire, max 2856 ms)
 */
function moveServos(targets, ms) {
  const playtime = Math.max(0, Math.min(255, Math.round(ms / 11.2)));
  const data = [playtime];
  for (const t of targets) {
    const p = Math.max(0, Math.min(1023, Math.round(t.position)));
    data.push(p & 0xff, p >> 8, 0x00, t.id);
  }
  return H.buildPacket(H.BROADCAST_ID, H.CMD.S_JOG, data);
}

/** Torque on/off for every servo (broadcast RAM write, register 52). @param {boolean} on */
function torqueAll(on) {
  return H.buildPacket(H.BROADCAST_ID, H.CMD.RAM_WRITE, [H.RAM.TORQUE, 1, on ? H.TORQUE.ON : H.TORQUE.FREE]);
}

/**
 * Asks one servo behind the controller for its position, the way DR-SIM's "robot pose capture" does:
 * a HerkuleX RAM_READ of the calibrated position (register 58, 2 bytes), passed through by the DRC.
 * @param {number} id servo ID
 */
function readServoPosition(id) {
  return H.ramRead(id, H.RAM.CAL_POSITION, 2);
}

/**
 * The position in a servo's reply to readServoPosition, or null if the bytes hold no such reply.
 * DR-SIM keeps the low 13 bits.
 * @param {Buffer} bytes @param {number} id @returns {number | null}
 */
function servoPositionFrom(bytes, id) {
  for (const p of H.parsePackets(bytes).packets) {
    if (!H.isReplyTo(p, id, H.CMD.RAM_READ) || p.data[0] !== H.RAM.CAL_POSITION) continue;
    const v = H.registerBytes(p);
    if (v.length >= 2) return (v[0] | (v[1] << 8)) & 0x1fff;
  }
  return null;
}

/**
 * Positions in S_JOG packets (moveServos), by servo ID; for the virtual robot.
 * @param {Buffer} bytes @returns {Map<number, number>}
 */
function jogTargets(bytes) {
  const out = new Map();
  for (const p of H.parsePackets(bytes).packets) {
    if (p.cmd !== H.CMD.S_JOG) continue;
    for (let o = 1; o + 4 <= p.data.length; o += 4) out.set(p.data[o + 3], p.data[o] | (p.data[o + 1] << 8));
  }
  return out;
}

/** A servo's reply to readServoPosition, for the virtual robot. @param {number} id @param {number} position */
function servoPositionReply(id, position) {
  return H.buildPacket(id, H.CMD.RAM_READ | H.ACK_FLAG, [H.RAM.CAL_POSITION, 2, position & 0xff, position >> 8, 0, 0]);
}

module.exports = {
  DRC_ID, CMD, RAM, TASK, playMotion, stopMotion, playTask, playBuzz, reboot, status, ramRead,
  moveServos, torqueAll, readServoPosition, servoPositionFrom, jogTargets, servoPositionReply,
};
