// @ts-check
'use strict';
/**
 * Stands in for node-serialport's SerialPort on a phone: a USB-serial adapter on an OTG plug. Only what
 * serial-bus.js and drc-link.js use, with the same order of callbacks and events.
 */
const { EventEmitter } = require('node:events');

/** @param {any} bytes */
const toBase64 = (bytes) => Buffer.from(bytes).toString('base64');

/** @param {import('./native').NativeBridge} native */
function createSerialPort(native) {
  /** Android names adapters /dev/bus/usb/001/002, new each time they are plugged in; the user sees USB1, USB2. @type {Map<string, string>} */
  const names = new Map();

  /** @param {any[]} found */
  function giveNames(found) {
    for (const key of [...names.keys()]) if (!found.some((p) => p.key === key)) names.delete(key);
    for (const { key } of found) {
      if (names.has(key)) continue;
      const taken = new Set(names.values());
      let n = 1;
      while (taken.has(`USB${n}`)) n += 1;
      names.set(key, `USB${n}`);
    }
  }

  return class AndroidSerialPort extends EventEmitter {
    /** @returns {Promise<any[]>} as serialport gives it */
    static async list() {
      const found = await native.call('serialList');
      giveNames(found);
      return found.map((/** @type {any} */ p) => ({
        path: names.get(p.key), manufacturer: p.driver, vendorId: p.vendorId, productId: p.productId, serialNumber: '',
      }));
    }

    /** @param {{ path: string, baudRate: number }} options opening is always asked for: autoOpen is false everywhere */
    constructor({ path, baudRate }) {
      super();
      this.path = path;
      this.baudRate = baudRate;
      this.isOpen = false;
      /** @type {{ write: (b64: string) => Promise<void>, close: () => void } | null} */
      this.stream = null;
      /** @type {Promise<any>} writes that are under way */
      this.pending = Promise.resolve();
    }

    /** @param {(err: any) => void} done */
    open(done) {
      this.openStream().then(() => done(null), done);
    }

    async openStream() {
      let key = [...names].find(([, name]) => name === this.path)?.[0];
      if (!key) {
        await AndroidSerialPort.list(); // the page may remember a cable from last time
        key = [...names].find(([, name]) => name === this.path)?.[0];
      }
      if (!key) throw Object.assign(new Error(`File not found: ${this.path}`), { code: 'ENOENT' });
      this.stream = await native.open('serialOpen', { key, baud: this.baudRate }, {
        onData: (b64) => this.emit('data', Buffer.from(b64, 'base64')),
        onClose: () => {
          this.stream = null;
          this.isOpen = false;
          this.emit('close');
        },
      });
      this.isOpen = true;
    }

    /** @param {Uint8Array} bytes @param {(err: any) => void} [done] */
    write(bytes, done) {
      const out = this.stream ? this.stream.write(toBase64(bytes)) : Promise.reject(new Error('Port is not open'));
      this.pending = out.catch(() => undefined);
      out.then(() => done?.(null), (err) => done?.(err));
    }

    /** The phone answers a write when the bytes have left, so nothing is left to wait for after it. @param {(err: any) => void} [done] */
    drain(done) {
      this.pending.then(() => done?.(null));
    }

    /** @param {(err: any) => void} [done] */
    close(done) {
      const stream = this.stream;
      this.stream = null;
      this.isOpen = false;
      stream?.close();
      Promise.resolve().then(() => {
        done?.(null);
        this.emit('close');
      });
    }
  };
}

module.exports = { createSerialPort };
