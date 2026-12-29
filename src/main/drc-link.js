// @ts-check
'use strict';
/**
 * Serial link to a DRC-005T. Two modes on the same port:
 *  - packets: live control (play motion, move servos, torque) - fire and forget
 *  - bytes:   bootloader download, read(n, timeout) collects exactly what the controller echoes
 */
const { EventEmitter } = require('node:events');
const drc = require('../core/drc');
const boot = require('../core/bootloader');
const H = require('../core/herkulex');
const { BusError, classifyOpenError, writeToPort } = require('../core/servo/serial-bus');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 'busy' means a robot at work in the Studio, so a port that another program has gets a name of its own. @param {any} err */
function openError(err) {
  const known = classifyOpenError(err);
  return known.code === 'busy' ? new BusError('port_busy', known.message) : known;
}

/** Emits 'close' when the port goes away by itself (cable out, port broken), not after close(). */
class DrcLink extends EventEmitter {
  /** @param {string} path @param {number} baudRate @param {any} [SerialPort] serialport's class, or a pretend one in tests */
  constructor(path, baudRate, SerialPort = undefined) {
    super();
    this.path = path;
    this.baudRate = baudRate;
    this.SerialPort = SerialPort;
    /** @type {any} */
    this.port = null;
    /** @type {Promise<void> | null} */
    this.opening = null;
    this.closed = false; // for good: enterBootloader closes and opens the port in between
    /** @type {number[]} */
    this.rx = [];
    /** @type {(() => void) | null} */
    this.wake = null;
  }

  /** @param {any} [SerialPort] serialport's class, or a pretend one in tests */
  static async list(SerialPort = require('serialport').SerialPort) {
    return (await SerialPort.list()).map((p) => ({ path: p.path, label: `${p.path}${p.manufacturer ? ` (${p.manufacturer})` : ''}` }));
  }

  get isOpen() {
    return Boolean(this.port?.isOpen);
  }

  open() {
    this.opening = this.openPort();
    return this.opening;
  }

  async openPort() {
    if (this.closed) throw new BusError('not_connected', 'the link is closed');
    const SerialPort = this.SerialPort ?? require('serialport').SerialPort;
    const port = new SerialPort({ path: this.path, baudRate: this.baudRate, autoOpen: false });
    await new Promise((resolve, reject) => {
      port.open((/** @type {any} */ err) => (err ? reject(openError(err)) : resolve(undefined)));
    });
    this.port = port;
    port.on('data', (/** @type {Buffer} */ d) => {
      this.rx.push(...d);
      this.wake?.();
    });
    const lost = () => { if (this.port === port) this.emit('close'); };
    port.on('close', lost);
    port.on('error', lost);
  }

  async closePort() {
    const port = this.port;
    this.port = null;
    if (port?.isOpen) await new Promise((r) => port.close(() => r(undefined)));
  }

  /** Once this resolves nothing here touches the port any more, not even an open() that was on its way. */
  async close() {
    this.closed = true;
    await this.opening?.catch(() => undefined);
    await this.closePort();
  }

  /** @param {Buffer} bytes */
  async write(bytes) {
    await writeToPort(this.port, bytes);
  }

  /** @param {number} count @param {number} timeoutMs */
  async read(count, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (this.rx.length < count && Date.now() < deadline) {
      await new Promise((r) => {
        this.wake = () => r(undefined);
        setTimeout(r, Math.max(1, deadline - Date.now()));
      });
      this.wake = null;
    }
    return Buffer.from(this.rx.splice(0, count));
  }

  /**
   * Whether a DRC answers here: its STAT reply (ID 253). Read-only, nothing moves.
   * @param {number} [timeoutMs] @returns {Promise<boolean>}
   */
  async probe(timeoutMs = 250) {
    this.rx = [];
    await this.write(drc.status());
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await new Promise((r) => {
        this.wake = () => r(undefined);
        setTimeout(r, Math.max(1, deadline - Date.now()));
      });
      this.wake = null;
      if (H.parsePackets(Buffer.from(this.rx)).packets.some((p) => H.isReplyTo(p, drc.DRC_ID, drc.CMD.STAT))) {
        this.rx = [];
        return true;
      }
    }
    this.rx = [];
    return false;
  }

  /**
   * Reads each servo's position, one at a time as DR-SIM does. A servo that does not answer gives null.
   * @param {number[]} ids @param {number} [timeoutMs] per servo @returns {Promise<(number | null)[]>}
   */
  async readPositions(ids, timeoutMs = 80) {
    const out = await this.readEach(ids, timeoutMs);
    // A HOVIS Lite servo answers in about 16 ms, but right after the port opens some answer late:
    // ask those once more with a longer wait.
    const again = ids.filter((_, k) => out[k] === null);
    if (again.length) {
      const late = await this.readEach(again, timeoutMs * 3);
      again.forEach((id, j) => { out[ids.indexOf(id)] = late[j]; });
    }
    return out;
  }

  /** @param {number[]} ids @param {number} timeoutMs @returns {Promise<(number | null)[]>} */
  async readEach(ids, timeoutMs) {
    const out = [];
    for (const id of ids) {
      this.rx = [];
      await this.write(drc.readServoPosition(id));
      const deadline = Date.now() + timeoutMs;
      let position = null;
      while (position === null && Date.now() < deadline) {
        await new Promise((r) => {
          this.wake = () => r(undefined);
          setTimeout(r, Math.max(1, deadline - Date.now()));
        });
        this.wake = null;
        position = drc.servoPositionFrom(Buffer.from(this.rx), id);
      }
      out.push(position);
    }
    this.rx = [];
    return out;
  }

  /**
   * Sends a packet and waits for that servo's (or the controller's) reply to `cmd`.
   * @param {Buffer} packet @param {number} id @param {number} cmd @param {number} [timeoutMs]
   * @returns {Promise<H.Packet | null>}
   */
  async request(packet, id, cmd, timeoutMs = 80) {
    for (const wait of [timeoutMs, timeoutMs * 3]) {
      this.rx = [];
      await this.write(packet);
      const deadline = Date.now() + wait;
      while (Date.now() < deadline) {
        await new Promise((r) => {
          this.wake = () => r(undefined);
          setTimeout(r, Math.max(1, deadline - Date.now()));
        });
        this.wake = null;
        const reply = H.parsePackets(Buffer.from(this.rx)).packets.find((p) => H.isReplyTo(p, id, cmd));
        if (reply) {
          this.rx = [];
          return reply;
        }
      }
      if (cmd !== H.CMD.RAM_READ && cmd !== H.CMD.EEP_READ) break; // only reads are safe to ask twice
    }
    this.rx = [];
    return null;
  }

  /**
   * Reboots the controller into its bootloader, the way DR-SIM does: reboot packet, reopen the
   * port, 'S' within the bootloader's short window. @returns {Promise<boot.Flash>}
   */
  async enterBootloader() {
    await this.write(drc.reboot());
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await this.closePort();
      await sleep(20);
      await this.open();
      this.rx = [];
      const flash = new boot.Flash(this);
      try {
        await flash.hello();
        return flash;
      } catch {
        await this.write(drc.reboot()).catch(() => undefined);
      }
    }
    throw Object.assign(new Error('the controller did not enter download mode'), { code: 'not_bootloader' });
  }

  /** @param {boot.Flash} flash */
  async quitBootloader(flash) {
    await flash.quit();
    await sleep(2000); // DR-SIM waits this long for the controller's program to start
    this.rx = [];
  }
}

/**
 * Stand-in when no robot is attached: same calls, simulated flash, nothing on a wire. Its DRS-0101
 * servos keep a physical (absolute) position and a calibration difference, like real ones:
 * calibrated position = absolute - CAL_SIGN x difference.
 */
class VirtualDrc extends EventEmitter {
  constructor() {
    super();
    this.fake = new boot.FakeDrc();
    this.path = 'virtual';
    this.sent = [];
    /** @type {Map<number, { abs: number, diff: number, eepDiff: number }>} */
    this.servos = new Map();
    this.CAL_SIGN = 1;
  }

  /** @param {number} id */
  servo(id) {
    let s = this.servos.get(id);
    if (!s) {
      s = { abs: 512, diff: 0, eepDiff: 0 };
      this.servos.set(id, s);
    }
    return s;
  }

  /** Calibrated position of a known servo. @param {number} id */
  calPosition(id) {
    const s = this.servos.get(id);
    return s ? Math.max(0, Math.min(1023, Math.round(s.abs - this.CAL_SIGN * s.diff))) : null;
  }

  /**
   * For calibration practice: servos never moved since connecting stand where a hand-posed robot
   * would, a few counts off as if a horn sat one tooth off.
   * @param {number[]} ids @param {number[]} targets
   */
  seat(ids, targets) {
    ids.forEach((id, k) => {
      if (this.servos.has(id)) return;
      const tooth = [0, 7, -9, 0, 12, -5, 0, 4, -14, 0, 8][id % 11];
      this.servos.set(id, { abs: targets[k] + tooth, diff: 0, eepDiff: 0 });
    });
  }

  /** @param {Buffer} bytes */
  servoPackets(bytes) {
    for (const p of H.parsePackets(bytes).packets) {
      if (p.id === drc.DRC_ID || p.data.length < 3) continue;
      const ids = p.id === H.BROADCAST_ID ? [...this.servos.keys()] : [p.id];
      for (const id of ids) {
        const s = this.servos.get(id); // a torque or calibration write alone does not make a servo appear
        if (!s) continue;
        const [addr, len] = p.data;
        const value = len === 1 ? (p.data[2] & 0x80 ? p.data[2] - 256 : p.data[2]) : H.toSigned16(p.data[2], p.data[3]);
        if (p.cmd === H.CMD.RAM_WRITE && addr === 47) s.diff = value;
        if (p.cmd === H.CMD.EEP_WRITE && addr === 53) s.eepDiff = value;
      }
    }
  }

  async open() {}

  async close() {}

  get isOpen() {
    return true;
  }

  /** @param {Buffer} bytes */
  async write(bytes) {
    if (this.fake.active) return this.fake.write(bytes);
    this.sent.push(bytes);
    for (const [id, p] of drc.jogTargets(bytes)) {
      const s = this.servo(id);
      s.abs = p + this.CAL_SIGN * s.diff;
    }
    this.servoPackets(bytes);
  }

  /** Servos never moved since connecting stay silent, like servos that are not there. @param {number[]} ids */
  async readPositions(ids) {
    return ids.map((id) => {
      const p = this.calPosition(id);
      return p === null ? null : drc.servoPositionFrom(drc.servoPositionReply(id, p), id);
    });
  }

  /** @param {Buffer} packet @param {number} id @param {number} cmd @returns {Promise<H.Packet | null>} */
  async request(packet, id, cmd) {
    await this.write(packet);
    const s = this.servos.get(id);
    const p = H.parsePackets(packet).packets[0];
    if (!s || !p || p.data.length < 2) return null;
    const [addr, len] = p.data;
    let values = null;
    if (cmd === H.CMD.RAM_READ && addr === H.RAM.CAL_POSITION) values = H.word(this.calPosition(id) ?? 0);
    else if (cmd === H.CMD.RAM_READ && addr === 47) values = [s.diff & 0xff];
    else if (cmd === H.CMD.EEP_READ && addr === H.EEP.MODEL) values = [1, 1];
    if (!values) return null;
    const reply = H.buildPacket(id, cmd | H.ACK_FLAG, [addr, len, ...values.slice(0, len), 0, 0]);
    return H.parsePackets(reply).packets[0];
  }

  /** @param {number} n */
  async read(n) {
    return this.fake.read(n);
  }

  async enterBootloader() {
    const flash = new boot.Flash(this.fake);
    await flash.hello();
    return flash;
  }

  /** @param {boot.Flash} flash */
  async quitBootloader(flash) {
    await flash.quit();
  }
}

module.exports = { DrcLink, VirtualDrc };
