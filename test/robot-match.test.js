// @ts-check
'use strict';
// A robot must not get the poses of another model.
const test = require('node:test');
const assert = require('node:assert/strict');
const { ROBOTS, otherRobot } = require('../src/core/robot-match');
const { PortOwner } = require('../src/main/port-owner');
const { StudioService } = require('../src/main/studio-service');
const drc = require('../src/core/drc');
const H = require('../src/core/herkulex');
const { serialWorld, controller } = require('./servo/fake-serial');

const ids = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => i);

test('every HOVIS is told from every other', () => {
  for (const [chosen, a] of ROBOTS) {
    for (const [connected, b] of ROBOTS) {
      const r = otherRobot([...a], [...b]);
      if (chosen === connected) assert.equal(r, null);
      else assert.equal(r?.robot, connected, `${chosen} / ${connected}`);
    }
  }
});

test('a silent servo is no other robot; a servo too many is', () => {
  assert.equal(otherRobot(ids(20), ids(20).filter((id) => id !== 5)), null);
  assert.equal(otherRobot(ids(17), []), null);
  assert.deepEqual(otherRobot(ids(3), [0, 1, 2, 7]), { robot: '', extra: [7], missing: [], count: 4 });
});

test('Studio: with Fighter on the cable nothing goes out for a HOVIS Lite', async (t) => {
  const plain = controller();
  let jogs = 0;
  const answer = (/** @type {Buffer} */ bytes) => {
    const out = plain.answer(bytes);
    for (const p of H.parsePackets(bytes).packets) {
      if (p.cmd === H.CMD.S_JOG) jogs += 1;
      if (p.cmd === H.CMD.RAM_READ && p.id < 17) out.push(drc.servoPositionReply(p.id, 512));
    }
    return out;
  };
  const ports = new PortOwner({ SerialPort: serialWorld({ '/pretend/ttyF': { ...plain, answer } }).SerialPort });
  const settings = /** @type {any} */ ({ get: (/** @type {string} */ _, /** @type {any} */ d) => d ?? [], set() {} });
  const studio = new StudioService({ send() {}, host: /** @type {any} */ ({ version: '0' }), settings, ports });
  t.after(() => studio.close());
  await studio.connect('/pretend/ttyF');
  const pose = (/** @type {number} */ n) => ids(n).map((id) => ({ id, position: 512 }));
  const wrong = (/** @type {any} */ e) => e.code === 'wrong_robot' && e.info.robot === 'HOVIS Fighter 17축';

  await assert.rejects(studio.livePose(pose(16), 200), wrong);
  await assert.rejects(studio.livePose(pose(16), 200), wrong, 'not only the first time');
  await assert.rejects(studio.readPose(ids(16)), wrong);
  await assert.rejects(studio.checkRobot(ids(18)), wrong);
  assert.equal(jogs, 0);

  await studio.checkRobot(ids(17));
  await studio.livePose(pose(17), 200);
  assert.equal(jogs, 1);
});
