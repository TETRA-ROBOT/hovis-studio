'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../../src/core/herkulex');
const { SimBus } = require('../../src/core/servo/sim-bus');
const { ServoClient } = require('../../src/core/servo/servo-client');
const { MotionPlayer, builtinMotion, validateMotion, BUILTIN_EMOJI } = require('../../src/core/servo/motion');

function world() {
  const clock = { now: 100 };
  const bus = new SimBus({ 1: '0101', 2: '0602' }, () => clock.now);
  const client = new ServoClient(bus);
  return { bus, client, clock };
}

test('scan finds servos and detects their models', async () => {
  const { client } = world();
  const seen = [];
  const found = await client.scan({ first: 0, last: 5, onProgress: (id) => seen.push(id) });
  assert.deepEqual(found, [{ id: 1, model: 'DRS-0101' }, { id: 2, model: 'DRS-0602' }]);
  assert.deepEqual(seen, [0, 1, 2, 3, 4, 5]);
});

test('move eases toward the goal and reports moods', async () => {
  const { client, clock } = world();
  await client.scan({ last: 3 });
  await client.move(1, 45, 1000, 'red');
  clock.now += 0.5;
  const mid = await client.readState(1);
  assert.ok(mid.moving && mid.angle > 0 && mid.angle < 45);
  assert.equal(mid.mood, '🤸');
  assert.equal(mid.color, 'red');
  clock.now += 0.6;
  const done = await client.readState(1);
  assert.ok(Math.abs(done.angle - 45) < 0.4);
  assert.equal(done.mood, '😊');
});

test('moveMany sends a single broadcast S_JOG', async () => {
  const { bus, client, clock } = world();
  await client.scan({ last: 3 });
  await client.torque(null, true);
  bus.sent.length = 0;
  await client.moveMany([{ id: 1, angle: 30 }, { id: 2, angle: -30 }], 500);
  assert.equal(bus.sent.length, 1);
  assert.equal(bus.sent[0][3], P.BROADCAST_ID);
  clock.now += 1;
  assert.ok(Math.abs((await client.readAngle(2)) + 30) < 0.1);
});

test('relaxed servo turns by (virtual) hand; problems show up and get fixed', async () => {
  const { bus, client } = world();
  await client.scan({ last: 3 });
  await client.torque(1, false);
  bus.handTurn(1, 612);
  const relaxed = await client.readState(1);
  assert.equal(relaxed.mood, '😴');
  assert.equal(relaxed.angle, 32.5);
  bus.servos[0].ram[P.RAM.STATUS_ERROR] = 0x10;
  assert.deepEqual((await client.readState(1)).problems, ['overload']);
  await client.fix(1);
  assert.deepEqual((await client.readState(1)).problems, []);
});

test('easeVoltage raises the limit in RAM only, clears the alarm and leaves the torque alone', async () => {
  const { bus, client } = world();
  await client.scan({ last: 3 });
  const [servo] = bus.servos;
  const alarm = (min, max) => { servo.ram.set([min, max], P.RAM.MIN_VOLTAGE); servo.ram[P.RAM.STATUS_ERROR] = 0x01; };
  servo.eep.set([91, 95], 12);
  alarm(91, 95); // the virtual supply is 99..101 counts
  assert.deepEqual((await client.readState(1)).problems, ['power']);
  const { maxVolts } = await client.easeVoltage(1);
  const state = await client.readState(1);
  assert.deepEqual(state.problems, []);
  assert.equal(state.strong, false);
  const limit = servo.ram[P.RAM.MAX_VOLTAGE];
  assert.ok(limit >= 106 && limit <= 108, String(limit));
  assert.equal(maxVolts, Math.round(limit * 0.74) / 10);
  assert.equal(servo.eep[13], 95);
  await client.ramToEep(1);
  assert.equal(servo.eep[13], 95, 'saving other settings does not keep the raised limit');

  alarm(110, 137);
  await assert.rejects(client.easeVoltage(1), /voltage_low/);
  assert.equal(servo.ram[P.RAM.STATUS_ERROR], 0x01);
  servo.refreshRam = () => { servo.ram[P.RAM.VOLTAGE] = 160; }; // 11.8 V
  alarm(91, 137);
  await assert.rejects(client.easeVoltage(1), /voltage_high/);
  assert.equal(servo.ram[P.RAM.MAX_VOLTAGE], 137);
});

test('changeId, gains and factory reset', async () => {
  const { client } = world();
  await client.scan({ last: 3 });
  await assert.rejects(client.changeId(1, 2), /id_taken/);
  await client.changeId(1, 7);
  assert.deepEqual(client.ids(), [2, 7]);
  assert.equal(await client.ping(1), false);
  await client.writeGains(2, 'ram', { kp: 300, velKp: 90 });
  const gains = await client.readGains(2, 'ram');
  assert.equal(gains.kp, 300);
  assert.equal(gains.velKp, 90);
  assert.ok(!('velKp' in (await client.readGains(7, 'ram'))));
  await client.writeRegisters('eep', 7, P.EEP.KP, P.word(1234));
  await client.factoryReset(7);
  assert.equal(await client.ping(7), true);
  assert.deepEqual(await client.readRegisters('eep', 7, P.EEP.KP, 2), P.word(440));
});

test('spin keeps turning until stop', async () => {
  const { client, clock } = world();
  await client.scan({ last: 3 });
  await client.spin(1, 500);
  const a = await client.readAngle(1);
  clock.now += 0.1;
  assert.notEqual(await client.readAngle(1), a);
  await client.stop(1);
  const here = await client.readAngle(1);
  clock.now += 1;
  assert.ok(Math.abs((await client.readAngle(1)) - here) < 0.4);
});

test('a wheel at speed 0 stops where it is, not at its old goal', async () => {
  const { client, clock } = world();
  await client.scan({ last: 3 });
  await client.move(1, 0, 100);
  clock.now += 1;
  await client.spin(1, 300);
  clock.now += 0.5;
  await client.spin(1, 0);
  const here = await client.readAngle(1);
  assert.ok(here > 20, `${here}`);
  clock.now += 1;
  assert.equal(await client.readAngle(1), here);
});

test('built-in motions match the Python rules and play/stop', async () => {
  const { client } = world();
  await client.scan({ last: 3 });
  for (const name of Object.keys(BUILTIN_EMOJI)) assert.ok(builtinMotion(name, [1, 2]).frames.length > 0);
  assert.equal(builtinMotion('dance', [1, 2]).frames.length, 7);
  assert.deepEqual(builtinMotion('wave', [3, 4]).frames[0].angles, { 3: 40 });
  assert.throws(() => builtinMotion('moonwalk', [1]), /unknown_motion/);

  const player = new MotionPlayer();
  const frames = [];
  player.on('frame', (i) => frames.push(i));
  const motion = validateMotion({ name: 'x', frames: [{ seconds: 9, angles: { 1: 500, 99: 5 } }, { seconds: 0.1, angles: {} }] });
  assert.equal(motion.frames[0].seconds, 2.85);
  assert.equal(motion.frames[0].angles['1'], 150);
  assert.equal(await player.play(client, motion, { wait: async () => {} }), true);
  assert.deepEqual(frames, [0, 1]);

  let calls = 0;
  const looping = player.play(client, motion, { loop: true, wait: async () => { calls += 1; if (calls > 3) player.stop(); } });
  assert.equal(await looping, false);
  assert.throws(() => validateMotion({ frames: 'nope' }), /bad_motion/);
});

test('built-in motions are identical to the Python package output', () => {
  const python = require('./builtin_motions.python.json');
  for (const [name, motion] of Object.entries(python)) {
    assert.deepEqual(JSON.parse(JSON.stringify(builtinMotion(name, [1, 2, 5]))), motion, name);
  }
});
