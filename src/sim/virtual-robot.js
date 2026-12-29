// @ts-check
'use strict';
/**
 * A pretend robot for the 로봇 → 관절 조절 screen, made from nothing but a robot definition: any robot that has
 * a robot.yaml can be tried before it is built. It answers with the names and messages of
 * core/robot-ros.js, the app's PROPOSAL for the future hovis_buddy ROS packages (they do not exist yet).
 *
 * Real: names, limits, servo positions (both servos of a two-servo joint), refusing a wrong command.
 * Pretended: joints reach every angle exactly and in the time that was asked; no weight, no falling
 * over, no collisions; voltage and heat only follow simple curves. Nothing is random, so the same
 * steps always give the same numbers.
 */
const { startFakeRosbridge } = require('./rosbridge-server');
const { TOPICS, SERVICES, NO_ID, toRadians, toDegrees } = require('../core/robot-ros');
const { MODELS } = require('../core/servo/models');
const robotDef = require('../core/robot-def');

/** The second servo of a joint sits this much off the first, as after careful assembly. Below one count of a small servo. */
const PAIR_OFFSET_DEG = 0.1;
/** Percent of the way to the hottest allowed, by what the servo is doing, and how slowly it gets there. */
const HEAT = Object.freeze({ rest: 24, hold: 34, move: 52, seconds: 90 });

/**
 * @typedef {import('../core/robot-def').RobotDef} RobotDef
 * @typedef {import('../core/robot-ros').RobotStatus} RobotStatus
 * @typedef {{ ok: boolean, message: string }} Answer
 * @typedef {{ joint: import('../core/robot-def').Joint, deg: number, strong: boolean, heat: number,
 *   move: Move | null }} JointState
 * @typedef {{ from: number, to: number, run: number, at: number, ms: number }} Move
 *   run: the speed it starts with, in degrees per whole move; 0 from a standstill
 */

/**
 * Where a joint is after the part k (0 to 1) of its move: a gentle start, or the speed it already
 * had, and a gentle stop. It never leaves from..to, so a joint never leaves its limits.
 * @param {Move} m @param {number} k
 */
const placeAt = ({ from, to, run }, k) => from + (to - from) * k * k * (3 - 2 * k) + run * k * (1 - k) * (1 - k);
/** Speed at the same moment, in degrees per millisecond. @param {Move} m */
const speedOf = ({ from, to, run, at, ms }) => {
  const k = at / ms;
  return ((to - from) * 6 * k * (1 - k) + run * (1 - k) * (1 - 3 * k)) / ms;
};
/** @param {number} deg one decimal, never "-0" */
const show = (deg) => `${Math.round(deg * 10) / 10 + 0}°`;
/** @param {string} message @returns {Answer} */
const yes = (message) => ({ ok: true, message });
/** @param {string} message @returns {Answer} */
const no = (message) => ({ ok: false, message });

class VirtualRobot {
  /** @param {RobotDef} def a checked definition (parseRobot) */
  constructor(def) {
    this.def = def;
    this.ms = 0; // the robot's own time; it only passes in step()
    /** @type {Map<string, JointState>} */
    this.joints = new Map(def.joints.map((joint) => [joint.name, {
      joint, strong: true, heat: HEAT.rest, move: null,
      deg: Math.min(joint.limit[1], Math.max(joint.limit[0], 0)), // 0°, or the nearest angle it can have
    }]));
    // HerkuleX 04xx/06xx servos want a three-cell battery, the small ones two cells.
    this.volts = def.joints.some((j) => j.servos.some((s) => /^DRS-0[46]/.test(s.model))) ? 12.3 : 8.2;
  }

  /**
   * The whole command or nothing: when one joint cannot do it, none moves.
   * @param {{ names?: any, positions?: any, seconds?: any }} request like MoveJoints: radians by joint name @returns {Answer}
   */
  move({ names, positions, seconds } = {}) {
    if (!Array.isArray(names) || !Array.isArray(positions) || !names.length || names.length !== positions.length) {
      return no('관절 이름과 각도의 개수가 서로 달라서 움직이지 않았어요.');
    }
    if (new Set(names).size !== names.length) return no('같은 관절이 두 번 들어 있어서 움직이지 않았어요.');
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return no('움직일 시간(초)을 0보다 큰 숫자로 알려 주세요.');
    const targets = Object.fromEntries(names.map((name, i) => [name, typeof positions[i] === 'number' ? toDegrees(positions[i]) : NaN]));
    const wrong = robotDef.checkTargets(this.def, targets)[0];
    if (wrong) return no(`${this.why(wrong)} 그래서 아무 관절도 움직이지 않았어요.`);
    const weak = names.filter((name) => !this.get(name).strong);
    if (weak.length) return no(`힘이 빠진 관절이 있어요: ${weak.map((n) => this.label(n)).join(', ')}. 먼저 힘주기를 해 주세요.`);
    for (const name of names) {
      const j = this.get(name);
      const [min, max] = j.joint.limit;
      const to = Math.min(max, Math.max(min, targets[name])); // radians and back may land a hair outside
      const ms = seconds * 1000;
      // A slider sends a new target many times a second: the joint keeps its speed instead of starting
      // from nothing each time. Three times the way is the most that cannot shoot past the target.
      const way = to - j.deg;
      const run = (j.move ? speedOf(j.move) : 0) * ms;
      j.move = { from: j.deg, to, run: run * way > 0 ? Math.sign(way) * Math.min(Math.abs(run), 3 * Math.abs(way)) : 0, at: 0, ms };
    }
    return yes('움직일게요.');
  }

  /** @param {{ joint: string, value: any, min: number | null, max: number | null, code: string }} wrong */
  why({ joint, value, min, max, code }) {
    if (code === 'unknown_joint') return `이 로봇에는 "${joint}" 관절이 없어요.`;
    if (code === 'not_a_number') return `${this.label(joint)}: 각도가 숫자가 아니에요.`;
    return `${this.label(joint)}: ${show(Number(min))} ~ ${show(Number(max))} 까지만 움직일 수 있는데 ${show(value)}를 받았어요.`;
  }

  /** Relaxing stops a joint where it is. @param {any} names empty = every joint @param {any} on @returns {Answer} */
  torque(names, on) {
    const wanted = Array.isArray(names) && names.length ? names : [...this.joints.keys()];
    const unknown = wanted.find((name) => !this.joints.has(name));
    if (unknown !== undefined) return no(`이 로봇에는 "${unknown}" 관절이 없어요.`);
    for (const name of wanted) {
      const j = this.get(name);
      j.strong = !!on;
      if (!on) j.move = null;
    }
    return yes(on ? '힘을 줬어요.' : '힘을 뺐어요.');
  }

  /** Every joint freezes where it is and holds. @returns {Answer} */
  stop() {
    for (const j of this.joints.values()) j.move = null;
    return yes('멈췄어요.');
  }

  /** Lets the robot's time pass. @param {number} ms */
  step(ms) {
    if (!(ms > 0)) return;
    this.ms += ms;
    for (const j of this.joints.values()) {
      const goal = j.move ? HEAT.move : j.strong ? HEAT.hold : HEAT.rest;
      j.heat += (goal - j.heat) * (1 - Math.exp(-ms / 1000 / HEAT.seconds));
      if (!j.move) continue;
      j.move.at += ms;
      if (j.move.at >= j.move.ms) {
        j.deg = j.move.to;
        j.move = null;
      } else j.deg = placeAt(j.move, j.move.at / j.move.ms);
    }
  }

  get moving() {
    return [...this.joints.values()].some((j) => j.move);
  }

  /** Falls a little over the hours, and a little more while the servos work. */
  battery() {
    const working = [...this.joints.values()].filter((j) => j.move).length / this.joints.size;
    return round(this.volts * (0.9 + 0.1 * Math.exp(-this.ms / 7.2e6) - 0.02 * working), 2);
  }

  /** sensor_msgs/msg/JointState */
  jointState() {
    const now = Date.now();
    const list = [...this.joints.values()];
    return {
      header: { stamp: { sec: Math.floor(now / 1000), nanosec: (now % 1000) * 1e6 }, frame_id: '' },
      name: list.map((j) => j.joint.name),
      position: list.map((j) => toRadians(j.deg)),
      velocity: [],
      effort: [],
    };
  }

  /** @returns {RobotStatus} */
  status() {
    const list = [...this.joints.values()];
    const volts = this.battery();
    return {
      robot: this.def.id,
      name: this.def.name.ko,
      connected: true,
      simulated: true,
      torque: list.every((j) => j.strong),
      moving: this.moving,
      battery_voltage: volts,
      message: '',
      servos: list.flatMap((j) => j.joint.servos.map((servo, k) => {
        const { maxPosition } = MODELS[servo.model];
        const position = Math.min(maxPosition, Math.max(0, robotDef.servoPosition(servo, j.deg + k * PAIR_OFFSET_DEG)));
        return {
          joint: j.joint.name,
          name: servo.name,
          id: servo.id ?? NO_ID,
          model: servo.model,
          online: true,
          strong: j.strong,
          angle: round(robotDef.jointAngle(servo, position), 3),
          position,
          voltage: round(volts - 0.05, 2), // lost in the cables
          heat_percent: Math.round(j.heat) + k,
          problems: [],
          problem_texts: [],
        };
      })),
    };
  }

  /** @param {string} name @returns {JointState} */
  get(name) {
    return /** @type {JointState} */ (this.joints.get(name));
  }

  /** @param {string} name */
  label(name) {
    return this.joints.get(name)?.joint.label.ko || name;
  }
}

/** @param {number} v @param {number} digits */
const round = (v, digits) => Math.round(v * 10 ** digits) / 10 ** digits + 0;

const TICK_MS = 50; // 20 Hz of joint states
const STATUS_EVERY = 4; // ticks: 5 Hz

/**
 * Puts a virtual robot behind a rosbridge address, like a robot's own computer.
 * @param {RobotDef} def @param {{ port?: number, host?: string }} [opts] port 0 = any free port
 * @returns {Promise<{ url: string, port: number, robot: VirtualRobot, close: () => Promise<void> }>}
 *   rejects when the port cannot be used, e.g. with code EADDRINUSE
 */
async function startVirtualRobot(def, { port = 0, host = '127.0.0.1' } = {}) {
  const robot = new VirtualRobot(def);
  const server = await startFakeRosbridge({ port, host });
  server.services.set(SERVICES.moveJoints.name, (/** @type {any} */ args) => robot.move(args));
  server.services.set(SERVICES.torque.name, (/** @type {any} */ args) => robot.torque(args.names, args.on));
  server.services.set(SERVICES.stop.name, () => {
    const { ok, message } = robot.stop();
    return { success: ok, message };
  });

  let last = performance.now();
  let ticks = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    robot.step(now - last); // the clock, not the timer: a busy computer must not make the robot slow
    last = now;
    server.publish(TOPICS.jointStates.name, robot.jointState());
    if (ticks % STATUS_EVERY === 0) server.publish(TOPICS.status.name, robot.status());
    ticks += 1;
  }, TICK_MS);
  return {
    url: server.url,
    port: server.port,
    robot,
    async close() {
      clearInterval(timer);
      await server.close();
    },
  };
}

module.exports = { VirtualRobot, startVirtualRobot };
