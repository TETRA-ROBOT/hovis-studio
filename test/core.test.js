'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseDhf, parseDesignLine, rawToDegrees, degreesToRaw, initPoseRaw } = require('../src/core/dhf');
const { solve } = require('../src/core/design');
const { parseDat } = require('../src/core/dat');
const dmt = require('../src/core/dmt');
const boot = require('../src/core/bootloader');
const drc = require('../src/core/drc');

// DR-SIM's robot and part files are not ours to ship; point HOVIS_DRSIM_DIR at an installed or
// extracted DR-SIM folder to run the file tests.
const DRSIM = process.env.HOVIS_DRSIM_DIR || '';
const haveDrsim = DRSIM && fs.existsSync(path.join(DRSIM, 'Robot', 'humanoid_20.dhf'));

test('design line: fields land where COjwDesigner puts them', () => {
  const p = parseDesignLine('[19],-16777216,4101,1,-1,0,[10,10,20,4,0],[2,1,0,90],[1,2,3,4,5,6],'
    + '7,8,9,10,11,12,0,0,0,0,0,0,0,0,0,0,-80,0,0,0,0,0,0,0,0,0,0,0,0,0],[5,19,0,[255],[0.35,0.35],[0,0],Axis 19(허리모터)] // ([P],T,S) - 축번호');
  assert.ok(p);
  assert.equal(p.joint, 19);
  assert.equal(p.model, 4101);
  assert.equal(p.reset, false);
  assert.deepEqual([p.axis, p.dir, p.angle, p.angleOffset], [2, 1, 0, 90]);
  assert.deepEqual(p.offset, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(p.chain[0], [7, 8, 9, 10, 11, 12]);
  assert.deepEqual(p.chain[2], [0, 0, 0, 0, -80, 0]);
  assert.deepEqual(p.pick, [5, 19, 0]);
  assert.equal(p.caption, 'Axis 19(허리모터)');
});

test('kinematics: a joint turns the parts after it, a reset part starts again', () => {
  const line = (joint, reset, chain) => parseDesignLine(`[${joint}],0,4096,1,-1,${reset},[1,1,1,1,0],[0,0,0,0],[0,0,0,0,0,0],${chain},0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],[0,0,0,[255],[1,1],[0,0],]`);
  const parts = [line(0, 1, '0,0,0,0,0,0'), line(-1, 0, '10,0,0,0,0,0'), line(-1, 1, '10,0,0,0,0,0')];
  const m = solve(parts, () => 90);
  // part 1 hangs 10 mm along X from joint 0, which turned it 90 degrees about Y: x -> -z
  assert.ok(Math.abs(m[1][12]) < 1e-3 && Math.abs(m[1][14] + 10) < 1e-3);
  // part 2 resets, so the joint no longer applies
  assert.ok(Math.abs(m[2][12] - 10) < 1e-3 && Math.abs(m[2][14]) < 1e-3);
});

test('raw positions and joint angles: 0 at the centre, dir mirrors, initAngle only sets the start pose', () => {
  // DR-SIM's evdToAngle / angleToEvd: initAngle plays no part in the conversion.
  const m = /** @type {any} */ ({ center: 512, mechMove: 1024, mechAngle: 333.3, initAngle: 90, dir: 0 });
  assert.equal(rawToDegrees(m, 512), 0);
  assert.ok(Math.abs(rawToDegrees(m, 612) - 100 * 333.3 / 1024) < 1e-9);
  const mirrored = { ...m, dir: 1 };
  assert.ok(Math.abs(rawToDegrees(mirrored, 612) + 100 * 333.3 / 1024) < 1e-9);
  for (const motor of [m, mirrored]) {
    for (let raw = 0; raw <= 1023; raw += 1) assert.equal(degreesToRaw(motor, rawToDegrees(motor, raw)), raw);
  }
  assert.equal(initPoseRaw(m), 789);
  assert.equal(initPoseRaw(mirrored), 235);
});

test('motion files: write then read gives the same frames', () => {
  const m = dmt.newMotion(3, [500, 512, 524]);
  m.frames.push({ flag: 1, positions: [600, 400, 512], time: 500, delay: -100, extra: Buffer.alloc(30) });
  const again = dmt.parseDmt(dmt.writeDmt(m));
  assert.equal(again.axes, 3);
  assert.deepEqual(again.frames.map((f) => [f.positions, f.time, f.delay]),
    [[[500, 512, 524], 1000, 0], [[600, 400, 512], 500, -100]]);
  assert.equal(dmt.duration(again), 1500);
  // half way through the second frame
  assert.deepEqual(dmt.poseAt(again, 1250, [0, 0, 0]).map(Math.round), [550, 456, 518]);
});

test('motion image matches DR-SIM: header, 2n+9 bytes a frame, "ME"', () => {
  const m = dmt.newMotion(2, [100, 200]);
  const img = boot.motionImage(m, 'wave');
  assert.equal(img.subarray(0, 6).toString('latin1'), 'DMT1.0');
  assert.equal(img.subarray(6, 10).toString('latin1'), 'wave');
  assert.equal(img.length, 33 + (2 * 2 + 9) + 2);
  assert.equal(img.subarray(-2).toString('latin1'), 'ME');
  assert.deepEqual([...img.subarray(33, 37)], [100, 0, 200, 0]);
});

test('download: motions land in the table and verify on a simulated DRC', async () => {
  const fake = new boot.FakeDrc();
  const flash = new boot.Flash(fake);
  await flash.hello();
  const a = dmt.newMotion(20, new Array(20).fill(512));
  for (let i = 0; i < 30; i += 1) a.frames.push({ ...a.frames[0], positions: new Array(20).fill(300 + i) });
  const b = dmt.newMotion(20, new Array(20).fill(400));
  await boot.downloadAll(flash, [{ motion: a, name: 'walk' }, { motion: b, name: 'bow' }]);
  const list = await boot.listMotions(flash);
  assert.deepEqual(list.map((x) => [x.slot, x.name]), [[0, 'walk'], [1, 'bow']]);
  assert.equal(list[0].start, boot.DATA_START);
  assert.equal(list[1].start, boot.DATA_START + boot.wordsFor(boot.motionImage(a, 'walk')));
  await flash.quit();
  assert.equal(fake.active, false);
});

test('download refuses motions that do not fit', async () => {
  const flash = new boot.Flash(new boot.FakeDrc());
  const big = dmt.newMotion(20, new Array(20).fill(512));
  for (let i = 0; i < 1300; i += 1) big.frames.push(big.frames[0]);
  await assert.rejects(boot.downloadAll(flash, [{ motion: big, name: 'x' }]), /fit/);
});

test('DRC packets match the protocol manual examples', () => {
  assert.equal(drc.playMotion(1).toString('hex'), 'ffff09fd16e21c0100');
  assert.equal(drc.playMotion(2, true).toString('hex'), 'ffff09fd16e01e0201');
  assert.equal(drc.playTask(drc.TASK.RUN).toString('hex'), 'ffff08fd17e21c00');
  assert.equal(drc.reboot().toString('hex').slice(0, 10), 'ffff07fd1b');
});

test('DR-SIM files: every robot parses and HOVIS Lite stands symmetric', { skip: !haveDrsim && 'set HOVIS_DRSIM_DIR' }, () => {
  for (const f of fs.readdirSync(path.join(DRSIM, 'Robot')).filter((n) => n.endsWith('.dhf'))) {
    const r = parseDhf(fs.readFileSync(path.join(DRSIM, 'Robot', f)));
    assert.ok(r.parts.length > 0, f);
  }
  const lite = parseDhf(fs.readFileSync(path.join(DRSIM, 'Robot', 'humanoid_20.dhf')));
  assert.equal(lite.motorCount, 20);
  const mats = solve(lite.parts, () => 0);
  const hands = lite.parts.map((p, i) => [p, mats[i]]).filter(([p]) => p.caption === '손바닥');
  assert.equal(hands.length, 2);
  assert.ok(Math.abs(hands[0][1][12] + hands[1][1][12]) < 1e-3);
});

test('DR-SIM files: HOVIS Lite starts with its arms down, like DR-SIM and its motions', { skip: !haveDrsim && 'set HOVIS_DRSIM_DIR' }, () => {
  const lite = parseDhf(fs.readFileSync(path.join(DRSIM, 'Robot', 'humanoid_20.dhf')));
  const start = lite.motors.map((m) => initPoseRaw(m));
  // hello.dmt and the walk motions start from 235/235/512 (right arm) and 788/788/512 (left arm)
  assert.deepEqual(start.slice(0, 6), [235, 235, 512, 789, 789, 512]);
  const hands = (pose) => {
    const mats = solve(lite.parts, (j) => (lite.motors[j] ? rawToDegrees(lite.motors[j], pose[j]) : 0));
    return lite.parts.map((p, i) => [p, mats[i]]).filter(([p]) => p.caption === '손바닥').map(([, mat]) => mat);
  };
  const tpose = hands(lite.motors.map((m) => m.center)); // 0 deg everywhere: arms straight out
  const down = hands(start);
  for (let k = 0; k < 2; k += 1) {
    assert.ok(down[k][13] < tpose[k][13] - 80, 'hand hangs well below the shoulder');
    assert.ok(Math.abs(down[k][12]) < Math.abs(tpose[k][12]) - 80, 'hand is by the body, not out to the side');
  }
});

test('DR-SIM files: every part mesh parses', { skip: !haveDrsim && 'set HOVIS_DRSIM_DIR' }, () => {
  const files = fs.readdirSync(DRSIM).filter((n) => /^\d\d\.dat$/.test(n));
  assert.ok(files.length >= 50);
  for (const f of files) {
    const subs = parseDat(fs.readFileSync(path.join(DRSIM, f)));
    assert.ok(subs.length > 0 && subs.every((s) => s.positions.length % 9 === 0), f);
  }
});

test('every built-in kit is valid and turns into a robot', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { kitRobot } = require('../src/core/kit');
  const { solve } = require('../src/core/design');
  const dir = path.join(__dirname, '..', 'src', 'kits');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 1);
  const ids = new Set();
  for (const f of files) {
    const spec = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    assert.ok(!ids.has(spec.id), `duplicate kit id ${spec.id}`);
    ids.add(spec.id);
    const robot = kitRobot(spec);
    assert.equal(robot.motorCount, spec.dof, f);
    assert.equal(robot.parts.length, robot.partLinks.length, f);
    const mats = solve(robot.parts, () => 30);
    assert.ok(mats.every((m) => m.every(Number.isFinite)), `${f}: kinematics`);
  }
});

test('pose read: the RAM_READ DR-SIM sends, and the servo reply it reads', () => {
  // DR-SIM's robot pose capture: RAM_READ of register 58 (calibrated position), 2 bytes, per servo.
  assert.deepEqual([...drc.readServoPosition(7)], [0xff, 0xff, 0x09, 0x07, 0x04, 0x32, 0xcc, 58, 2]);
  const reply = drc.servoPositionReply(7, 612);
  assert.equal(drc.servoPositionFrom(reply, 7), 612);
  assert.equal(drc.servoPositionFrom(reply, 8), null, 'a reply from another servo does not count');
  // Noise around the reply and the high bits DR-SIM masks off (& 0x1FFF).
  const H = require('../src/core/herkulex');
  const high = H.buildPacket(3, 0x44, [58, 2, 0x00, 0xe2, 0, 0]);
  assert.equal(drc.servoPositionFrom(Buffer.concat([Buffer.from([0x12, 0xff]), high]), 3), 0x0200);
  assert.equal(drc.servoPositionFrom(Buffer.alloc(0), 3), null);
});

test('pose read: the virtual robot answers with where it was last sent', async () => {
  const { VirtualDrc } = require('../src/main/drc-link');
  const v = new VirtualDrc();
  await v.write(drc.moveServos([{ id: 0, position: 300 }, { id: 19, position: 700 }], 200));
  assert.deepEqual(await v.readPositions([0, 19, 5]), [300, 700, null]);
});

test('robot list: a DR-SIM without Fighter lists it as missing, and hides the template robot', () => {
  const os = require('node:os');
  const lib = require('../src/main/library');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drsim-'));
  try {
    fs.mkdirSync(path.join(dir, 'Robot'));
    for (const f of ['humanoid_20.dhf', 'default_robot.dhf']) fs.writeFileSync(path.join(dir, 'Robot', f), '');
    fs.writeFileSync(path.join(dir, '00.dat'), '');
    let hovis = lib.listRobots([dir]).filter((r) => r.family === 'hovis');
    assert.deepEqual(hovis.map((r) => [r.name.split(' (')[0], !!r.missing]), [['HOVIS Lite 20축', false], ['HOVIS Fighter 17축', true]]);
    fs.writeFileSync(path.join(dir, 'Robot', 'hovis_Fighter.dhf'), '');
    hovis = lib.listRobots([dir]).filter((r) => r.family === 'hovis');
    assert.deepEqual(hovis.map((r) => [r.name, !!r.missing]), [['HOVIS Lite 20축', false], ['HOVIS Fighter 17축', false]]);
    assert.equal(lib.listRobots([]).filter((r) => r.family === 'hovis').length, 0, 'no DR-SIM, no placeholder');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
