// @ts-check
'use strict';
/**
 * Named EEP / RAM register maps, in the order HerkuleX Manager's "상세속성설정" table shows them.
 * Checked against register dumps of real DRS-0602 servos (firmware 0.82).
 *
 * RAM 0..47 mirrors EEP 6..53 (the servo copies them at boot); RAM 48+ is live status.
 * The two series differ at the end of the map: the 0x02 models (0102/0402/0602) have velocity
 * gains, a 2-byte calibration difference and an absolute 2nd position.
 */
const { getSpec } = require('./models');

/**
 * @typedef {{ key: string, name: string, addr: number, size: 1 | 2, signed?: boolean,
 *   readOnly?: boolean, mirror?: boolean }} RegisterEntry
 *   mirror = a RAM copy of an EEP setting (RAM→EEP copies these)
 */

/** Settings that live in EEP and are mirrored to RAM at addr - 6. */
function settings(series2) {
  /** @type {RegisterEntry[]} */
  const list = [
    { key: 'id', name: 'ID', addr: 6, size: 1 },
    { key: 'ackPolicy', name: 'ACK Policy', addr: 7, size: 1 },
    { key: 'alarmLedPolicy', name: 'Alarm LED Policy', addr: 8, size: 1 },
    { key: 'torquePolicy', name: 'Torque Policy', addr: 9, size: 1 },
    { key: 'maxTemperature', name: 'Max. Temperature', addr: 11, size: 1 },
    { key: 'minVoltage', name: 'Min. Voltage', addr: 12, size: 1 },
    { key: 'maxVoltage', name: 'Max. Voltage', addr: 13, size: 1 },
    { key: 'accelRatio', name: 'Acceleration Ratio', addr: 14, size: 1 },
    { key: 'maxAccelTime', name: 'Max. Acceleration Time', addr: 15, size: 1 },
    { key: 'deadZone', name: 'Dead Zone', addr: 16, size: 1 },
    { key: 'saturatorOffset', name: 'Saturator Offset', addr: 17, size: 1 },
    { key: 'saturatorSlope', name: 'Saturator Slope', addr: 18, size: 2 },
    { key: 'pwmOffset', name: 'PWM Offset', addr: 20, size: 1, signed: true },
    { key: 'minPwm', name: 'Min. PWM', addr: 21, size: 1 },
    { key: 'maxPwm', name: 'Max. PWM', addr: 22, size: 2 },
    { key: 'overloadPwm', name: 'Overload PWM Threshold', addr: 24, size: 2 },
    { key: 'minPosition', name: 'Min. Position', addr: 26, size: 2 },
    { key: 'maxPosition', name: 'Max. Position', addr: 28, size: 2 },
    { key: 'kp', name: 'Position Kp', addr: 30, size: 2 },
    { key: 'kd', name: 'Position Kd', addr: 32, size: 2 },
    { key: 'ki', name: 'Position Ki', addr: 34, size: 2 },
    { key: 'ff1', name: 'Position Feedforward 1st Gain', addr: 36, size: 2 },
    { key: 'ff2', name: 'Position Feedforward 2nd Gain', addr: 38, size: 2 },
  ];
  if (series2) {
    list.push(
      { key: 'velKp', name: 'Velocity Kp', addr: 40, size: 2 },
      { key: 'velKi', name: 'Velocity Ki', addr: 42, size: 2 });
  }
  list.push(
    { key: 'ledBlinkPeriod', name: 'LED Blink Period', addr: 44, size: 1 },
    { key: 'adcFaultPeriod', name: 'ADC Fault Check Period', addr: 45, size: 1 },
    { key: 'garbagePeriod', name: 'Packet Garbage Check Period', addr: 46, size: 1 },
    { key: 'stopDetectPeriod', name: 'Stop Detection Period', addr: 47, size: 1 },
    { key: 'overloadDetectPeriod', name: 'Overload Detection Period', addr: 48, size: 1 },
    { key: 'stopThreshold', name: 'Stop Threshold', addr: 49, size: 1 },
    { key: 'inposMargin', name: 'Inposition Margin', addr: 50, size: 1 },
    series2
      ? { key: 'calibration', name: 'Calibration Difference', addr: 52, size: 2, signed: true }
      : { key: 'calibration', name: 'Calibration Difference', addr: 53, size: 1, signed: true });
  return list;
}

/** @param {string} model @returns {RegisterEntry[]} */
function eepMap(model) {
  const series2 = getSpec(model).hasVelocityGain;
  return [
    { key: 'model1', name: 'Model No1', addr: 0, size: 1, readOnly: true },
    { key: 'model2', name: 'Model No2', addr: 1, size: 1, readOnly: true },
    { key: 'version1', name: 'Version1', addr: 2, size: 1, readOnly: true },
    { key: 'version2', name: 'Version2', addr: 3, size: 1, readOnly: true },
    { key: 'baud', name: 'Baud Rate', addr: 4, size: 1 },
    ...settings(series2),
  ];
}

/** @param {string} model @returns {RegisterEntry[]} */
function ramMap(model) {
  const series2 = getSpec(model).hasVelocityGain;
  return [
    ...settings(series2).map((e) => ({ ...e, addr: e.addr - 6, mirror: true })),
    { key: 'statusError', name: 'Status Error', addr: 48, size: 1 },
    { key: 'statusDetail', name: 'Status Detail', addr: 49, size: 1 },
    { key: 'torqueControl', name: 'Torque Control', addr: 52, size: 1 },
    { key: 'ledControl', name: 'LED Control', addr: 53, size: 1 },
    { key: 'voltage', name: 'Voltage', addr: 54, size: 1, readOnly: true },
    { key: 'temperature', name: 'Temperature', addr: 55, size: 1, readOnly: true },
    { key: 'currentMode', name: 'Current Control Mode', addr: 56, size: 1, readOnly: true },
    { key: 'tick', name: 'Tick', addr: 57, size: 1, readOnly: true },
    { key: 'calPosition', name: 'Calibrated Position', addr: 58, size: 2, readOnly: true },
    { key: 'absPosition', name: 'Absolute Position', addr: 60, size: 2, readOnly: true },
    { key: 'diffPosition', name: 'Differential Position', addr: 62, size: 2, signed: true, readOnly: true },
    { key: 'pwm', name: 'PWM', addr: 64, size: 2, signed: true, readOnly: true },
    series2
      ? { key: 'abs2Position', name: 'Absolute 2nd Position', addr: 66, size: 2, readOnly: true }
      : { key: 'aux1', name: 'Aux 1', addr: 66, size: 2, readOnly: true },
    { key: 'goalPosition', name: 'Absolute Goal Position', addr: 68, size: 2, readOnly: true },
    { key: 'desiredPosition', name: 'Absolute Desired Trajectory Position', addr: 70, size: 2, readOnly: true },
    { key: 'desiredVelocity', name: 'Desired Velocity', addr: 72, size: 2, signed: true, readOnly: true },
  ];
}

/** @param {'eep' | 'ram'} memory @param {string} model */
function registerMap(memory, model) {
  return memory === 'ram' ? ramMap(model) : eepMap(model);
}

/** Bytes to read to cover the whole map. */
function mapLength(/** @type {RegisterEntry[]} */ map) {
  return Math.max(...map.map((e) => e.addr + e.size));
}

/** @param {RegisterEntry} entry @param {ArrayLike<number>} bytes the whole memory from address 0 */
function decodeValue(entry, bytes) {
  let value = bytes[entry.addr] ?? 0;
  if (entry.size === 2) value |= (bytes[entry.addr + 1] ?? 0) << 8;
  if (entry.signed) {
    const bit = entry.size === 2 ? 0x8000 : 0x80;
    if (value & bit) value -= bit * 2;
  }
  return value;
}

/** @param {RegisterEntry} entry @param {number} value @returns {number[]} little-endian bytes */
function encodeValue(entry, value) {
  const max = entry.size === 2 ? 0xffff : 0xff;
  const min = entry.signed ? -(max + 1) / 2 : 0;
  const top = entry.signed ? (max + 1) / 2 - 1 : max;
  if (!Number.isInteger(value) || value < min || value > top) throw new Error('value_range');
  const raw = value & max;
  return entry.size === 2 ? [raw & 0xff, raw >> 8] : [raw];
}

/**
 * Groups the writable RAM mirrors into contiguous [addr, length] runs so RAM→EEP never writes
 * the reserved bytes in between (their RAM and EEP contents differ on real servos).
 * @param {string} model @returns {{ ram: number, eep: number, length: number }[]}
 */
function mirrorRuns(model) {
  const entries = ramMap(model).filter((e) => e.mirror).sort((a, b) => a.addr - b.addr);
  /** @type {{ ram: number, eep: number, length: number }[]} */
  const runs = [];
  for (const e of entries) {
    const last = runs[runs.length - 1];
    if (last && last.ram + last.length === e.addr) last.length += e.size;
    else runs.push({ ram: e.addr, eep: e.addr + 6, length: e.size });
  }
  return runs;
}

module.exports = { eepMap, ramMap, registerMap, mapLength, decodeValue, encodeValue, mirrorRuns };
