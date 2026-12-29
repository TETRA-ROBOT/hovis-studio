// @ts-check
'use strict';
/**
 * Motions = a list of poses (frames) played one after another.
 * The JSON format is shared with the ROS package (herkulex_buddy/motions.py), so a dance made in
 * the app can be played by `ros2 service call /buddy/play_motion ... "{name: my_dance.json}"`.
 */
const { EventEmitter } = require('node:events');
const { clampAngle } = require('./models');
const { colorName } = require('./status');

const FORMAT = 'herkulex-buddy-motion';
const RAINBOW = ['red', 'yellow', 'green', 'cyan', 'blue', 'pink'];
const BUILTIN_EMOJI = Object.freeze({ wave: '👋', nod: '🙆', dance: '💃', wiggle: '🐛', rainbow: '🌈' });
const MAX_FRAME_SECONDS = 2.85;

/**
 * @typedef {{ seconds: number, hold?: number, angles: Record<string, number>,
 *   colors?: Record<string, string> }} Frame
 * @typedef {{ format?: string, version?: number, name: string, emoji?: string, frames: Frame[] }} Motion
 */

const byId = (ids, fn) => Object.fromEntries(ids.map((id, i) => [String(id), fn(id, i)]));

/** Same generation rules as builtin_motion() in herkulex_buddy/motions.py. @returns {Motion} */
function builtinMotion(name, ids) {
  if (!ids.length) throw new Error('no_servos');
  const first = ids.slice(0, 1);
  /** @type {Frame[]} */
  const frames = [];
  if (name === 'wave') {
    [40, -40, 40, -40, 0].forEach((angle, i) => frames.push({
      seconds: 0.4, angles: byId(first, () => angle), colors: byId(first, () => (i % 2 === 0 ? 'cyan' : 'blue')),
    }));
  } else if (name === 'nod') {
    for (const angle of [25, -10, 25, -10, 0]) {
      frames.push({ seconds: 0.35, angles: byId(ids, () => angle), colors: byId(ids, () => 'green') });
    }
  } else if (name === 'dance') {
    for (let step = 0; step < 6; step += 1) {
      const sign = step % 2 === 0 ? 1 : -1;
      frames.push({
        seconds: 0.5, hold: 0.1,
        angles: byId(ids, (_, i) => sign * (i % 2 === 0 ? 45 : -45)),
        colors: byId(ids, (_, i) => RAINBOW[(step + i) % RAINBOW.length]),
      });
    }
    frames.push({ seconds: 0.6, angles: byId(ids, () => 0), colors: byId(ids, () => 'white') });
  } else if (name === 'wiggle') {
    for (let step = 0; step < 8; step += 1) {
      frames.push({ seconds: 0.2, angles: byId(ids, () => (step % 2 === 0 ? 15 : -15)), colors: byId(ids, () => 'pink') });
    }
    frames.push({ seconds: 0.3, angles: byId(ids, () => 0) });
  } else if (name === 'rainbow') {
    for (const color of [...RAINBOW, 'off']) frames.push({ seconds: 0.4, angles: {}, colors: byId(ids, () => color) });
  } else {
    throw new Error('unknown_motion');
  }
  return { format: FORMAT, version: 1, name, emoji: BUILTIN_EMOJI[name], frames };
}

/** Checks a motion loaded from disk and clamps values into safe ranges. @returns {Motion} */
function validateMotion(motion) {
  if (!motion || typeof motion !== 'object' || !Array.isArray(motion.frames)) throw new Error('bad_motion');
  const frames = motion.frames.map((/** @type {any} */ frame) => {
    const angles = {};
    for (const [id, angle] of Object.entries(frame?.angles ?? {})) {
      if (Number.isInteger(Number(id)) && Number.isFinite(Number(angle))) angles[id] = clampAngle(angle);
    }
    const colors = {};
    for (const [id, color] of Object.entries(frame?.colors ?? {})) colors[id] = colorName(color) ?? 'off';
    const seconds = Math.max(0, Math.min(Number(frame?.seconds ?? 1) || 0, MAX_FRAME_SECONDS));
    return { seconds, hold: Math.max(0, Number(frame?.hold) || 0), angles, colors };
  });
  return {
    format: FORMAT, version: 1, name: String(motion.name ?? 'motion').slice(0, 60),
    emoji: typeof motion.emoji === 'string' ? motion.emoji.slice(0, 8) : '🎬', frames,
  };
}

/** Plays motions on a ServoClient; emits 'frame' (index), 'done' and 'stopped'. */
class MotionPlayer extends EventEmitter {
  constructor() {
    super();
    this.token = 0;
    this.playing = false;
  }

  stop() {
    this.token += 1;
    if (this.playing) this.emit('stopped');
    this.playing = false;
  }

  /**
   * @param {import('./servo-client').ServoClient} client @param {Motion} motion
   * @param {{ loop?: boolean, speed?: number, wait?: (ms: number) => Promise<void> }} [options]
   */
  async play(client, motion, { loop = false, speed = 1, wait } = {}) {
    this.stop();
    const token = this.token;
    const pause = wait ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    const factor = speed > 0 ? speed : 1;
    this.playing = true;
    do {
      for (let index = 0; index < motion.frames.length; index += 1) {
        if (token !== this.token) return false;
        const frame = motion.frames[index];
        this.emit('frame', index);
        const ms = (frame.seconds * 1000) / factor;
        const colors = frame.colors ?? {};
        const targets = Object.entries(frame.angles).map(([id, angle]) => ({ id: Number(id), angle, color: colors[id] }));
        if (targets.length) await client.moveMany(targets, ms);
        else for (const [id, color] of Object.entries(colors)) if (client.servos.has(Number(id))) await client.color(Number(id), color);
        await pause(ms + ((frame.hold ?? 0) * 1000) / factor);
      }
    } while (loop && token === this.token);
    if (token !== this.token) return false;
    this.playing = false;
    this.emit('done');
    return true;
  }
}

module.exports = { FORMAT, BUILTIN_EMOJI, RAINBOW, builtinMotion, validateMotion, MotionPlayer };
