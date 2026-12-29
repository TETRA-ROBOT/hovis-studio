// @ts-check
'use strict';
/**
 * Servo check-up by repetition ("Aging"), modelled on HerkuleX Manager's 서보모터점검:
 * the servos go A → B → C → B → A ... and after every move each servo's position is compared with
 * the goal. Counts sent / received packets and achieved / missed motions, and keeps a CSV log.
 */
const { EventEmitter } = require('node:events');
const M = require('./models');
const { sleep } = require('./servo-client');

const SEQUENCE = [0, 1, 2, 1];
const MAX_LOG_ROWS = 100000;

/**
 * @typedef {{ ids: number[], angles: number[], playMs: number[], leds: (number | 'random')[],
 *   toleranceDeg: number, dwellMs: number, cycles: number, mode: 'S_JOG' | 'I_JOG', motionOnly: boolean }} AgingConfig
 *   cycles = number of A→B→C→B rounds, 0 = until stopped
 */

/** @param {Partial<AgingConfig>} config @returns {AgingConfig} */
function normalizeConfig(config) {
  const num = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : d);
  const three = (list, d) => [0, 1, 2].map((i) => (Array.isArray(list) ? list[i] : undefined) ?? d[i]);
  return {
    ids: (config.ids ?? []).map(Number).filter((id) => Number.isInteger(id)),
    angles: three(config.angles, [-60, 0, 60]).map((a) => num(a, -M.SAFE_ANGLE, M.SAFE_ANGLE, 0)),
    playMs: three(config.playMs, [800, 800, 800]).map((ms) => num(ms, 0, 2856, 800)),
    leds: three(config.leds, [4, 1, 2]).map((l) => (l === 'random' ? 'random' : num(l, 0, 7, 0))),
    toleranceDeg: num(config.toleranceDeg, 0, 90, 3),
    dwellMs: num(config.dwellMs, 0, 10000, 200),
    cycles: Math.trunc(num(config.cycles, 0, 1e6, 0)),
    mode: config.mode === 'I_JOG' ? 'I_JOG' : 'S_JOG',
    motionOnly: Boolean(config.motionOnly),
  };
}

class AgingTest extends EventEmitter {
  /** @param {import('./servo-client').ServoClient} client @param {Partial<AgingConfig>} config */
  constructor(client, config) {
    super();
    this.client = client;
    this.config = normalizeConfig(config);
    this.running = false;
    /** @type {string[]} */
    this.log = [];
    this.stats = {
      startedAt: 0, elapsedSec: 0, sent: 0, received: 0, packetLoss: 0,
      commanded: 0, achieved: 0, motionLoss: 0, cycleSec: 0, maxErrorDeg: 0, step: '',
    };
  }

  async run() {
    const { config } = this;
    if (!config.ids.length) throw new Error('no_servos');
    this.running = true;
    this.stats.startedAt = Date.now();
    this.log = ['time_s,step,id,goal_deg,angle_deg,error_deg,voltage_v,temperature,status_error,status_detail,result'];
    let round = 0;
    try {
      while (this.running && (config.cycles === 0 || round < config.cycles)) {
        for (const index of SEQUENCE) {
          if (!this.running) break;
          await this.step(index);
        }
        round += 1;
      }
    } finally {
      this.running = false;
      this.emit('progress', this.snapshot());
      this.emit('end', this.snapshot());
    }
  }

  stop() { this.running = false; }

  async step(index) {
    const { client, config } = this;
    const label = 'ABC'[index];
    const angle = config.angles[index];
    const led = config.leds[index] === 'random' ? 1 + Math.floor(Math.random() * 7) : Number(config.leds[index]);
    const targets = config.ids.map((id) => ({
      id, led, playtimeMs: config.playMs[index],
      value: M.angleToPosition(M.getSpec(client.modelOf(id)), angle),
    }));
    await client.jogRaw(targets, config.mode);
    this.stats.sent += 1;
    this.stats.commanded += config.ids.length;
    this.stats.step = label;
    await sleep(config.playMs[index] + config.dwellMs);
    const time = ((Date.now() - this.stats.startedAt) / 1000).toFixed(3);
    for (const id of config.ids) {
      if (config.motionOnly) {
        this.stats.achieved += 1;
        continue;
      }
      this.stats.sent += 1;
      const sample = await client.readTrace(id);
      if (!sample) {
        this.stats.packetLoss += 1;
        this.stats.motionLoss += 1;
        this.addLog(`${time},${label},${id},${angle},,,,,,,no_reply`);
        continue;
      }
      this.stats.received += 1;
      const spec = M.getSpec(client.modelOf(id));
      const actual = M.positionToAngle(spec, sample.position);
      const error = Math.round(Math.abs(actual - angle) * 10) / 10;
      const ok = error <= config.toleranceDeg;
      if (ok) this.stats.achieved += 1; else this.stats.motionLoss += 1;
      this.stats.maxErrorDeg = Math.max(this.stats.maxErrorDeg, error);
      this.addLog([time, label, id, angle, actual, error, sample.voltage, sample.temperature,
        sample.statusError, sample.statusDetail, ok ? 'ok' : 'miss'].join(','));
    }
    this.emit('progress', this.snapshot());
  }

  addLog(row) {
    if (this.log.length < MAX_LOG_ROWS) this.log.push(row);
  }

  snapshot() {
    const elapsedSec = (Date.now() - this.stats.startedAt) / 1000;
    const motions = this.stats.commanded / Math.max(1, this.config.ids.length);
    return {
      ...this.stats, running: this.running,
      elapsedSec: Math.round(elapsedSec * 10) / 10,
      cycleSec: motions ? Math.round((elapsedSec / motions) * 1000) / 1000 : 0,
    };
  }

  csv() { return `${this.log.join('\n')}\n`; }
}

module.exports = { AgingTest, normalizeConfig, SEQUENCE };
