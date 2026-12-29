// @ts-check
'use strict';
/**
 * Virtual servos that speak the real packet protocol, so practice mode exercises exactly the
 * same code path as real hardware (checksums, ACK policy, S_JOG, EEP/RAM, reboot).
 * Mirrors herkulex_buddy/sim_bus.py.
 */
const { EventEmitter } = require('node:events');
const P = require('../herkulex');
const { getSpec } = require('./models');

const EEP_SIZE = 54;
const RAM_SIZE = 74;
const MAX_TEMP_RAW = 0xdf;
const SPIN_DEG_PER_SEC_PER_UNIT = 0.3;

/**
 * Factory EEP values that differ from the generic defaults above, per model.
 * DRS-0602: manual "[Kor]Herkulex0602 manual_140804.pdf" p.19-21 (checked against a real servo, fw 0.82).
 * Other models keep the generic defaults until their manuals are checked.
 */
const FACTORY_EEP = Object.freeze({
  'DRS-0602': [
    [8, [0x5F]], // Alarm LED Policy
    [9, [0x15]], // Torque Policy: voltage, temperature, overload
    [11, [80]], [12, [95]], [13, [170]], // max temperature, min/max voltage
    [26, [...P.word(10627), ...P.word(22129)]], // min/max position (about ±160°)
    [30, [...P.word(70), ...P.word(0), ...P.word(0)]], // position Kp, Kd, Ki
  ],
});

class SimServo {
  /** @param {number} id @param {string} model @param {() => number} clock seconds */
  constructor(id, model, clock) {
    this.spec = getSpec(model);
    this.clock = clock;
    const digits = this.spec.name.slice(4);
    this.eep = new Uint8Array(EEP_SIZE);
    this.eep[0] = Number(digits.slice(0, 2));
    this.eep[1] = Number(digits.slice(2));
    this.eep[P.EEP.BAUD] = P.BAUD_CODES[115200];
    this.eep[P.EEP.ID] = id;
    this.eep[7] = 1;
    this.eep[11] = MAX_TEMP_RAW;
    // Factory PID defaults from the C++ driver's model table (Kp 440, Kd 8000, Ki 0; velocity 100/12000).
    this.eep.set([...P.word(440), ...P.word(8000), ...P.word(0)], P.EEP.KP);
    if (this.spec.hasVelocityGain) this.eep.set([...P.word(100), ...P.word(12000)], P.EEP.VEL_KP);
    const factory = FACTORY_EEP[this.spec.name];
    if (factory) for (const [addr, bytes] of factory) this.eep.set(bytes, addr);
    /** DRS-0602 counts in °C up to 80, the others in ADC steps up to 0xDF: `heat` is kept in the latter. */
    this.heatScale = this.eep[11] / MAX_TEMP_RAW;
    this.ram = new Uint8Array(RAM_SIZE);
    this.position = this.spec.center;
    this.heat = 110;
    this.boot();
  }

  get id() { return this.ram[P.RAM.ID]; }
  get strong() { return this.ram[P.RAM.TORQUE] === P.TORQUE.ON; }

  boot() {
    this.ram.set(this.eep.subarray(6, EEP_SIZE), 0);
    this.ram[P.RAM.TORQUE] = P.TORQUE.FREE;
    this.ram[P.RAM.LED] = 0;
    this.holdHere();
  }

  holdHere() {
    this.start = this.goal = this.position;
    this.t0 = this.t1 = this.clock();
    this.spinSpeed = 0;
  }

  currentPosition() {
    const now = this.clock();
    if (this.strong && this.spinSpeed) {
      const span = this.spec.maxPosition + 1;
      const delta = (this.spinSpeed * SPIN_DEG_PER_SEC_PER_UNIT * (now - this.t0)) / this.spec.degPerCount;
      this.position = (((this.start + delta) % span) + span) % span;
    } else if (this.strong && now < this.t1) {
      let r = (now - this.t0) / (this.t1 - this.t0);
      r = r * r * (3 - 2 * r); // ease in/out like a real servo profile
      this.position = this.start + (this.goal - this.start) * r;
    } else if (this.strong) {
      this.position = this.goal;
    }
    return this.position;
  }

  moving() { return this.strong && (this.spinSpeed !== 0 || this.clock() < this.t1); }

  jog(value, setByte, playtime) {
    this.currentPosition();
    this.ram[P.RAM.LED] = (setByte >> 2) & 0x07;
    this.start = this.position;
    this.t0 = this.clock();
    if (setByte & 0x02) {
      const speed = value & 0x03ff;
      this.spinSpeed = value & 0x4000 ? -speed : speed;
      this.goal = this.position; // a wheel stops where it is; it does not turn back to an old goal
      this.t1 = this.t0;
      return;
    }
    this.spinSpeed = 0;
    if (value > this.spec.maxPosition) {
      this.ram[P.RAM.STATUS_ERROR] |= 0x02;
      value = this.spec.maxPosition;
    }
    this.goal = value;
    this.t1 = this.t0 + Math.max(playtime * 0.0112, 0.001);
  }

  /** A virtual hand can only turn the horn while the servo is relaxed, like the real thing. */
  handTurn(position) {
    if (!this.strong) this.position = Math.max(0, Math.min(this.spec.maxPosition, position));
  }

  refreshRam() {
    const position = Math.round(this.currentPosition());
    const moving = this.moving();
    this.heat = Math.max(100, Math.min(200, this.heat + (moving ? 0.4 : -0.2) + (Math.random() - 0.5) * 0.6));
    this.ram[P.RAM.VOLTAGE] = 99 + Math.floor(Math.random() * 3);
    this.ram[P.RAM.TEMPERATURE] = Math.floor(this.heat * this.heatScale);
    this.ram.set(P.word(position), P.RAM.CAL_POSITION);
    this.ram.set(P.word(position), P.RAM.ABS_POSITION);
    this.ram.set(P.word(Math.abs(this.spinSpeed) || (moving ? 300 : 0)), P.RAM.PWM);
    const velocity = Math.round(position - (this.lastPosition ?? position));
    this.lastPosition = position;
    this.ram.set(P.word(velocity & 0xffff), 62);
    this.ram.set(P.word(Math.round(this.goal)), 68);
    this.ram.set(P.word(position), 70);
    this.ram[P.RAM.STATUS_DETAIL] = (moving ? 0x01 : 0x02) | (this.strong ? 0x40 : 0);
  }

  statusBytes() { return [this.ram[P.RAM.STATUS_ERROR], this.ram[P.RAM.STATUS_DETAIL]]; }

  /** @returns {number[] | null} reply payload, or null when the command has no reply data */
  handle(cmd, data) {
    this.refreshRam();
    if ((cmd === P.CMD.RAM_READ || cmd === P.CMD.EEP_READ) && data.length >= 2) {
      const memory = cmd === P.CMD.RAM_READ ? this.ram : this.eep;
      const [addr, len] = data;
      const values = Array.from({ length: len }, (_, i) => memory[addr + i] ?? 0);
      return [addr, len, ...values, ...this.statusBytes()];
    }
    if ((cmd === P.CMD.RAM_WRITE || cmd === P.CMD.EEP_WRITE) && data.length >= 2) {
      const memory = cmd === P.CMD.RAM_WRITE ? this.ram : this.eep;
      const [addr, len] = data;
      if (cmd === P.CMD.RAM_WRITE && addr === P.RAM.TORQUE) { this.currentPosition(); this.holdHere(); }
      if (addr < memory.length) memory.set(data.subarray(2, 2 + len).subarray(0, memory.length - addr), addr);
      return this.statusBytes();
    }
    if (cmd === P.CMD.REBOOT) { this.boot(); return null; }
    if (cmd === P.CMD.ROLLBACK) {
      const keep = { id: this.eep[P.EEP.ID], baud: this.eep[P.EEP.BAUD] };
      this.eep.set(new SimServo(253, this.spec.name, this.clock).eep);
      if (data[0]) this.eep[P.EEP.ID] = keep.id;
      if (data[1]) this.eep[P.EEP.BAUD] = keep.baud;
      return null;
    }
    return cmd === P.CMD.STAT ? this.statusBytes() : null;
  }

  wantsReply(cmd) {
    const policy = this.ram[P.RAM.ACK_POLICY];
    if (cmd === P.CMD.STAT) return true;
    if (cmd === P.CMD.RAM_READ || cmd === P.CMD.EEP_READ) return policy >= 1;
    return policy >= 2 && ![P.CMD.S_JOG, P.CMD.I_JOG, P.CMD.REBOOT].includes(cmd);
  }
}

class SimBus extends EventEmitter {
  /**
   * @param {Record<number, string>} [servos] id -> model
   * @param {() => number} [clock] seconds
   */
  constructor(servos = { 1: 'DRS-0101', 2: 'DRS-0101', 3: 'DRS-0602' }, clock = () => performance.now() / 1000) {
    super();
    this.kind = 'sim';
    this.label = 'sim';
    this.clock = clock;
    this.servos = Object.entries(servos).map(([id, model]) => new SimServo(Number(id), model, clock));
    /** @type {Buffer[]} */
    this.sent = [];
  }

  async open() {}
  async close() {}

  targets(id) {
    return id === P.BROADCAST_ID ? this.servos : this.servos.filter((s) => s.id === id);
  }

  /** @param {Buffer} packet @returns {import('../herkulex').Packet[]} */
  deliver(packet) {
    this.sent.push(packet);
    if (this.sent.length > 500) this.sent.splice(0, 250);
    this.emit('packet', { dir: 'tx', bytes: Buffer.from(packet) });
    /** @type {import('../herkulex').Packet[]} */
    const replies = [];
    for (const frame of P.parsePackets(packet).packets) {
      if (frame.cmd === P.CMD.S_JOG) { this.deliverJog(frame.data); continue; }
      if (frame.cmd === P.CMD.I_JOG) { this.deliverIJog(frame.data); continue; }
      for (const servo of this.targets(frame.id)) {
        const answer = servo.handle(frame.cmd, frame.data);
        if (answer && frame.id !== P.BROADCAST_ID && servo.wantsReply(frame.cmd)) {
          replies.push(...P.parsePackets(P.buildPacket(servo.id, frame.cmd | P.ACK_FLAG, answer)).packets);
        }
      }
    }
    for (const r of replies) this.emit('packet', { dir: 'rx', bytes: P.buildPacket(r.id, r.cmd, r.data) });
    return replies;
  }

  deliverIJog(data) {
    for (let i = 0; i + 4 < data.length; i += 5) {
      for (const servo of this.targets(data[i + 3])) servo.jog(data[i] | (data[i + 1] << 8), data[i + 2], data[i + 4]);
    }
  }

  deliverJog(data) {
    for (let i = 1; i + 3 < data.length; i += 4) {
      for (const servo of this.targets(data[i + 3])) servo.jog(data[i] | (data[i + 1] << 8), data[i + 2], data[0]);
    }
  }

  async send(packet) { this.deliver(packet); }

  async request(packet, id, cmd) {
    return this.deliver(packet).find((p) => P.isReplyTo(p, id, cmd)) ?? null;
  }

  async raw(bytes) {
    return this.deliver(bytes).map((r) => P.buildPacket(r.id, r.cmd, r.data));
  }

  handTurn(id, position) {
    for (const servo of this.targets(id)) servo.handTurn(position);
  }
}

module.exports = { SimBus, SimServo };
