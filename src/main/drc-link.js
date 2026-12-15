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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class DrcLink extends EventEmitter {
  /** @param {string} path @param {number} baudRate */
  constructor(path, baudRate) {
    super();
    this.path = path;
    this.baudRate = baudRate;
    /** @type {any} */
    this.port = null;
    /** @type {number[]} */
    this.rx = [];
    /** @type {(() => void) | null} */
    this.wake = null;
  }

  static async list() {
    const { SerialPort } = require('serialport');
    return (await SerialPort.list()).map((p) => ({ path: p.path, label: `${p.path}${p.manufacturer ? ` (${p.manufacturer})` : ''}` }));
  }

  async open() {
    const { SerialPort } = require('serialport');
    await new Promise((resolve, reject) => {
      this.port = new SerialPort({ path: this.path, baudRate: this.baudRate, autoOpen: false });
      this.port.open((err) => (err ? reject(err) : resolve(undefined)));
    });
    this.port.on('data', (/** @type {Buffer} */ d) => {
      this.rx.push(...d);
      this.wake?.();
    });
    this.port.on('close', () => this.emit('close'));
  }

  async close() {
    const port = this.port;
    this.port = null;
    if (port?.isOpen) await new Promise((r) => port.close(() => r(undefined)));
  }

  /** @param {Buffer} bytes */
  async write(bytes) {
    if (!this.port) throw Object.assign(new Error('not connected'), { code: 'not_connected' });
    await new Promise((resolve, reject) => {
      this.port.write(bytes, (err) => (err ? reject(err) : this.port.drain(() => resolve(undefined))));
    });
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
   * Reboots the controller into its bootloader, the way DR-SIM does: reboot packet, reopen the
   * port, 'S' within the bootloader's short window. @returns {Promise<boot.Flash>}
   */
  async enterBootloader() {
    await this.write(drc.reboot());
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await this.close();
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

/** Stand-in when no robot is attached: same calls, simulated flash, nothing on a wire. */
class VirtualDrc extends EventEmitter {
  constructor() {
    super();
    this.fake = new boot.FakeDrc();
    this.path = 'virtual';
    this.sent = [];
  }

  async open() {}

  async close() {}

  /** @param {Buffer} bytes */
  async write(bytes) {
    if (this.fake.active) await this.fake.write(bytes);
    else this.sent.push(bytes);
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
