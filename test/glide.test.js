// @ts-check
'use strict';
// The real robot must not leap when it starts to follow the 3D robot.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Glide, SLOW, MAX_MS } = require('../src/core/glide');
const { PortOwner } = require('../src/main/port-owner');
const { StudioService } = require('../src/main/studio-service');
const drc = require('../src/core/drc');
const H = require('../src/core/herkulex');
const { serialWorld, controller } = require('./servo/fake-serial');

const PORT = '/pretend/ttyR';
const to = (/** @type {number[]} */ ...p) => p.map((position, id) => ({ id, position }));

test('the first pose far away is taken slowly, also when others come meanwhile; then motions run as they are', () => {
  const clock = { now: 0 };
  const g = new Glide(() => clock.now);
  assert.equal(g.known, false);
  g.know([0, 1], [100, 512]);
  const first = g.next(to(470, 512), 200);
  assert.equal(first, (370 / SLOW) * 1000);
  clock.now = 1000; // half way: 285
  assert.deepEqual([...g.where()], [[0, 285], [1, 512]]);
  assert.equal(g.next(to(480, 512), 200), (195 / SLOW) * 1000);
  clock.now = 3000;
  assert.equal(g.next(to(490, 512), 200), 200, 'caught up');
  assert.equal(g.next(to(900, 512), 300), 300, 'a fast motion keeps its time');
  assert.equal(g.brake(), null);
});

test('near is not slowed down; a silent servo may be anywhere; a stop on the way holds the robot there', () => {
  const clock = { now: 0 };
  const g = new Glide(() => clock.now);
  g.know([0], [500]);
  assert.equal(g.next(to(530), 200), 200);
  g.know([0, 1], [500, null]);
  assert.equal(g.next(to(500, 512), 200), MAX_MS);
  g.know([0], [100]);
  g.next(to(470), 200);
  clock.now = 500;
  const [here] = g.brake() ?? [];
  assert.ok(here.position > 150 && here.position < 250, String(here.position));
  assert.equal(g.known, false);
});

/** The Studio with a DRC that has servos behind it. @param {import('node:test').TestContext} t @param {number[]} at */
async function robot(t, at) {
  const plain = controller();
  /** @type {{ ms: number, targets: Map<number, number> }[]} */
  const jogs = [];
  let reads = 0;
  const answer = (/** @type {Buffer} */ bytes) => {
    const out = plain.answer(bytes);
    for (const p of H.parsePackets(bytes).packets) {
      if (p.cmd === H.CMD.S_JOG) jogs.push({ ms: p.data[0] * 11.2, targets: drc.jogTargets(bytes) });
      if (p.cmd === H.CMD.RAM_READ && at[p.id] !== undefined) { reads += 1; out.push(drc.servoPositionReply(p.id, at[p.id])); }
    }
    return out;
  };
  const ports = new PortOwner({ SerialPort: serialWorld({ [PORT]: { ...plain, answer } }).SerialPort });
  const settings = /** @type {any} */ ({ get: (/** @type {string} */ _, /** @type {any} */ d) => d ?? [], set() {} });
  const studio = new StudioService({ send() {}, host: /** @type {any} */ ({ version: '0' }), settings, ports });
  t.after(() => studio.close());
  await studio.connect(PORT);
  return { studio, jogs, reads: () => reads };
}

test('Studio: a sitting robot does not jump up; only the newest pose goes out after reading', async (t) => {
  const { studio, jogs, reads } = await robot(t, [100, 900]);
  await Promise.all([studio.livePose(to(512, 512), 200), studio.livePose(to(520, 512), 200)]);
  assert.equal(reads(), 2);
  assert.equal(jogs.length, 1);
  assert.equal(jogs[0].targets.get(0), 520);
  assert.ok(jogs[0].ms > 2000, String(jogs[0].ms));

  await studio.livePose(to(520, 512), 50, true); // stop at once: near where it was
  assert.ok(Math.abs(/** @type {number} */ (jogs[1].targets.get(0)) - 100) < 60);

  await Promise.all([studio.livePose(to(512, 512), 200), studio.livePose(to(512, 512), 200, true)]);
  assert.equal(jogs.length, 2, 'stopped before it had started');
});

test('Studio: after reading the pose nothing is slow or read again, until the torque or a stored motion changes it', async (t) => {
  const { studio, jogs, reads } = await robot(t, [100, 900]);
  await studio.readPose([0, 1]);
  await studio.livePose(to(110, 900), 200);
  assert.equal(reads(), 2);
  assert.ok(jogs[0].ms < 210);
  await studio.torque(true);
  await studio.livePose(to(110, 900), 200);
  assert.equal(reads(), 4);
  await studio.playMotion(1, false);
  await studio.livePose(to(110, 900), 200);
  assert.equal(reads(), 6);
});
