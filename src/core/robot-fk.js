// @ts-check
/**
 * Where every link and joint of a robot is, from its definition file (robot.yaml), without any 3D
 * library: the same code runs in Node (services, tests) and in the page.
 *
 * Frames follow ROS / URDF: x forward, y left, z up, right-hand rule. Millimetres and degrees.
 *   joint frame = parent link * T(at) * R(rpy)          R(rpy) = Rz(yaw) * Ry(pitch) * Rx(roll)
 *   child link  = joint frame * R(axis, joint angle)
 *
 * Matrices are column-major Float64Array(16), the layout three.js Matrix4.fromArray expects.
 * In the page this is a classic script like design.js. Classic scripts share one global scope, so
 * everything lives in a function and only `HovisRobotFk` gets out.
 */
(function robotFk() {
  'use strict';

  /**
   * @typedef {{ name: string, parent: string, child: string, at?: number[], rpy?: number[], axis: number[] }} FkJoint
   * @typedef {{ joints: FkJoint[] }} FkRobot
   */

  /** Cosine and sine of degrees; quarter turns come out exact, so straight robots stay straight. @param {number} deg */
  function cosSin(deg) {
    if (deg % 90 === 0) {
      const quarter = (((deg / 90) % 4) + 4) % 4;
      return [[1, 0], [0, 1], [-1, 0], [0, -1]][quarter];
    }
    const a = (deg * Math.PI) / 180;
    return [Math.cos(a), Math.sin(a)];
  }

  function identity() {
    const m = new Float64Array(16);
    m[0] = 1; m[5] = 1; m[10] = 1; m[15] = 1;
    return m;
  }

  /** a * b @param {ArrayLike<number>} a @param {ArrayLike<number>} b */
  function multiply(a, b) {
    const out = new Float64Array(16);
    for (let c = 0; c < 4; c += 1) {
      for (let r = 0; r < 4; r += 1) {
        let s = 0;
        for (let k = 0; k < 4; k += 1) s += a[k * 4 + r] * b[c * 4 + k];
        out[c * 4 + r] = s;
      }
    }
    return out;
  }

  /** Placement of a joint or a shape in its link. @param {number[]} [at] @param {number[]} [rpy] degrees */
  function fromAtRpy(at = [0, 0, 0], rpy = [0, 0, 0]) {
    const [cr, sr] = cosSin(rpy[0]);
    const [cp, sp] = cosSin(rpy[1]);
    const [cy, sy] = cosSin(rpy[2]);
    return Float64Array.from([
      cy * cp, sy * cp, -sp, 0,
      cy * sp * sr - sy * cr, sy * sp * sr + cy * cr, cp * sr, 0,
      cy * sp * cr + sy * sr, sy * sp * cr - cy * sr, cp * cr, 0,
      at[0], at[1], at[2], 1,
    ]);
  }

  /** The other way round: the `at` and `rpy` that give this matrix. @param {ArrayLike<number>} m */
  function toAtRpy(m) {
    const deg = 180 / Math.PI;
    const flat = Math.hypot(m[0], m[1]);
    // Pitch of ±90°: roll and yaw turn about the same line, so all of it goes into roll.
    const rpy = flat > 1e-9
      ? [Math.atan2(m[6], m[10]) * deg, Math.atan2(-m[2], flat) * deg, Math.atan2(m[1], m[0]) * deg]
      : [Math.atan2(-m[9], m[5]) * deg, m[2] < 0 ? 90 : -90, 0];
    return { at: [m[12], m[13], m[14]], rpy };
  }

  /** Rotation about a unit axis (Rodrigues). @param {number[]} axis @param {number} deg */
  function axisRotation(axis, deg) {
    const [c, s] = cosSin(deg);
    const [x, y, z] = axis;
    const t = 1 - c;
    return Float64Array.from([
      t * x * x + c, t * x * y + s * z, t * x * z - s * y, 0,
      t * x * y - s * z, t * y * y + c, t * y * z + s * x, 0,
      t * x * z + s * y, t * y * z - s * x, t * z * z + c, 0,
      0, 0, 0, 1,
    ]);
  }

  /** @param {ArrayLike<number>} m @param {number[]} p @returns {number[]} */
  function transformPoint(m, p) {
    return [0, 1, 2].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
  }

  /** Turns a direction (no translation). @param {ArrayLike<number>} m @param {number[]} v @returns {number[]} */
  function transformDirection(m, v) {
    return [0, 1, 2].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2]);
  }

  /**
   * Walks the tree once. Joints may be listed in any order.
   * @param {FkRobot} def @param {Record<string, number>} [degByJoint] joints left out are at 0°
   */
  function solve(def, degByJoint = {}) {
    /** @type {Map<string, FkJoint>} */
    const jointTo = new Map(def.joints.map((j) => [j.child, j]));
    /** @type {Record<string, Float64Array>} */
    const links = {};
    /** @type {Record<string, Float64Array>} */
    const frames = {};
    /** @type {Set<string>} */
    const onTheWay = new Set();
    /** @param {string} link @returns {Float64Array} */
    const place = (link) => {
      if (links[link]) return links[link];
      const joint = jointTo.get(link);
      if (!joint) {
        links[link] = identity();
        return links[link];
      }
      if (onTheWay.has(link)) throw new Error(`links form a loop at ${link}`);
      onTheWay.add(link);
      const frame = multiply(place(joint.parent), fromAtRpy(joint.at, joint.rpy));
      onTheWay.delete(link);
      frames[joint.name] = frame;
      links[link] = multiply(frame, axisRotation(joint.axis, Number(degByJoint[joint.name]) || 0));
      return links[link];
    };
    for (const j of def.joints) {
      place(j.parent);
      place(j.child);
    }
    return { links, frames };
  }

  /**
   * Every link's frame in the robot frame (the root link's frame).
   * @param {FkRobot} def @param {Record<string, number>} [degByJoint]
   * @returns {Record<string, Float64Array>}
   */
  function linkTransforms(def, degByJoint) {
    return solve(def, degByJoint).links;
  }

  /**
   * Every joint in the robot frame. `matrix` is the joint frame before the joint's own rotation, so
   * `origin` and `axis` are what a handle to turn it by needs.
   * @param {FkRobot} def @param {Record<string, number>} [degByJoint]
   * @returns {Record<string, { origin: number[], axis: number[], matrix: Float64Array }>}
   */
  function jointFrames(def, degByJoint) {
    const { frames } = solve(def, degByJoint);
    return Object.fromEntries(def.joints.map((j) => {
      const matrix = frames[j.name];
      return [j.name, { origin: [matrix[12], matrix[13], matrix[14]], axis: transformDirection(matrix, j.axis), matrix }];
    }));
  }

  const api = {
    identity, multiply, fromAtRpy, toAtRpy, axisRotation, transformPoint, transformDirection, linkTransforms, jointFrames,
  };
  if (typeof module !== 'undefined') module.exports = api;
  else /** @type {any} */ (globalThis).HovisRobotFk = api;
}());
