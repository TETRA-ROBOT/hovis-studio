// @ts-check
'use strict';
/**
 * Real hardware bus over a USB serial adapter (node-serialport: Linux /dev/ttyUSB*, Windows COM*).
 * Every send/request goes through one promise queue so status polling and user commands never
 * interleave on the wire. Emits 'packet' ({ dir: 'tx' | 'rx', bytes }) for the packet console.
 */
const { EventEmitter } = require('node:events');
const P = require('../herkulex');

class BusError extends Error {
  /** @param {string} code permission | not_found | busy | unknown @param {string} detail */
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

class SerialBus extends EventEmitter {
  static async list() {
    const { SerialPort } = require('serialport');
    const ports = await SerialPort.list();
    return ports.map(describePort).sort((a, b) => Number(b.isUsb) - Number(a.isUsb) || a.path.localeCompare(b.path));
  }

  /** @param {string} path @param {number} baudRate */
  constructor(path, baudRate = 115200) {
    super();
    this.kind = 'serial';
    this.label = path;
    this.path = path;
    this.baudRate = baudRate;
    this.buffer = Buffer.alloc(0);
    /** @type {Promise<unknown>} */
    this.queue = Promise.resolve();
    /** @type {{ id: number, cmd: number, resolve: (p: any) => void } | null} */
    this.waiting = null;
    /** @type {any} */
    this.port = null;
    /** @type {Buffer[] | null} replies collected by raw() */
    this.collecting = null;
  }

  async open() {
    const { SerialPort } = require('serialport');
    this.port = new SerialPort({ path: this.path, baudRate: this.baudRate, autoOpen: false });
    await new Promise((resolve, reject) => {
      this.port.open((/** @type {any} */ err) => (err ? reject(classifyOpenError(err)) : resolve(undefined)));
    });
    this.port.on('data', (/** @type {Buffer} */ chunk) => this.onData(chunk));
    this.port.on('close', () => this.emit('closed'));
    this.port.on('error', (/** @type {Error} */ err) => this.emit('error', err));
  }

  async close() {
    if (!this.port?.isOpen) return;
    await new Promise((resolve) => this.port.close(() => resolve(undefined)));
  }

  onData(chunk) {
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

  /** Runs `job` after every earlier job finished, even if one of them failed. */
  exclusive(job) {
    const run = this.queue.then(job, job);
    this.queue = run.catch(() => undefined);
    return run;
  }

  write(packet) {
    this.emit('packet', { dir: 'tx', bytes: Buffer.from(packet) });
    return new Promise((resolve, reject) => {
      this.port.write(packet, (/** @type {any} */ err) => {
        if (err) reject(err);
        else this.port.drain(() => resolve(undefined));
      });
    });
  }

  send(packet) {
    return this.exclusive(() => this.write(packet));
  }

  /** @returns {Promise<import('./protocol').Packet | null>} null on timeout */
  request(packet, id, cmd, timeoutMs = 40) {
    return this.exclusive(() => new Promise((resolve, reject) => {
      this.buffer = Buffer.alloc(0);
      const timer = setTimeout(() => { this.waiting = null; resolve(null); }, timeoutMs);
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

module.exports = { SerialBus, BusError, classifyOpenError, describePort };
