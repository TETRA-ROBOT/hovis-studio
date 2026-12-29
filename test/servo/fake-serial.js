// @ts-check
'use strict';
/**
 * A pretend `serialport` for tests: no test ever opens a real port. It copies what the real one does in
 * the awkward moments: a port opens only once, write() and drain() on a closed port never call back,
 * pulling the cable emits 'close', and a broken write emits 'error' too.
 */
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const H = require('../../src/core/herkulex');
const drc = require('../../src/core/drc');
const boot = require('../../src/core/bootloader');
const { SimBus } = require('../../src/core/servo/sim-bus');

/** @typedef {{ baud: number, answer: (bytes: Buffer) => Buffer[], openError?: string, writeError?: string }} Device */

/** Three virtual servos on the wire. @param {Partial<Device>} [extra] @returns {Device} */
function servos(extra = {}) {
  const sim = new SimBus();
  return { baud: 115200, answer: (bytes) => sim.deliver(bytes).map((p) => H.buildPacket(p.id, p.cmd, p.data)), ...extra };
}

/** A DRC-005T that answers its STAT question. @param {Partial<Device>} [extra] @returns {Device} */
function controller(extra = {}) {
  const answer = (/** @type {Buffer} */ bytes) => (H.parsePackets(bytes).packets.some((p) => p.id === drc.DRC_ID && p.cmd === drc.CMD.STAT)
    ? [H.buildPacket(drc.DRC_ID, drc.CMD.STAT | H.ACK_FLAG, [0, 0])] : []);
  return { baud: 115200, answer, ...extra };
}

/** The same with its memory: rebooted it waits for a download, and `mode` says so until it is told to quit. */
function controllerWithMemory() {
  const fake = new boot.FakeDrc();
  const normal = controller();
  const reboot = drc.reboot();
  const device = {
    ...normal, fake, mode: 'normal',
    answer(/** @type {Buffer} */ bytes) {
      if (device.mode === 'normal') {
        if (!bytes.equals(reboot)) return normal.answer(bytes);
        device.mode = 'download';
        return [];
      }
      for (const b of bytes) fake.feed(b);
      if (bytes.length === 1 && bytes[0] === 0x51 && !fake.active) device.mode = 'normal'; // 'Q'
      const reply = Buffer.from(fake.out.splice(0));
      return reply.length ? [reply] : [];
    },
  };
  return device;
}

/** Something on a cable that never says a word. @param {Partial<Device>} [extra] @returns {Device} */
const silent = (extra = {}) => ({ baud: 115200, answer: () => [], ...extra });

const real = (/** @type {string} */ path) => {
  try {
    return fs.realpathSync(path);
  } catch {
    return path;
  }
};

/** @param {Record<string, Device>} plugged path → what hangs on it */
function serialWorld(plugged) {
  const devices = new Map(Object.entries(plugged).map(([path, device]) => [real(path), device]));
  /** @type {Map<string, any>} key → the open port */
  const open = new Map();
  /** @type {string[]} every successful opening, as "path@baud" */
  const history = [];

  class FakeSerialPort extends EventEmitter {
    static async list() {
      return [...devices.keys()].map((path) => ({ path, manufacturer: 'FTDI', vendorId: '0403', serialNumber: 'A1' }));
    }

    /** @param {{ path: string, baudRate: number }} options */
    constructor({ path, baudRate }) {
      super();
      if (!path) throw new TypeError('"path" is not defined');
      if (typeof baudRate !== 'number' || Number.isNaN(baudRate)) throw new TypeError('"baudRate" must be a number');
      this.path = path;
      this.baudRate = baudRate;
      this.key = real(path);
      this.isOpen = false;
    }

    /** @param {(err: Error | null) => void} callback */
    open(callback) {
      setImmediate(() => {
        const device = devices.get(this.key);
        if (!device) return callback(new Error(`Error: No such file or directory, cannot open ${this.path}`));
        if (device.openError) return callback(new Error(device.openError));
        if (open.has(this.key)) return callback(new Error('Error Resource temporarily unavailable Cannot lock port'));
        open.set(this.key, this);
        history.push(`${this.path}@${this.baudRate}`);
        this.isOpen = true;
        callback(null);
      });
    }

    /** @param {Buffer} bytes @param {(err?: Error) => void} callback */
    write(bytes, callback) {
      if (!this.isOpen) return; // the real one keeps it for the next open() and says nothing
      const device = /** @type {Device} */ (devices.get(this.key));
      if (device.writeError) {
        const err = new Error(device.writeError);
        callback(err);
        this.emit('error', err);
        this.gone(err);
        return;
      }
      setImmediate(() => {
        if (!this.isOpen) return;
        callback();
        if (this.baudRate !== device.baud) return;
        for (const reply of device.answer(Buffer.from(bytes))) this.emit('data', reply);
      });
    }

    /** @param {() => void} callback */
    drain(callback) {
      setImmediate(() => { if (this.isOpen) callback(); });
    }

    /** @param {(err?: Error) => void} callback */
    close(callback) {
      setImmediate(() => {
        if (!this.isOpen) return callback(new Error('Port is not open'));
        this.gone(null);
        callback();
      });
    }

    /** @param {Error | null} err */
    gone(err) {
      if (!this.isOpen) return;
      this.isOpen = false;
      open.delete(this.key);
      this.emit('close', err);
    }
  }

  return {
    SerialPort: FakeSerialPort,
    history,
    /** @returns {string[]} */
    openPorts: () => [...open.keys()],
    /** @param {string} path @param {Device} device */
    plug: (path, device) => { devices.set(real(path), device); },
    /** Pulls the cable out. @param {string} path */
    unplug(path) {
      devices.delete(real(path));
      open.get(real(path))?.gone(new Error('disconnected'));
    },
  };
}

module.exports = { serialWorld, servos, controller, controllerWithMemory, silent };
