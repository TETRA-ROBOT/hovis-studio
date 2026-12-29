'use strict';
// A dance made in the playground, played by the Studio's 3D robots.
const test = require('node:test');
const assert = require('node:assert/strict');
const { servoIds, mapServos, positionRange, toStudioMotion, suggestRobots } = require('../src/core/motion-bridge');
const { listRobots, loadRobot } = require('../src/main/library');
const { builtinMotion } = require('../src/core/servo/motion');
const { getSpec, angleToPosition } = require('../src/core/servo/models');

const homeOf = (robot) => robot.motors.map((m) => m.center);

test('servo numbers become axes: the same number when the robot has it, otherwise in order', () => {
  assert.deepEqual([...mapServos([1, 2, 3], 20)], [[1, 1], [2, 2], [3, 3]]);
  assert.deepEqual([...mapServos([1, 2, 3], 3)], [[1, 0], [2, 1], [3, 2]]);
  assert.deepEqual([...mapServos([5, 9, 200], 2)], [[5, 0], [9, 1]], 'a robot with fewer axes takes the first ones');
});

test('a playground dance keeps its poses, timing and servo positions', () => {
  const robot = loadRobot('kit:3dof-gripper');
  const dance = {
    frames: [
      { seconds: 0.5, hold: 0.1, angles: { 1: 10, 2: -10 } },
      { seconds: 0.8, angles: { 3: 5 } },
    ],
  };
  const { motion, axes, clamped } = toStudioMotion(dance, robot, homeOf(robot));
  const position = (deg) => angleToPosition(getSpec('DRS-0101'), deg);
  assert.deepEqual([...axes], [[1, 0], [2, 1], [3, 2]]);
  assert.equal(clamped, 0);
  assert.equal(motion.axes, 3);
  assert.deepEqual(motion.frames.map((f) => [f.time, f.delay]), [[500, 100], [800, 0]]);
  assert.deepEqual(motion.frames[0].positions, [position(10), position(-10), 512]);
  assert.deepEqual(motion.frames[1].positions, [position(10), position(-10), position(5)], 'joints left out of a frame stay where they were');
  assert.equal(motion.frames[0].extra.length, 30);
  assert.equal(motion.header.length, 41);
});

test('every built-in dance stays inside the limits of every robot it can go on', () => {
  const robots = listRobots([]);
  for (const ids of [[1, 2, 3], [0], [0, 1, 2, 3, 4, 5, 6]]) {
    for (const name of ['wave', 'nod', 'dance', 'wiggle']) {
      const dance = builtinMotion(name, ids);
      for (const r of suggestRobots(robots, servoIds(dance).length)) {
        const robot = loadRobot(r.id);
        const { motion } = toStudioMotion(dance, robot, homeOf(robot));
        for (const f of motion.frames) {
          f.positions.forEach((p, axis) => {
            const [lo, hi] = positionRange(robot.motors[axis]);
            assert.ok(p >= lo && p <= hi, `${name} on ${r.id}: axis ${axis} at ${p}, allowed ${lo}..${hi}`);
          });
        }
      }
    }
  }
});

test('angles the robot cannot reach are cut and counted', () => {
  const robot = { motorCount: 1, motors: [{ center: 512, dir: 1, limitDown: -20, limitUp: 40, mechAngle: 333, mechMove: 1024 }] };
  const { motion, clamped } = toStudioMotion({ frames: [{ seconds: 1, angles: { 0: 90 } }, { seconds: 1, angles: { 0: -90 } }, { seconds: 1, angles: { 0: 5 } }] }, robot, [512]);
  assert.equal(clamped, 2);
  const deg = (p) => (-(p - 512) * 333) / 1024; // dir 1: counts turn the joint the other way
  assert.ok(deg(motion.frames[0].positions[0]) >= -20 && deg(motion.frames[0].positions[0]) < -19);
  assert.ok(deg(motion.frames[1].positions[0]) <= 40 && deg(motion.frames[1].positions[0]) > 39);
});

test('robots with the closest number of joints are offered first', () => {
  const list = suggestRobots([{ id: 'a', dof: 20 }, { id: 'b', dof: 3 }, { id: 'c', dof: 2 }, { id: 'd', dof: 7, missing: true }, { id: 'e' }], 3);
  assert.deepEqual(list.map((r) => r.id), ['b', 'a']);
});
