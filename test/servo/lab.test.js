'use strict';
// Expert lab features modelled on HerkuleX Manager: register map, RAM→EEP, I_JOG, packet
// console helpers, status flags and the aging check-up.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../../src/core/herkulex');
const R = require('../../src/core/servo/registers');
const S = require('../../src/core/servo/status');
const { SimBus } = require('../../src/core/servo/sim-bus');
const { ServoClient } = require('../../src/core/servo/servo-client');
const { AgingTest, normalizeConfig } = require('../../src/core/servo/aging');

async function world() {
  const clock = { now: 100 };
  const bus = new SimBus({ 1: '0101', 2: '0602' }, () => clock.now);
  const client = new ServoClient(bus);
  await client.scan({ last: 3 });
  return { bus, client, clock };
}

// Register dumps from two real DRS-0602 servos (firmware 0.82), IDs 10 and 219.
const EEP_0602_ID219 = [6, 2, 0, 130, 1, 0, 219, 1, 95, 21, 0, 80, 95, 170, 25, 45, 0, 0, 0, 0, 0, 0, 255, 3, 254, 3, 131, 41, 113, 86, 70, 0, 0, 0, 0, 0, 0, 0, 0, 0, 100, 0, 224, 46, 45, 45, 18, 27, 150, 6, 6, 0, 102, 255];
const RAM_0602_ID10 = [10, 1, 75, 1, 253, 80, 95, 170, 25, 45, 0, 0, 0, 0, 0, 0, 255, 3, 254, 3, 100, 0, 156, 127, 70, 0, 0, 0, 0, 0, 0, 0, 0, 0, 100, 0, 224, 46, 45, 45, 18, 27, 150, 6, 6, 129, 0, 0, 8, 48, 0, 0, 64, 0, 117, 27, 0, 168, 47, 64, 47, 64, 0, 0, 0, 0, 8, 4, 47, 64, 47, 64, 0, 0];

test('register maps decode a real DRS-0602 dump', () => {
  const eep = Object.fromEntries(R.eepMap('DRS-0602').map((e) => [e.key, R.decodeValue(e, EEP_0602_ID219)]));
  assert.equal(eep.id, 219);
  assert.equal(eep.baud, 1); // 1 Mbps
  assert.equal(eep.minPosition, 10627);
  assert.equal(eep.maxPosition, 22129);
  assert.equal(eep.velKi, 12000);
  assert.equal(eep.calibration, -154);
  assert.equal(R.mapLength(R.eepMap('DRS-0602')), 54);
  const ram = Object.fromEntries(R.ramMap('DRS-0602').map((e) => [e.key, R.decodeValue(e, RAM_0602_ID10)]));
  assert.equal(ram.id, 10);
  assert.equal(ram.torqueControl, P.TORQUE.BRAKE);
  assert.equal(ram.voltage, 117);
  assert.equal(ram.calPosition, 16431);
  assert.equal(ram.goalPosition, 16431);
  assert.equal(R.mapLength(R.ramMap('DRS-0602')), 74);
});

test('0101 map has no velocity gains and a 1-byte calibration', () => {
  const keys = R.eepMap('DRS-0101').map((e) => e.key);
  assert.ok(!keys.includes('velKp'));
  assert.deepEqual(R.eepMap('DRS-0101').find((e) => e.key === 'calibration'), { key: 'calibration', name: 'Calibration Difference', addr: 53, size: 1, signed: true });
});

test('encodeValue checks ranges and signs', () => {
  const cal = R.eepMap('DRS-0602').find((e) => e.key === 'calibration');
  assert.deepEqual(R.encodeValue(cal, -154), [102, 255]);
  assert.throws(() => R.encodeValue(cal, 40000), /value_range/);
  const id = R.eepMap('DRS-0602').find((e) => e.key === 'id');
  assert.deepEqual(R.encodeValue(id, 253), [253]);
  assert.throws(() => R.encodeValue(id, 256), /value_range/);
});

test('RAM→EEP skips reserved bytes', () => {
  const runs = R.mirrorRuns('DRS-0602');
  const covered = new Set(runs.flatMap((r) => Array.from({ length: r.length }, (_, i) => r.eep + i)));
  for (const reserved of [5, 10, 51]) assert.ok(!covered.has(reserved), `EEP ${reserved} must not be written`);
  assert.ok(covered.has(6) && covered.has(30) && covered.has(53));
});

test('ramToEep saves a RAM gain change in the virtual servo', async () => {
  const { client } = await world();
  await client.writeRegister(1, 'ram', 'kp', 500);
  assert.equal((await client.readMemory(1, 'eep')).values.kp, 440);
  await client.ramToEep(1);
  assert.equal((await client.readMemory(1, 'eep')).values.kp, 500);
  await assert.rejects(client.writeRegister(1, 'ram', 'voltage', 3), /read_only/);
});

test('factory reset can keep or drop the ID', async () => {
  const { bus, client } = await world();
  await client.factoryReset(1, false, true);
  assert.equal(bus.servos[0].eep[P.EEP.ID], 253);
});

test('I_JOG gives each servo its own time', async () => {
  const { client, clock } = await world();
  await client.jogRaw([{ id: 1, value: 612, playtimeMs: 200 }, { id: 2, value: 18384, playtimeMs: 2000 }], 'I_JOG');
  clock.now += 0.5;
  const a = await client.readTrace(1);
  const b = await client.readTrace(2);
  assert.equal(a.position, 612);
  assert.ok(b.position > 16384 && b.position < 18384);
  assert.equal(b.goal, 18384);
});

test('packet console helpers', async () => {
  assert.deepEqual([...P.parseHex('ff ff 07 fd, 0x07 FE 00')], [0xff, 0xff, 7, 0xfd, 7, 0xfe, 0]);
  assert.throws(() => P.parseHex('zz'), /bad_hex/);
  const line = P.describePacket(P.stat(10));
  assert.equal(line.valid, true);
  assert.match(line.text, /^FF FF \[07\] 0A \(STAT\)/);
  assert.equal(P.describePacket(Buffer.from([0xff, 0xff, 7, 1, 7, 0, 0])).valid, false);
  const { bus } = await world();
  const seen = [];
  bus.on('packet', (p) => seen.push(p.dir));
  const replies = await bus.raw(P.stat(1));
  assert.equal(replies.length, 1);
  assert.deepEqual(seen, ['tx', 'rx']);
});

test('status flag tables cover every bit', () => {
  assert.equal(S.ERROR_FLAGS.reduce((m, f) => m | f.bit, 0), 0x7f);
  assert.equal(S.DETAIL_FLAGS.reduce((m, f) => m | f.bit, 0), 0x7f);
});

test('aging check-up counts achieved motions', async () => {
  const client = new ServoClient(new SimBus({ 1: '0101', 2: '0602' })); // real clock: moves finish
  await client.scan({ last: 3 });
  const config = normalizeConfig({ ids: [1, 2], angles: [-30, 0, 30], playMs: [0, 0, 0], dwellMs: 5, cycles: 2 });
  assert.equal(config.mode, 'S_JOG');
  const test1 = new AgingTest(client, config);
  const updates = [];
  test1.on('progress', (s) => updates.push(s));
  await test1.run();
  const last = updates[updates.length - 1];
  assert.equal(last.running, false);
  assert.equal(last.commanded, 2 * 4 * 2); // 2 servos × A,B,C,B × 2 rounds
  assert.equal(last.achieved, last.commanded);
  assert.equal(last.motionLoss, 0);
  assert.equal(test1.csv().trim().split('\n').length, 1 + last.commanded);
});
