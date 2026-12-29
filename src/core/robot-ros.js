// @ts-check
'use strict';
/**
 * Every ROS name and message of joint control in one place (로봇 → 관절 조절).
 *
 * This is the app's PROPOSAL for the future hovis_buddy ROS packages. Those packages do not exist
 * yet: today only the app's own virtual robot (src/sim/virtual-robot.js) speaks this. When the
 * packages are written and a name changes, this is the only file of the app to touch.
 *
 *   /joint_states        sensor_msgs/msg/JointState              robot → app, radians, 10 Hz or more
 *   /robot/status        hovis_buddy_interfaces/msg/RobotStatus  robot → app, 5 Hz
 *   /robot/move_joints   hovis_buddy_interfaces/srv/MoveJoints
 *       string[] names, float64[] positions (radians), float32 seconds → bool ok, string message
 *   /robot/torque        hovis_buddy_interfaces/srv/SetTorque
 *       string[] names (empty = every joint), bool on → bool ok, string message
 *   /robot/stop          std_srvs/srv/Trigger → bool success, string message
 *
 *   RobotStatus   string robot (id of the robot definition), string name, bool connected, bool simulated,
 *                 bool torque (every joint is held), bool moving, float32 battery_voltage (0 = unknown),
 *                 string message, ServoStatus[] servos
 *   ServoStatus   string joint, string name (J2a), int16 id (-1 = not decided yet), string model,
 *                 bool online, bool strong, float32 angle (joint degrees), int32 position (counts),
 *                 float32 voltage, uint8 heat_percent, string[] problems, string[] problem_texts
 *
 * Joint names are the `name`s of robot.yaml. The app thinks in degrees and ROS in radians; the
 * conversion happens here and nowhere else.
 */

const TOPICS = Object.freeze({
  jointStates: Object.freeze({ name: '/joint_states', type: 'sensor_msgs/msg/JointState' }),
  status: Object.freeze({ name: '/robot/status', type: 'hovis_buddy_interfaces/msg/RobotStatus' }),
});

const SERVICES = Object.freeze({
  moveJoints: Object.freeze({ name: '/robot/move_joints', type: 'hovis_buddy_interfaces/srv/MoveJoints' }),
  torque: Object.freeze({ name: '/robot/torque', type: 'hovis_buddy_interfaces/srv/SetTorque' }),
  stop: Object.freeze({ name: '/robot/stop', type: 'std_srvs/srv/Trigger' }),
});

/** Servo id of a message when nobody has decided the real one yet (`id: null` in robot.yaml). */
const NO_ID = -1;

/**
 * @typedef {{ joint: string, name: string, id: number, model: string, online: boolean, strong: boolean, angle: number,
 *   position: number, voltage: number, heat_percent: number, problems: string[], problem_texts: string[] }} ServoStatus
 * @typedef {{ robot: string, name: string, connected: boolean, simulated: boolean, torque: boolean, moving: boolean,
 *   battery_voltage: number, message: string, servos: ServoStatus[] }} RobotStatus
 */

/** @param {number} deg */
const toRadians = (deg) => (deg * Math.PI) / 180;
/** @param {number} rad */
const toDegrees = (rad) => (rad * 180) / Math.PI;

/** MoveJoints request. @param {Record<string, number>} degrees by joint name @param {number} seconds */
function moveRequest(degrees, seconds) {
  const names = Object.keys(degrees);
  return { names, positions: names.map((n) => toRadians(degrees[n])), seconds };
}

/** SetTorque request. @param {boolean} on @param {string[]} [names] none = every joint */
function torqueRequest(on, names = []) {
  return { names: [...names], on: !!on };
}

/**
 * Joint angles of a JointState in degrees. Joints this robot does not have and broken numbers are
 * left out: several nodes may publish on /joint_states.
 * @param {any} msg @param {Iterable<string>} known the robot's joint names @returns {Record<string, number>}
 */
function jointDegrees(msg, known) {
  const names = new Set(known);
  /** @type {Record<string, number>} */
  const out = {};
  const list = Array.isArray(msg?.name) ? msg.name : [];
  list.forEach((/** @type {any} */ name, /** @type {number} */ i) => {
    const rad = msg.position?.[i];
    // 0.001° is finer than any servo; it also turns 29.999999999999996 back into 30
    if (names.has(name) && Number.isFinite(rad)) out[name] = Math.round(toDegrees(rad) * 1000) / 1000 + 0;
  });
  return out;
}

/** Our services answer `ok`, std_srvs/Trigger answers `success`. @param {any} v */
function answer(v) {
  return { ok: !!(v?.ok ?? v?.success), message: String(v?.message ?? '') };
}

module.exports = { TOPICS, SERVICES, NO_ID, toRadians, toDegrees, moveRequest, torqueRequest, jointDegrees, answer };
