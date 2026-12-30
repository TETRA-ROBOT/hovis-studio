// @ts-check
'use strict';
/**
 * High-level servo operations on top of a bus (SerialBus or SimBus). Same vocabulary as the
 * Python `Buddy` class so kids who move from the app to Python code recognise the words.
 */
const P = require('../herkulex');
const M = require('./models');
const S = require('./status');
const R = require('./registers');
const { MODEL_POWER } = require('./lessons');

/** easeVoltage() puts the limit this far above the voltage now... */
const EASE_MARGIN_V = 0.5;
/** ...but never further than this above the factory limit: the alarm is there to protect the motor. */
const EASE_MAX_EXTRA_V = 1;
const CLASH_TRIES = 4;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @typedef {{ id: number, model: string, online: boolean, angle: number, position: number,
 *   voltage: number, heatPercent: number, effort: number, strong: boolean, moving: boolean,
 *   color: string, statusError: number, problems: string[], mood: string }} ServoState
 */

class ServoClient {
  /** @param {any} bus SerialBus | SimBus */
  constructor(bus) {
    this.bus = bus;
    /** @type {Map<number, { model: string, maxHeat: number, strong: boolean, color: string,
     *   eased?: { from: number, to: number } }>} eased = the Max. Voltage that easeVoltage() raised for now */
    this.servos = new Map();
    /** @type {number[]} IDs that several servos share, from the last scan() */
    this.clashes = [];
  }

  ids() { return [...this.servos.keys()].sort((a, b) => a - b); }
  modelOf(id) { return this.servos.get(id)?.model ?? M.DEFAULT_MODEL; }
  targets(id) { return id ? [id] : this.ids(); }

  async ping(id, timeoutMs = 30) {
    return (await this.bus.request(P.stat(id), id, P.CMD.STAT, timeoutMs)) !== null;
  }

  /**
   * Several servos with the same ID answer at the same moment, and their bytes get mixed up. One garbled
   * answer can be noise, so it asks again; a servo that is alone answers properly.
   */
  async isClash(id) {
    let garbled = 0;
    for (let i = 0; i < CLASH_TRIES; i += 1) {
      if (!(await this.ping(id, 40)) && this.bus.garbled) garbled += 1;
    }
    return garbled >= CLASH_TRIES - 1;
  }

  /**
   * Calls every ID (in `ids`, or first..last) and adds those that answer.
   * IDs that more than one servo has are not added; they are in `clashes` afterwards.
   * @param {{ first?: number, last?: number, ids?: number[],
   *   onProgress?: (id: number, found: number[], done: number, total: number) => void,
   *   shouldStop?: () => boolean }} [options]
   */
  async scan({ first = 0, last = P.MAX_ID, ids, onProgress, shouldStop } = {}) {
    const list = ids ?? Array.from({ length: last - first + 1 }, (_, i) => first + i);
    /** @type {number[]} */
    const found = [];
    this.clashes = [];
    for (let i = 0; i < list.length; i += 1) {
      if (shouldStop?.()) break;
      const id = list[i];
      let answered = await this.ping(id);
      // Mixed-up answers can look right once by chance, but then the model does not read.
      const model = answered ? await this.detectModel(id) : null;
      if (!model && this.bus.garbled) {
        if (await this.isClash(id)) {
          this.clashes.push(id);
          this.forget(id);
          answered = false;
        } else answered ||= await this.ping(id, 60);
      }
      if (answered) {
        found.push(id);
        await this.add(id, model);
      }
      onProgress?.(id, found, i + 1, list.length);
    }
    return found.map((id) => ({ id, model: this.modelOf(id) }));
  }

  async add(id, model = null) {
    await this.bus.send(P.ramWrite(id, P.RAM.ACK_POLICY, [1]));
    const detected = model ?? (await this.detectModel(id)) ?? M.DEFAULT_MODEL;
    const heat = await this.readRegisters('ram', id, P.RAM.MAX_TEMPERATURE, 1);
    this.servos.set(id, { model: detected, maxHeat: heat?.[0] || 0xdf, strong: false, color: 'off' });
    return detected;
  }

  forget(id) { this.servos.delete(id); }

  async detectModel(id) {
    const raw = await this.readRegisters('eep', id, P.EEP.MODEL, 2);
    return raw ? M.modelFromEep(raw[0], raw[1]) : null;
  }

  // ─── moving ──────────────────────────────────────────────────
  /** @param {{ id: number, angle: number, color?: string }[]} targets @param {number} ms */
  async moveMany(targets, ms) {
    const known = targets.filter((t) => this.servos.has(t.id));
    if (!known.length) return;
    for (const t of known) if (!this.servos.get(t.id)?.strong) await this.torque(t.id, true);
    const jog = known.map((t) => {
      const info = this.servos.get(t.id);
      const color = (t.color && S.colorName(t.color)) || info?.color || 'off';
      if (info) info.color = color;
      return { id: t.id, value: M.angleToPosition(M.getSpec(this.modelOf(t.id)), t.angle), led: S.COLOR_BITS[color] };
    });
    await this.bus.send(P.buildJog(jog, ms));
  }

  move(id, angle, ms = 1000, color) { return this.moveMany([{ id, angle, color }], ms); }

  /** Continuous rotation (wheel mode). speed -1023..1023, 0 stops. */
  async spin(id, speed) {
    const info = this.servos.get(id);
    if (!info) return;
    if (!info.strong) await this.torque(id, true);
    await this.bus.send(P.buildJog([{ id, value: speed, led: S.COLOR_BITS[info.color], spin: true }], 0));
  }

  /** Freezes in place; a position command also cancels wheel mode. */
  async stop(id = null) {
    const targets = [];
    for (const sid of this.targets(id)) {
      const angle = await this.readAngle(sid);
      if (angle !== null) targets.push({ id: sid, angle });
    }
    await this.moveMany(targets, 50);
  }

  center(ms = 1000) { return this.moveMany(this.ids().map((id) => ({ id, angle: 0 })), ms); }

  async color(id, name) {
    const color = S.colorName(name);
    if (!color) throw new Error(`unknown colour "${name}"`);
    for (const sid of this.targets(id)) {
      await this.bus.send(P.ramWrite(sid, P.RAM.LED, [S.COLOR_BITS[color]]));
      const info = this.servos.get(sid);
      if (info) info.color = color;
    }
  }

  async torque(id, strong) {
    for (const sid of this.targets(id)) {
      await this.bus.send(P.ramWrite(sid, P.RAM.TORQUE, [strong ? P.TORQUE.ON : P.TORQUE.FREE]));
      const info = this.servos.get(sid);
      if (info) info.strong = strong;
    }
  }

  // ─── reading ─────────────────────────────────────────────────
  /** @returns {Promise<number[] | null>} */
  async readRegisters(memory, id, addr, length) {
    const isRam = memory === 'ram';
    const cmd = isRam ? P.CMD.RAM_READ : P.CMD.EEP_READ;
    const packet = isRam ? P.ramRead(id, addr, length) : P.eepRead(id, addr, length);
    const reply = await this.bus.request(packet, id, cmd);
    const raw = reply ? P.registerBytes(reply) : null;
    return raw && raw.length === length ? [...raw] : null;
  }

  async writeRegisters(memory, id, addr, values) {
    await this.bus.send(memory === 'ram' ? P.ramWrite(id, addr, values) : P.eepWrite(id, addr, values));
  }

  async readAngle(id) {
    const raw = await this.readRegisters('ram', id, P.RAM.CAL_POSITION, 2);
    if (!raw) return null;
    const spec = M.getSpec(this.modelOf(id));
    return M.positionToAngle(spec, ((raw[1] & spec.msbMask) << 8) | raw[0]);
  }

  /** @returns {Promise<ServoState>} */
  async readState(id) {
    const model = this.modelOf(id);
    /** @type {ServoState} */
    const state = {
      id, model, online: false, angle: 0, position: 0, voltage: 0, heatPercent: 0, effort: 0,
      strong: false, moving: false, color: 'off', statusError: 0, problems: [], mood: '💤',
    };
    const reply = await this.bus.request(P.ramRead(id, P.BLOCK.START, P.BLOCK.LENGTH), id, P.CMD.RAM_READ);
    const raw = reply && P.registerBytes(reply);
    if (!reply || !raw || raw.length < P.BLOCK.LENGTH) return state;
    const spec = M.getSpec(model);
    const { error, detail } = P.statusOf(reply);
    const info = this.servos.get(id);
    state.online = true;
    state.strong = raw[0] === P.TORQUE.ON;
    state.color = S.colorFromBits(raw[1]);
    state.voltage = Math.round(raw[2] * M.voltPerCount(model) * 10) / 10;
    state.heatPercent = Math.min(100, Math.round((raw[3] * 100) / (info?.maxHeat || 0xdf)));
    state.position = ((raw[7] & spec.msbMask) << 8) | raw[6];
    state.angle = M.positionToAngle(spec, state.position);
    state.effort = P.toSigned16(raw[12], raw[13]);
    state.moving = Boolean(detail & S.DETAIL.MOVING);
    state.statusError = error;
    state.problems = S.problemCodes(error);
    state.mood = S.mood({ statusError: error, strong: state.strong, moving: state.moving });
    if (info) { info.strong = state.strong; info.color = state.color; }
    return state;
  }

  // ─── care & setup ────────────────────────────────────────────
  async fix(id = null) {
    for (const sid of this.targets(id)) await this.bus.send(P.ramWrite(sid, P.RAM.STATUS_ERROR, [0, 0]));
    await this.torque(id, true);
  }

  async reboot(id) {
    await this.bus.send(P.reboot(id));
    const info = this.servos.get(id);
    if (info) info.strong = false;
    await sleep(300);
    await this.bus.send(P.ramWrite(id, P.RAM.ACK_POLICY, [1]));
  }

  async changeId(oldId, newId) {
    if (!Number.isInteger(newId) || newId < 0 || newId > P.MAX_ID) throw new Error('id_range');
    if (newId !== oldId && ((await this.ping(newId)) || (await this.isClash(newId)))) throw new Error('id_taken');
    const model = this.modelOf(oldId);
    await this.bus.send(P.eepWrite(oldId, P.EEP.ID, [newId]));
    await this.reboot(oldId);
    if (!(await this.ping(newId, 200))) throw new Error('no_answer');
    this.forget(oldId);
    await this.add(newId, model);
  }

  /** keepId / keepBaud = HerkuleX Manager's "ID Skip" / "Baud Skip". */
  async factoryReset(id, keepId = true, keepBaud = true) {
    await this.bus.send(P.rollback(id, keepId, keepBaud));
    await this.reboot(id);
  }

  /**
   * Switches off a "voltage too high" alarm: raises Max. Voltage in RAM only (a power cycle brings the old
   * limit back) and clears the error flags. The torque stays as it is, so nothing starts to move.
   * @returns {Promise<{ volts: number, maxVolts: number }>}
   */
  async easeVoltage(id) {
    const info = this.servos.get(id);
    const limits = await this.readRegisters('ram', id, P.RAM.MIN_VOLTAGE, 2);
    const now = await this.readRegisters('ram', id, P.RAM.VOLTAGE, 1);
    if (!info || !limits || !now) throw new Error('no_answer');
    const [min, max] = limits;
    const [raw] = now;
    if (raw < min) throw new Error('voltage_low');
    const unit = M.voltPerCount(info.model);
    const top = Math.floor(((MODEL_POWER[info.model]?.eep.maxV ?? MODEL_POWER[M.DEFAULT_MODEL].eep.maxV) + EASE_MAX_EXTRA_V) / unit);
    if (raw >= top) throw new Error('voltage_high');
    const limit = Math.max(max, Math.min(top, raw + Math.ceil(EASE_MARGIN_V / unit)));
    if (limit !== max) {
      await this.writeRegisters('ram', id, P.RAM.MAX_VOLTAGE, [limit]);
      if ((await this.readRegisters('ram', id, P.RAM.MAX_VOLTAGE, 1))?.[0] !== limit) throw new Error('no_answer');
      info.eased = { from: info.eased?.to === max ? info.eased.from : max, to: limit };
    }
    await this.clearStatus(id);
    await sleep(200); // time for the servo to look at the voltage again
    if ((await this.readState(id)).statusError & 0x01) throw new Error('alarm_back');
    return { volts: Math.round(raw * unit * 10) / 10, maxVolts: Math.round(limit * unit * 10) / 10 };
  }

  /** Clears the error flags only (fix() also turns the torque back on). */
  async clearStatus(id) {
    await this.bus.send(P.ramWrite(id, P.RAM.STATUS_ERROR, [0, 0]));
  }

  // ─── expert: register map, RAM→EEP, trace, raw jog ───────────
  /** Reads the whole named map. @returns {Promise<{ bytes: number[], values: Record<string, number> } | null>} */
  async readMemory(id, memory) {
    const map = R.registerMap(memory, this.modelOf(id));
    const bytes = await this.readRegisters(memory, id, 0, R.mapLength(map));
    if (!bytes) return null;
    return { bytes, values: Object.fromEntries(map.map((e) => [e.key, R.decodeValue(e, bytes)])) };
  }

  async writeRegister(id, memory, key, value) {
    const entry = R.registerMap(memory, this.modelOf(id)).find((e) => e.key === key);
    if (!entry || entry.readOnly) throw new Error('read_only');
    await this.writeRegisters(memory, id, entry.addr, R.encodeValue(entry, Number(value)));
  }

  /** Saves the RAM copies of the settings into EEP so they survive a power cycle. */
  async ramToEep(id) {
    const length = R.mapLength(R.ramMap(this.modelOf(id)).filter((e) => e.mirror));
    const ram = await this.readRegisters('ram', id, 0, length);
    if (!ram) throw new Error('no_answer');
    // A limit raised only for now must not become the servo's own.
    const eased = this.servos.get(id)?.eased;
    if (eased && ram[P.RAM.MAX_VOLTAGE] === eased.to) ram[P.RAM.MAX_VOLTAGE] = eased.from;
    for (const run of R.mirrorRuns(this.modelOf(id))) {
      await this.writeRegisters('eep', id, run.eep, ram.slice(run.ram, run.ram + run.length));
    }
  }

  /**
   * One graph sample: RAM 54..73 in one read.
   * @returns {Promise<{ voltage: number, temperature: number, position: number, velocity: number,
   *   pwm: number, goal: number, desired: number, statusError: number, statusDetail: number } | null>}
   */
  async readTrace(id) {
    const reply = await this.bus.request(P.ramRead(id, 54, 20), id, P.CMD.RAM_READ);
    const raw = reply && P.registerBytes(reply);
    if (!reply || !raw || raw.length < 20) return null;
    const { error, detail } = P.statusOf(reply);
    const at = (addr) => raw[addr - 54] | (raw[addr - 53] << 8);
    const mask = M.getSpec(this.modelOf(id)).msbMask;
    return {
      voltage: Math.round(raw[0] * M.voltPerCount(this.modelOf(id)) * 100) / 100,
      temperature: raw[1],
      position: ((raw[5] & mask) << 8) | raw[4],
      velocity: P.toSigned16(raw[8], raw[9]),
      pwm: P.toSigned16(raw[10], raw[11]),
      goal: at(68),
      desired: at(70),
      statusError: error,
      statusDetail: detail,
    };
  }

  /**
   * Moves by raw position counts (expert tools work in counts, like HerkuleX Manager).
   * @param {{ id: number, value: number, led?: number, playtimeMs: number, spin?: boolean }[]} targets
   * @param {'S_JOG' | 'I_JOG'} mode
   */
  async jogRaw(targets, mode = 'S_JOG') {
    if (!targets.length) return;
    for (const t of targets) if (this.servos.has(t.id) && !this.servos.get(t.id)?.strong) await this.torque(t.id, true);
    const packet = mode === 'I_JOG'
      ? P.buildIJog(targets)
      : P.buildJog(targets, Math.max(...targets.map((t) => t.playtimeMs)));
    await this.bus.send(packet);
  }

  /** Changes the servo's baud rate. The app must reconnect at the new speed afterwards. */
  async setBaud(id, baud) {
    const code = P.BAUD_CODES[baud];
    if (code === undefined) throw new Error('baud_unsupported');
    await this.bus.send(P.eepWrite(id, P.EEP.BAUD, [code]));
    await this.bus.send(P.reboot(id));
  }

  gainAddresses(id, memory) {
    const base = memory === 'ram' ? P.RAM : P.EEP;
    const fields = { kp: base.KP, kd: base.KD, ki: base.KI };
    if (M.getSpec(this.modelOf(id)).hasVelocityGain) Object.assign(fields, { velKp: base.VEL_KP, velKi: base.VEL_KI });
    return fields;
  }

  async readGains(id, memory = 'ram') {
    /** @type {Record<string, number | null>} */
    const gains = {};
    for (const [name, addr] of Object.entries(this.gainAddresses(id, memory))) {
      const raw = await this.readRegisters(memory, id, addr, 2);
      gains[name] = raw ? raw[0] | (raw[1] << 8) : null;
    }
    return gains;
  }

  async writeGains(id, memory, gains) {
    for (const [name, addr] of Object.entries(this.gainAddresses(id, memory))) {
      const value = Number(gains[name]);
      if (Number.isInteger(value) && value >= 0 && value <= 32767) {
        await this.writeRegisters(memory, id, addr, P.word(value));
      }
    }
  }
}

module.exports = { ServoClient, sleep };
