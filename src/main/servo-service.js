// @ts-check
'use strict';
/**
 * Owns the bus, the ServoClient, status polling and motion playback for the window.
 * The renderer reaches it only through the whitelisted method names in METHODS.
 * Real ports are shared with the Studio: each one is claimed at the port owner before it is opened.
 */
const { SerialBus, BusError } = require('../core/servo/serial-bus');
const { SimBus } = require('../core/servo/sim-bus');
const { ServoClient, sleep } = require('../core/servo/servo-client');
const { MotionPlayer, builtinMotion, validateMotion, BUILTIN_EMOJI } = require('../core/servo/motion');
const { AgingTest } = require('../core/servo/aging');
const { MODELS, SAFE_ANGLE, getSpec } = require('../core/servo/models');
const P = require('../core/herkulex');
const { BAUD_CODES, MAX_ID } = P;
const R = require('../core/servo/registers');
const S = require('../core/servo/status');
const L = require('../core/servo/lessons');
const { takeTurns } = require('./port-owner');

/** This part's name at the port owner. */
const OWNER = 'playground';

const POLL_INTERVAL_MS = 100;
const QUICK_IDS = [...Array.from({ length: 21 }, (_, i) => i), 219, 253];
/** The status poll's block read; the packet console can hide it like HerkuleX Manager does. */
const isPollPacket = (bytes) => (bytes[4] & ~P.ACK_FLAG) === P.CMD.RAM_READ && bytes[7] === P.BLOCK.START && bytes[8] === P.BLOCK.LENGTH;

const METHODS = [
  'info', 'listPorts', 'connect', 'disconnect', 'scan', 'scanClashes', 'stopScan', 'addServo',
  'move', 'moveMany', 'spin', 'stop', 'center', 'color', 'torque', 'fix', 'easeVoltage', 'handTurn',
  'reboot', 'changeId', 'factoryReset', 'setBaud', 'readGains', 'writeGains',
  'readRegisters', 'writeRegisters', 'capturePose', 'builtinMotion', 'playMotion', 'stopMotion',
  // expert lab (modelled on HerkuleX Manager)
  'registerMaps', 'readMemory', 'writeRegister', 'ramToEep', 'clearStatus', 'statusFlags',
  'startTrace', 'stopTrace', 'jogRaw', 'startAging', 'stopAging', 'agingCsv',
  'setPacketLog', 'sendRaw', 'sendCommand', 'scanBauds', 'matchBaud',
  // 📚 learn tab (pure, works without a connection)
  'learnFacts', 'learnPower', 'learnPacket',
];

class ServoService {
  /** @param {(event: string, payload: unknown) => void} emit @param {{ ports: import('./port-owner').PortOwner }} parts */
  constructor(emit, { ports }) {
    this.emit = emit;
    this.ports = ports;
    this.inTurn = takeTurns();
    ports.register(OWNER, () => this.giveUpPort());
    /** @type {any} */
    this.bus = null;
    /** @type {ServoClient | null} */
    this.client = null;
    this.pollPaused = 0;
    this.scanStop = false;
    this.player = new MotionPlayer();
    this.player.on('frame', (index) => this.emit('motion-frame', index));
    this.player.on('done', () => this.emit('motion-end', 'done'));
    this.player.on('stopped', () => this.emit('motion-end', 'stopped'));
    this.trace = null;
    /** @type {AgingTest | null} */
    this.aging = null;
    this.packetLog = false;
    /** @type {any[]} */
    this.packetQueue = [];
    this.packetTimer = null;
    this.onPacket = ({ dir, bytes }) => {
      if (!this.packetLog) return;
      const info = P.describePacket(bytes);
      this.packetQueue.push({ t: Date.now(), dir, poll: isPollPacket(bytes), ...info });
      if (this.packetQueue.length > 2000) this.packetQueue.splice(0, 1000);
      if (!this.packetTimer) {
        this.packetTimer = setTimeout(() => {
          this.packetTimer = null;
          const batch = this.packetQueue;
          this.packetQueue = [];
          this.emit('packets', batch);
        }, 100);
      }
    };
  }

  requireClient() {
    if (!this.client) throw new BusError('not_connected', 'not connected');
    return this.client;
  }

  /** Pauses status polling while `job` runs (scan, ID change...) so it gets the wire to itself. */
  async exclusive(job) {
    this.pollPaused += 1;
    try { return await job(); } finally { this.pollPaused -= 1; }
  }

  info() {
    return {
      models: Object.keys(MODELS), bauds: Object.keys(BAUD_CODES).map(Number), safeAngle: SAFE_ANGLE,
      maxId: MAX_ID, builtins: BUILTIN_EMOJI, platform: process.platform,
      connected: Boolean(this.client), kind: this.bus?.kind ?? null, label: this.bus?.label ?? null,
      ids: this.client?.ids() ?? [],
    };
  }

  /** owner: 'playground' | 'studio' | null */
  async listPorts() {
    if (this.ports.virtualOnly) return [];
    const list = await SerialBus.list(this.ports.SerialPort);
    return list.map((p) => ({ ...p, owner: this.ports.ownerOf(p.path) }));
  }

  learnFacts() { return L.facts(); }
  learnPower(input) { return L.powerBudget(input ?? {}); }
  learnPacket(kind, options) { return L.lessonPacket(kind, options ?? {}); }

  /** @param {{ kind: 'sim' | 'serial', path?: string, baud?: number }} options */
  connect({ kind, path, baud = 115200 }) {
    return this.inTurn(async () => {
      await this.closeBus();
      const bus = kind === 'sim' ? new SimBus() : await this.openPort(String(path), Number(baud));
      if (bus instanceof SimBus) await bus.open();
      else bus.on('lost', (reason) => this.handleLost(bus, reason));
      bus.on('packet', this.onPacket);
      this.bus = bus;
      this.client = new ServoClient(bus);
      this.pollLoop(bus);
      return this.info();
    });
  }

  /** The cable was pulled out, or the port broke. @param {SerialBus} bus @param {string} reason */
  handleLost(bus, reason) {
    return this.inTurn(async () => {
      if (this.bus !== bus) return; // closed or replaced meanwhile
      await this.closeBus();
      this.emit('disconnected', reason);
    });
  }

  disconnect() {
    this.scanStop = true;
    return this.inTurn(() => this.closeBus());
  }

  /** For closing the app. */
  async close() {
    await this.disconnect();
    clearTimeout(this.packetTimer ?? undefined);
    this.packetTimer = null;
  }

  /** The Studio wants the port. The page only has to hear about it when it was connected. */
  giveUpPort() {
    this.scanStop = true;
    return this.inTurn(async () => {
      if (!this.bus) return;
      await this.closeBus();
      this.emit('disconnected', 'port_taken');
    });
  }

  async closeBus() {
    this.player.stop();
    this.stopTrace();
    this.stopAging();
    const bus = this.bus;
    this.bus = null;
    this.client = null;
    if (bus instanceof SerialBus) await this.closePort(bus);
    else await bus?.close();
  }

  /** Claims a real port, then opens it. A port that does not open is given back. @param {string} path @param {number} baud */
  async openPort(path, baud) {
    this.ports.claim(path, OWNER);
    try {
      const bus = new SerialBus(path, baud, this.ports.SerialPort);
      await bus.open();
      return bus;
    } catch (err) {
      this.ports.release(path, OWNER);
      throw err;
    }
  }

  /** @param {SerialBus} bus */
  async closePort(bus) {
    await bus.close().catch(() => undefined);
    this.ports.release(bus.path, OWNER);
  }

  /**
   * Opens the port at one speed for a job of its own, without a connection the page knows of.
   * @template T @param {string} path @param {number} baud @param {(client: ServoClient) => Promise<T>} job @returns {Promise<T>}
   */
  async atBaud(path, baud, job) {
    const bus = await this.openPort(path, baud);
    try {
      return await job(new ServoClient(bus));
    } finally {
      await this.closePort(bus);
    }
  }

  async pollLoop(bus) {
    while (this.bus === bus) {
      const client = this.client;
      if (client && !this.pollPaused && client.ids().length) {
        try {
          const states = [];
          for (const id of client.ids()) states.push(await client.readState(id));
          if (this.bus === bus) this.emit('states', states);
        } catch { /* a failed read shows up as offline in the next round */ }
      }
      await sleep(POLL_INTERVAL_MS);
    }
  }

  /** @param {{ quick?: boolean, ids?: number[] }} [options] quick = the IDs servos usually have */
  scan({ quick = false, ids: only } = {}) {
    const client = this.requireClient();
    this.scanStop = false;
    const ids = only?.length ? only.map(Number) : quick ? QUICK_IDS : undefined;
    return this.exclusive(() => client.scan({
      ids, first: 0, last: MAX_ID,
      shouldStop: () => this.scanStop || this.client !== client,
      onProgress: (id, found, done, total) => this.emit('scan-progress', { id, done, total, found: [...found] }),
    }));
  }

  /** IDs that several servos share, from the last scan. */
  scanClashes() { return [...(this.client?.clashes ?? [])]; }

  stopScan() { this.scanStop = true; }

  async addServo(id, model) {
    const client = this.requireClient();
    return this.exclusive(async () => {
      if (!(await client.ping(id, 60))) {
        if (await client.isClash(id)) throw new BusError('id_clash', `several servos have ID ${id}`);
        throw new BusError('no_answer', `servo ${id} did not answer`);
      }
      return client.add(id, model || null);
    });
  }

  // ─── play ────────────────────────────────────────────────────
  move(id, angle, ms) { return this.requireClient().move(id, angle, ms); }
  moveMany(targets, ms) { return this.requireClient().moveMany(targets, ms); }
  spin(id, speed) { return this.requireClient().spin(id, speed); }
  color(id, name) { return this.requireClient().color(id, name); }
  torque(id, strong) { return this.requireClient().torque(id, strong); }
  fix(id) { return this.requireClient().fix(id); }
  easeVoltage(id) { return this.exclusive(() => this.requireClient().easeVoltage(id)); }
  center(ms) { this.player.stop(); return this.requireClient().center(ms); }
  stop() { this.player.stop(); return this.requireClient().stop(null); }

  handTurn(id, angle) {
    const client = this.requireClient();
    if (!(this.bus instanceof SimBus)) return;
    const spec = getSpec(client.modelOf(id));
    this.bus.handTurn(id, Math.round(angle / spec.degPerCount) + spec.center);
  }

  async capturePose() {
    const client = this.requireClient();
    /** @type {Record<string, number>} */
    const angles = {};
    for (const id of client.ids()) {
      const angle = await client.readAngle(id);
      if (angle !== null) angles[String(id)] = angle;
    }
    return angles;
  }

  // ─── care & setup ────────────────────────────────────────────
  reboot(id) { return this.exclusive(() => this.requireClient().reboot(id)); }
  changeId(oldId, newId) { return this.exclusive(() => this.requireClient().changeId(oldId, newId)); }
  factoryReset(id, keepId = true, keepBaud = true) {
    return this.exclusive(() => this.requireClient().factoryReset(id, keepId !== false, keepBaud !== false));
  }
  readGains(id, memory) { return this.exclusive(() => this.requireClient().readGains(id, memory)); }
  writeGains(id, memory, gains) { return this.exclusive(() => this.requireClient().writeGains(id, memory, gains)); }
  readRegisters(memory, id, addr, len) { return this.exclusive(() => this.requireClient().readRegisters(memory, id, addr, len)); }
  writeRegisters(memory, id, addr, values) { return this.exclusive(() => this.requireClient().writeRegisters(memory, id, addr, values)); }

  async setBaud(id, baud) {
    await this.exclusive(() => this.requireClient().setBaud(id, Number(baud)));
    this.requireClient().forget(id);
  }

  // ─── motions ─────────────────────────────────────────────────
  builtinMotion(name) { return builtinMotion(name, this.requireClient().ids()); }

  playMotion(motion, options = {}) {
    const client = this.requireClient();
    const safe = validateMotion(motion);
    this.player.play(client, safe, options).catch(() => this.emit('motion-end', 'error'));
    return safe.frames.length;
  }

  stopMotion() { this.player.stop(); }

  // ─── expert lab ──────────────────────────────────────────────
  registerMaps(id) {
    const model = this.requireClient().modelOf(id);
    return { model, eep: R.eepMap(model), ram: R.ramMap(model) };
  }

  readMemory(id, memory) { return this.exclusive(() => this.requireClient().readMemory(id, memory)); }
  writeRegister(id, memory, key, value) { return this.exclusive(() => this.requireClient().writeRegister(id, memory, key, value)); }
  ramToEep(id) { return this.exclusive(() => this.requireClient().ramToEep(id)); }
  clearStatus(id) { return this.requireClient().clearStatus(id); }
  statusFlags() { return { error: S.ERROR_FLAGS, detail: S.DETAIL_FLAGS }; }
  jogRaw(targets, mode) { return this.requireClient().jogRaw(targets, mode); }

  /** Samples one servo every `periodMs` for the live graph. Status polling pauses meanwhile. */
  startTrace(id, periodMs = 30) {
    const client = this.requireClient();
    this.stopTrace();
    const trace = { id: Number(id), running: true, t0: Date.now() };
    this.trace = trace;
    this.pollPaused += 1;
    (async () => {
      try {
        while (trace.running && this.client === client) {
          const started = Date.now();
          const sample = await client.readTrace(trace.id).catch(() => null);
          if (!trace.running) break;
          this.emit('trace', sample ? { t: started - trace.t0, id: trace.id, ...sample } : { t: started - trace.t0, id: trace.id, lost: true });
          await sleep(Math.max(5, Number(periodMs) - (Date.now() - started)));
        }
      } finally {
        this.pollPaused -= 1;
      }
    })();
    return true;
  }

  stopTrace() {
    if (this.trace) this.trace.running = false;
    this.trace = null;
  }

  startAging(config) {
    const client = this.requireClient();
    this.stopAging();
    const test = new AgingTest(client, config);
    this.aging = test;
    this.player.stop();
    test.on('progress', (stats) => this.emit('aging', stats));
    test.run().catch((err) => this.emit('aging', { ...test.snapshot(), running: false, error: err?.message ?? String(err) }));
    return test.config;
  }

  stopAging() { this.aging?.stop(); }
  agingCsv() { return this.aging ? this.aging.csv() : ''; }

  setPacketLog(on) {
    this.packetLog = Boolean(on);
    return this.packetLog;
  }

  /** @returns {Promise<any[]>} described replies */
  async sendRaw(hexText, listenMs = 60) {
    this.requireClient();
    const replies = await this.bus.raw(P.parseHex(hexText), Number(listenMs));
    return replies.map((r) => P.describePacket(r));
  }

  sendCommand(id, cmd, dataHex = '', listenMs = 60) {
    const data = String(dataHex).trim() ? [...P.parseHex(dataHex)] : [];
    return this.sendRaw(P.hex(P.buildPacket(Number(id) & 0xff, Number(cmd) & 0xff, data)), listenMs);
  }

  /**
   * Looks for servos at every baud rate on one port, like trying each speed by hand.
   * Servos on one chain must share a speed, so this is how a mismatched servo is found.
   * @param {{ path: string, quick?: boolean, bauds?: number[] }} options
   */
  scanBauds({ path, quick = true, bauds }) {
    this.ports.requireReal(path);
    this.scanStop = false;
    const list = (bauds?.length ? bauds.map(Number) : Object.keys(BAUD_CODES).map(Number));
    const ids = quick ? QUICK_IDS : Array.from({ length: MAX_ID + 1 }, (_, i) => i);
    const total = list.length * ids.length;
    return this.inTurn(async (superseded) => {
      const stop = () => this.scanStop || superseded(); // somebody else wants the port, or a connection
      await this.closeBus();
      /** @type {{ baud: number, found: { id: number, model: string }[], clashes: number[] }[]} */
      const results = [];
      for (let b = 0; b < list.length && !stop(); b += 1) {
        const { found, clashes } = await this.atBaud(String(path), list[b], async (client) => ({ found: await client.scan({
          ids, shouldStop: stop,
          onProgress: (id, hits, done) => this.emit('scan-progress', {
            id, baud: list[b], done: b * ids.length + done, total, found: [...hits],
          }),
        }), clashes: client.clashes }));
        if (found.length || clashes.length) results.push({ baud: list[b], found, clashes });
      }
      return results;
    });
  }

  /** Moves one servo from `fromBaud` to `toBaud` (EEP write + reboot), then checks it answers. */
  matchBaud({ path, id, fromBaud, toBaud }) {
    this.ports.requireReal(path);
    return this.inTurn(async () => {
      await this.closeBus();
      if (BAUD_CODES[Number(toBaud)] === undefined) throw new BusError('baud_unsupported', String(toBaud));
      await this.atBaud(String(path), Number(fromBaud), async (client) => {
        if (!(await client.ping(Number(id), 60))) throw new BusError('no_answer', `servo ${id} did not answer`);
        await client.setBaud(Number(id), Number(toBaud));
      });
      await sleep(400);
      await this.atBaud(String(path), Number(toBaud), async (client) => {
        if (!(await client.ping(Number(id), 100))) throw new BusError('no_answer', `servo ${id} did not answer at ${toBaud}`);
      });
      return true;
    });
  }
}

module.exports = { ServoService, METHODS };
