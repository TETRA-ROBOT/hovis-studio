// @ts-check
'use strict';
/**
 * Real hardware bus over a USB serial adapter (node-serialport: Linux /dev/ttyUSB*, Windows COM*).
 * Every send/request goes through one promise queue so status polling and user commands never
 * interleave on the wire. Emits 'packet' ({ dir: 'tx' | 'rx', bytes }) for the packet console, and
 * 'lost' ('unplugged' | 'io_error') once when the port goes away without close().
 */
const { EventEmitter } = require('node:events');
const P = require('../herkulex');

class BusError extends Error {
  /** @param {string} code permission | not_found | busy | unplugged | not_connected | unknown... @param {string} detail */
  constructor(code, detail) {
    super(detail);
    this.code = code;
  }
}

function classifyOpenError(/** @type {any} */ err) {
  const text = String(err?.message ?? err);
  if (/EACCES|Permission denied|Access denied/i.test(text)) return new BusError('permission', text);
  if (/ENOENT|No such file|cannot find|File not found/i.test(text)) return new BusError('not_found', text);
  if (/EBUSY|busy|Resource temporarily|lock/i.test(text)) return new BusError('busy', text);
  return new BusError('unknown', text);
}

/** Friendly label for a port list entry, e.g. "FTDI USB serial (COM3)". */
function describePort(info) {
  const maker = info.manufacturer || '';
  const chip = /FTDI/i.test(maker + info.vendorId) ? 'FTDI'
    : /Silicon Labs|10c4/i.test(maker + info.vendorId) ? 'CP210x'
      : /wch|1a86/i.test(maker + info.vendorId) ? 'CH340'
        : /Prolific|067b/i.test(maker + info.vendorId) ? 'Prolific' : maker;
  return { path: info.path, chip, serialNumber: info.serialNumber || '', isUsb: Boolean(info.vendorId) };
}

/**
 * Writes and waits until the bytes are on the wire. serialport keeps what is written to a closed port
 * for its next open() and never calls back, so a cable pulled out halfway would leave the caller (and
 * whoever waits for the port) hanging for ever: here a port that closes is a failed write.
 * @param {any} port @param {Buffer} bytes @returns {Promise<void>}
 */
function writeToPort(port, bytes) {
  return new Promise((resolve, reject) => {
    const closed = () => reject(new BusError('not_connected', 'the port is closed'));
    if (!port?.isOpen) {
      closed();
      return;
    }
    port.once('close', closed);
    const finish = (/** @type {any} */ err) => {
      port.off('close', closed);
      if (err) reject(err);
      else resolve();
    };
    port.write(bytes, (/** @type {any} */ err) => (err ? finish(err) : port.drain(() => finish(null))));
  });
}

class SerialBus extends EventEmitter {
  /** @param {any} [SerialPort] serialport's class, or a pretend one in tests */
  static async list(SerialPort = require('serialport').SerialPort) {
    const ports = await SerialPort.list();
    return ports.map(describePort).sort((a, b) => Number(b.isUsb) - Number(a.isUsb) || a.path.localeCompare(b.path));
  }

  /** @param {string} path @param {number} baudRate @param {any} [SerialPort] serialport's class, or a pretend one in tests */
  constructor(path, baudRate = 115200, SerialPort = undefined) {
    super();
    this.kind = 'serial';
    this.label = path;
    this.path = path;
    this.baudRate = baudRate;
    this.SerialPort = SerialPort;
    /** @type {'unplugged' | 'io_error' | null} why the port went away, when nobody closed it */
    this.lost = null;
    this.closing = false;
    this.buffer = Buffer.alloc(0);
    /** @type {Promise<unknown>} */
    this.queue = Promise.resolve();
    /** @type {{ id: number, cmd: number, resolve: (p: any) => void } | null} */
    this.waiting = null;
    /** @type {any} */
    this.port = null;
    /** @type {Buffer[] | null} replies collected by raw() */
    this.collecting = null;
    /** Bytes heard since the last request() was sent. */
    this.heard = 0;
    /** The last request() got bytes, but no answer that makes sense (e.g. two servos talking at once). */
    this.garbled = false;
  }

  async open() {
    const SerialPort = this.SerialPort ?? require('serialport').SerialPort;
    this.port = new SerialPort({ path: this.path, baudRate: this.baudRate, autoOpen: false });
    await new Promise((resolve, reject) => {
      this.port.open((/** @type {any} */ err) => (err ? reject(classifyOpenError(err)) : resolve(undefined)));
    });
    this.port.on('data', (/** @type {Buffer} */ chunk) => this.onData(chunk));
    this.port.on('close', () => this.onLost('unplugged'));
    this.port.on('error', () => this.onLost('io_error'));
  }

  /** @param {'unplugged' | 'io_error'} reason */
  onLost(reason) {
    if (this.closing || this.lost) return;
    this.lost = reason;
    this.emit('lost', reason);
  }

  async close() {
    this.closing = true;
    if (!this.port?.isOpen) return;
    await new Promise((resolve) => this.port.close(() => resolve(undefined)));
  }

  onData(chunk) {
    this.heard += chunk.length;
    const { packets, rest } = P.parsePackets(Buffer.concat([this.buffer, chunk]));
    this.buffer = Buffer.from(rest);
    for (const p of packets) {
      const bytes = P.buildPacket(p.id, p.cmd, p.data);
      this.emit('packet', { dir: 'rx', bytes });
      this.collecting?.push(bytes);
    }
    const waiting = this.waiting;
    const reply = waiting && packets.find((p) => P.isReplyTo(p, waiting.id, waiting.cmd));
    if (waiting && reply) {
      this.waiting = null;
      waiting.resolve(reply);
    }
  }

  /**
   * Runs `job` after every earlier job finished, even if one of them failed.
   * @template T @param {() => Promise<T>} job @returns {Promise<T>}
   */
  exclusive(job) {
    const run = this.queue.then(job, job);
    this.queue = run.catch(() => undefined);
    return run;
  }

  async write(packet) {
    this.emit('packet', { dir: 'tx', bytes: Buffer.from(packet) });
    try {
      await writeToPort(this.port, packet);
    } catch (/** @type {any} */ err) {
      throw new BusError(this.lost ?? (err instanceof BusError ? err.code : 'io_error'), String(err?.message ?? err));
    }
  }

  send(packet) {
    return this.exclusive(() => this.write(packet));
  }

  /** @returns {Promise<import('../herkulex').Packet | null>} null on timeout */
  request(packet, id, cmd, timeoutMs = 40) {
    return this.exclusive(() => new Promise((resolve, reject) => {
      this.buffer = Buffer.alloc(0);
      this.heard = 0;
      this.garbled = false;
      const timer = setTimeout(() => { this.waiting = null; this.garbled = this.heard > 0; resolve(null); }, timeoutMs);
      this.waiting = { id, cmd, resolve: (p) => { clearTimeout(timer); resolve(p); } };
      this.write(packet).catch((err) => { clearTimeout(timer); this.waiting = null; reject(err); });
    }));
  }

  /**
   * Sends any bytes (even a broken packet) and returns every packet heard for `listenMs`.
   * @param {Buffer} bytes @returns {Promise<Buffer[]>}
   */
  raw(bytes, listenMs = 60) {
    return this.exclusive(async () => {
      this.buffer = Buffer.alloc(0);
      this.collecting = [];
      try {
        await this.write(bytes);
        await new Promise((r) => setTimeout(r, listenMs));
        return this.collecting;
      } finally {
        this.collecting = null;
      }
    });
  }
}

module.exports = { SerialBus, BusError, classifyOpenError, describePort, writeToPort };
