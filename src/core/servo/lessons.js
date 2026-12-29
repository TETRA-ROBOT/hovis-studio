// @ts-check
'use strict';
/**
 * Facts and small calculators for the 📚 Learn tab. Pure functions, no I/O, so they are tested
 * with node:test and reach the renderer through the whitelisted IPC methods learnFacts,
 * learnPower and learnPacket.
 *
 * Every number below comes from the official manuals in hovis-guide/www/guide/herkulex/:
 *   [0101]  drs-0101/[ENG] Herkulex Manual_20140218.pdf   (one manual for DRS-0101 and DRS-0201)
 *   [0401]  drs-0401/[Eng]Herkulex0401 manual_140804.pdf
 *   [0402]  drs-0402/[Eng]Herkulex0402 manual_140804.pdf
 *   [0601]  drs-0601/[Eng]Herkulex0601 manual_140804.pdf
 *   [0602]  drs-0602/[Eng]Herkulex0602 manual_140804.pdf
 *   [ARD]   HerkuleX_Arduino_API.zip → HerkuleX_Arduino_Uno_Due.pdf (Arduino library manual, 2014-03-28)
 * Page numbers are the printed page numbers (they match the PDF page index in these files).
 * The PDFs use a font whose code points are shifted by +29; the text was decoded before reading.
 * Numbers a manual does not give are left null on purpose (e.g. stall current) — never guessed.
 */
const P = require('../herkulex');
const { getSpec, angleToPosition } = require('./models');
const { COLOR_BITS } = require('./status');

/**
 * Power facts per model.
 *   inputV    operating input voltage range              [0101] p.9 · [0401..0602] p.8 "Input Voltage"
 *   ratedV    recommended / rated voltage               [0401..0602] p.8 "Rated Voltage : 12.0V";
 *             DRS-0101/0201: [ARD] p.1 table "동작전압 7.4V" and [0101] p.9 (all ratings "at 7.4V")
 *   current   the only current the manual gives:
 *             DRS-0101/0201 "Rated Current" at 7.4 V with a given load        [0101] p.9
 *             DRS-04xx/06xx "Standby Current" @ 14.8 V (not moving!)          [0401..0602] p.8
 *             Stall / maximum current is not in any of these manuals → not listed.
 *   stallNm   stall torque and the voltage it is measured at                 same pages
 *   tempC     operating temperature range (°C)                               same pages
 *   maxBaud   maximum baud rate ([0101] p.9 "0.67Mbps"; [04xx/06xx] p.8 "Maximum 1Mbps")
 *   defaultId factory ID: [0101] p.22 e(ID) default 0xFD; [04xx/06xx] p.19 "Default(0XDB,219)"
 *   eep       factory Min/Max Voltage and Max Temperature (EEP 11..13, RAM 5..7):
 *             [0101] p.22: Max Temp 0xDF (≈85 °C), Min Voltage 0x5B (6.714 V), Max Voltage 0x89 (10 V),
 *                          raw ADC values, Voltage = 0.074 × ADC ([0101] p.25, p.29)
 *             [04xx/06xx] p.19: Max Temp 80 (°C), Min Voltage 95, Max Voltage 170, 1 = 0.1 V
 */
const MODEL_POWER = Object.freeze({
  'DRS-0101': {
    inputV: [7.4, 7.4], ratedV: 7.4,
    current: { kind: 'rated', mA: 450, atV: 7.4, loadNm: 0.17 },
    stallNm: 1.2, stallAtV: 7.4, tempC: [0, 85], maxBaud: 666666, defaultId: 253,
    eep: { voltUnit: 'adc', minVoltRaw: 0x5b, maxVoltRaw: 0x89, minV: 6.714, maxV: 10, maxTempRaw: 0xdf, maxTempC: 85 },
    source: '[ENG] Herkulex Manual_20140218.pdf p.9, p.22',
  },
  'DRS-0201': {
    inputV: [7, 12], ratedV: 7.4,
    current: { kind: 'rated', mA: 670, atV: 7.4, loadNm: 0.22 },
    stallNm: 2.4, stallAtV: 7.4, tempC: [0, 85], maxBaud: 666666, defaultId: 253,
    eep: { voltUnit: 'adc', minVoltRaw: 0x5b, maxVoltRaw: 0x89, minV: 6.714, maxV: 10, maxTempRaw: 0xdf, maxTempC: 85 },
    source: '[ENG] Herkulex Manual_20140218.pdf p.9, p.22',
  },
  'DRS-0401': {
    inputV: [9.5, 14.8], ratedV: 12,
    current: { kind: 'standby', mA: 30, atV: 14.8 },
    stallNm: 5.1, stallAtV: 14.8, tempC: [0, 80], maxBaud: 1000000, defaultId: 219,
    eep: { voltUnit: 'tenth', minVoltRaw: 95, maxVoltRaw: 170, minV: 9.5, maxV: 17, maxTempRaw: 80, maxTempC: 80 },
    source: '[Eng]Herkulex0401 manual_140804.pdf p.8, p.19',
  },
  'DRS-0402': {
    inputV: [9.5, 14.8], ratedV: 12,
    current: { kind: 'standby', mA: 33, atV: 14.8 },
    stallNm: 5.1, stallAtV: 14.8, tempC: [0, 80], maxBaud: 1000000, defaultId: 219,
    eep: { voltUnit: 'tenth', minVoltRaw: 95, maxVoltRaw: 170, minV: 9.5, maxV: 17, maxTempRaw: 80, maxTempC: 80 },
    source: '[Eng]Herkulex0402 manual_140804.pdf p.8, p.19',
  },
  'DRS-0601': {
    inputV: [9.5, 14.8], ratedV: 12,
    current: { kind: 'standby', mA: 30, atV: 14.8 },
    stallNm: 7.6, stallAtV: 14.8, tempC: [0, 80], maxBaud: 1000000, defaultId: 219,
    eep: { voltUnit: 'tenth', minVoltRaw: 95, maxVoltRaw: 170, minV: 9.5, maxV: 17, maxTempRaw: 80, maxTempC: 80 },
    source: '[Eng]Herkulex0601 manual_140804.pdf p.8, p.19',
  },
  'DRS-0602': {
    inputV: [9.5, 14.8], ratedV: 12,
    current: { kind: 'standby', mA: 33, atV: 14.8 },
    stallNm: 7.6, stallAtV: 14.8, tempC: [0, 80], maxBaud: 1000000, defaultId: 219,
    eep: { voltUnit: 'tenth', minVoltRaw: 95, maxVoltRaw: 170, minV: 9.5, maxV: 17, maxTempRaw: 80, maxTempC: 80 },
    source: '[Eng]Herkulex0602 manual_140804.pdf p.8, p.19',
  },
});

/**
 * Connector and wiring facts.
 *   pins      [0101] p.17 and [0602] p.13 "Connector Pin": 1 GND, 2 VDD, 3 TXD, 4 RXD
 *             ("TXD, RXD shown from HerkuleX perspective" — cross them to the controller)
 *   part      [0101] p.52–53: 2.00 mm pitch YW200-04 wafer (servo) / YH200-04 housing (cable),
 *             current rating AC/DC 3 A, wire AWG #24–#28; the Manager Kit uses YW200-04 too ([0602] p.44)
 *   serial    [0101] p.18 · [0602] p.14: 8 data bits, 1 stop bit, no parity, no flow control,
 *             full-duplex asynchronous serial at TTL level ([0101] p.9)
 *   ioVolt    [ARD] p.3: HerkuleX I/O level is 5 V (a 3.3 V board such as the Arduino Due may need a level shifter)
 *   defaultBaud 115200 for every model ([0101] p.18, [0401..0602] p.14)
 *   bauds     [0101] p.18: 57,600 / 115,200 / 0.2M / 0.25M / 0.4M / 0.5M / 0.667M;
 *             [0401..0602] p.14 adds 1 Mbaud
 *   jogMax    one S_JOG reaches up to 53 servos, one I_JOG up to 43 ([0101] p.40)
 */
const WIRING = Object.freeze({
  pins: [
    { pin: 1, name: 'GND' }, { pin: 2, name: 'VDD' }, { pin: 3, name: 'TXD' }, { pin: 4, name: 'RXD' },
  ],
  pitchMm: 2.0, wafer: 'YW200-04', housing: 'YH200-04', connectorA: 3, awg: [24, 28],
  dataBits: 8, stopBits: 1, parity: 'none', ioVolt: 5,
  defaultBaud: 115200,
  bauds01: [57600, 115200, 200000, 250000, 400000, 500000, 666666],
  bauds0406: [57600, 115200, 200000, 250000, 400000, 500000, 666666, 1000000],
  maxId: P.MAX_ID, broadcastId: P.BROADCAST_ID, sJogMax: 53, iJogMax: 43,
});

/**
 * Status Error bits (RAM 48): [0602] p.32 and [ARD] p.9. Bit 0x20 (driver fault) is not supported
 * on DRS-0602 ([0602] p.19). problem = the key the Care tab already explains (status.js / i18n problem.*).
 */
const STATUS_BITS = Object.freeze([
  { bit: 0x01, name: 'Exceed Input Voltage limit', problem: 'power' },
  { bit: 0x02, name: 'Exceed allowed POT limit', problem: 'too_far' },
  { bit: 0x04, name: 'Exceed Temperature limit', problem: 'too_hot' },
  { bit: 0x08, name: 'Invalid Packet', problem: 'confused' },
  { bit: 0x10, name: 'Overload detected', problem: 'overload' },
  { bit: 0x20, name: 'Driver fault', problem: 'driver' },
  { bit: 0x40, name: 'EEP REG distorted', problem: 'memory' },
]);

/** The models the Learn tab has manuals for, in size order. */
const LEARN_MODELS = Object.freeze(Object.keys(MODEL_POWER));

function facts() {
  return { models: MODEL_POWER, wiring: WIRING, statusBits: STATUS_BITS, playtimeMs: 11.2, maxPlaytimeMs: P.MAX_PLAYTIME_MS };
}

/**
 * Where a supply voltage sits against a model's input range.
 * @returns {'low' | 'ok' | 'high' | 'unknown'}
 */
function voltageCheck(model, volts) {
  const spec = MODEL_POWER[model];
  const v = Number(volts);
  if (!spec || !Number.isFinite(v) || v <= 0) return 'unknown';
  const [min, max] = spec.inputV;
  if (v < min - 1e-9) return 'low';
  if (v > max + 1e-9) return 'high';
  return 'ok';
}

/**
 * Power budget for N servos on one supply.
 * mAPerServo defaults to the manual's rated current when there is one (DRS-0101/0201) and is
 * null otherwise: the 04xx/06xx manuals give only standby current, which says nothing about moving.
 * The connector check uses the 3 A rating of the YW200/YH200 connector every servo passes power
 * through in a daisy chain ([0101] p.52–53).
 * @param {{ model: string, count: number, mAPerServo?: number | null, volts?: number }} input
 */
function powerBudget({ model, count, mAPerServo, volts }) {
  const spec = MODEL_POWER[model];
  if (!spec) throw new RangeError(`unknown model ${model}`);
  const n = Math.max(1, Math.min(P.MAX_ID + 1, Math.floor(Number(count) || 1)));
  const fromManual = spec.current.kind === 'rated' ? spec.current.mA : null;
  const typed = Number(mAPerServo);
  const perServo = mAPerServo !== undefined && mAPerServo !== null && mAPerServo !== '' && Number.isFinite(typed) && typed > 0
    ? typed : fromManual;
  const supplyV = Number.isFinite(Number(volts)) && Number(volts) > 0 ? Number(volts) : spec.ratedV;
  const totalmA = perServo === null ? null : Math.round(perServo * n);
  const connectormA = WIRING.connectorA * 1000;
  return {
    model, count: n, supplyV,
    perServomA: perServo,
    perServoFromManual: perServo !== null && perServo === fromManual,
    standbymA: spec.current.kind === 'standby' ? spec.current.mA * n : null,
    totalmA,
    totalA: totalmA === null ? null : Math.round(totalmA / 10) / 100,
    watts: totalmA === null ? null : Math.round(totalmA * supplyV / 100) / 10,
    voltage: voltageCheck(model, supplyV),
    connectorOk: totalmA === null ? null : totalmA <= connectormA,
    // how many servos one power feed can carry before the 3 A connector rating is passed
    perFeed: perServo === null ? null : Math.max(1, Math.floor(connectormA / perServo)),
  };
}

/** Byte-by-byte explanation of a request packet, including how the checksums are made. */
function explainPacket(id, cmd, data = []) {
  const bytes = [...P.buildPacket(id, cmd, data)];
  const size = bytes[2];
  const terms = [size, id & 0xff, cmd & 0xff, ...data.map((b) => b & 0xff)];
  const xor = terms.reduce((a, b) => a ^ b, 0);
  return {
    bytes, hex: P.hex(bytes), size, id: id & 0xff, cmd: cmd & 0xff, cmdName: P.CMD_NAMES[cmd & 0xff] ?? '?',
    data: data.map((b) => b & 0xff), terms, xor, cs1: bytes[5], cs2: bytes[6],
  };
}

/**
 * The example packets of the Programming lesson, built with the real protocol.js.
 *   torque: RAM_WRITE r(Torque Control, 52) ← 0x60       ([0101] p.44 Example 3, [0101] p.30)
 *   led:    RAM_WRITE r(LED Control, 53) ← G1 | B2 | R4   ([0101] p.44 Example 1, p.25)
 *   move:   S_JOG [playtime, posLSB, posMSB, SET, ID]      ([0602] p.40; playtime 1 = 11.2 ms, p.38)
 *           SET = LED bits 2..4 (green, blue, red), bit 1 = wheel mode ([0602] p.40 SJOG_TAG)
 *   stat:   STAT, always answered whatever the ACK policy  ([0101] p.40)
 *   reboot: REBOOT                                         ([0101] p.50)
 * @param {'torque' | 'led' | 'move' | 'stat' | 'reboot'} kind
 * @param {{ id?: number, angle?: number, seconds?: number, color?: string, model?: string }} [options]
 */
function lessonPacket(kind, { id = 1, angle = 30, seconds = 1, color = 'green', model = 'DRS-0101' } = {}) {
  const sid = Math.max(0, Math.min(P.BROADCAST_ID, Math.round(Number(id) || 0)));
  const led = COLOR_BITS[color] ?? 0;
  /** @type {{ key: string, value: number, index: number }[]} */
  let parts = [];
  let packet;
  let extra = {};
  if (kind === 'torque') {
    packet = explainPacket(sid, P.CMD.RAM_WRITE, [P.RAM.TORQUE, 1, P.TORQUE.ON]);
    parts = [{ key: 'addr', value: P.RAM.TORQUE }, { key: 'len', value: 1 }, { key: 'torqueOn', value: P.TORQUE.ON }].map((p, index) => ({ ...p, index }));
  } else if (kind === 'led') {
    packet = explainPacket(sid, P.CMD.RAM_WRITE, [P.RAM.LED, 1, led]);
    parts = [{ key: 'addr', value: P.RAM.LED }, { key: 'len', value: 1 }, { key: 'ledBits', value: led }].map((p, index) => ({ ...p, index }));
  } else if (kind === 'move') {
    const spec = getSpec(model);
    const position = angleToPosition(spec, angle);
    const ms = Math.max(0, Number(seconds) || 0) * 1000;
    const playtime = P.msToPlaytime(ms);
    const set = (led & 0x07) << 2;
    packet = explainPacket(sid, P.CMD.S_JOG, [playtime, position & 0xff, (position >> 8) & 0xff, set, sid]);
    parts = [
      { key: 'playtime', value: playtime }, { key: 'posLsb', value: position & 0xff },
      { key: 'posMsb', value: (position >> 8) & 0xff }, { key: 'set', value: set }, { key: 'jogId', value: sid },
    ].map((p, index) => ({ ...p, index }));
    // same bytes as protocol.buildJog, which the Play tab uses
    if (P.hex(P.buildJog([{ id: sid, value: position, led }], ms)) !== packet.hex) throw new Error('jog mismatch');
    extra = { position, playtime, playtimeMs: Math.round(playtime * 11.2), model: spec.name, degPerCount: spec.degPerCount, center: spec.center };
  } else if (kind === 'stat') {
    packet = explainPacket(sid, P.CMD.STAT, []);
  } else if (kind === 'reboot') {
    packet = explainPacket(sid, P.CMD.REBOOT, []);
  } else {
    throw new RangeError(`unknown lesson packet ${kind}`);
  }
  return { kind, ...packet, parts, led, ...extra };
}

module.exports = {
  MODEL_POWER, WIRING, STATUS_BITS, LEARN_MODELS,
  facts, voltageCheck, powerBudget, explainPacket, lessonPacket,
};
