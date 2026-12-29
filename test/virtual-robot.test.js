'use strict';
// The virtual robot by itself. Its time only passes in step(), so every number here is exact.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { parseRobot, jointAngle } = require('../src/core/robot-def');
const { toRadians, toDegrees } = require('../src/core/robot-ros');
const { RosbridgeClient } = require('../src/core/rosbridge');
const { VirtualRobot, startVirtualRobot } = require('../src/sim/virtual-robot');
const { startFakeRosbridge } = require('../src/sim/rosbridge-server');

const duck = parseRobot(fs.readFileSync(path.join(__dirname, 'fixtures/robots/duck/robot.yaml'), 'utf8'));
const NEUTRAL = { neck: 0, left_hip: 0, left_ankle: 5, right_hip: 0, right_ankle: 5 }; // ankles cannot be 0

/** Joint angles in degrees. */
const angles = (r) => { const s = r.jointState(); return Object.fromEntries(s.name.map((n, i) => [n, Math.round(toDegrees(s.position[i]) * 1000) / 1000 + 0])); };
const go = (r, deg, seconds = 1) => r.move({ names: Object.keys(deg), positions: Object.values(deg).map(toRadians), seconds });
const servos = (r, joint) => r.status().servos.filter((s) => s.joint === joint);

test('joints ease to the target in the given time, with a gentle start and stop', () => {
  const r = new VirtualRobot(duck);
  assert.deepEqual(angles(r), NEUTRAL);
  assert.equal(go(r, { neck: 40, left_hip: -20 }, 2).ok, true);
  const way = [0];
  for (let i = 0; i < 20; i += 1) {
    assert.equal(r.status().moving, true);
    r.step(100);
    way.push(angles(r).neck);
  }
  assert.deepEqual(angles(r), { ...NEUTRAL, neck: 40, left_hip: -20 });
  assert.equal(r.status().moving, false);
  const steps = way.slice(1).map((v, i) => v - way[i]);
  assert.ok(steps.every((s) => s > 0), 'never back');
  assert.ok(steps[0] < steps[9] / 5 && steps[19] < steps[10] / 5, `gentle ends: ${steps}`);
  assert.ok(Math.abs(way[10] - 20) < 0.01, 'half the way in half the time');
});

test('the same steps give the same numbers', () => {
  const run = () => {
    const r = new VirtualRobot(duck);
    go(r, { neck: 40 }, 3);
    for (let i = 0; i < 50; i += 1) r.step(37);
    return r.status();
  };
  assert.deepEqual(run(), run());
});

test('a new target while moving goes on from where the joint is; stop freezes everything', () => {
  const r = new VirtualRobot(duck);
  go(r, { neck: 40, left_hip: 40 }, 1);
  r.step(500);
  go(r, { neck: -40 }, 1);
  r.step(1);
  assert.ok(Math.abs(angles(r).neck - 20) < 0.1, 'no jump');
  assert.equal(r.stop().ok, true);
  const here = angles(r);
  r.step(5000);
  assert.deepEqual(angles(r), here);
  assert.equal(r.status().moving, false);
  assert.equal(r.stop().ok, true, 'twice is fine');
});

test('a slider that is dragged: many targets in a row do not hold the joint back or push it too far', () => {
  const r = new VirtualRobot(duck);
  let at = 0;
  for (let i = 1; i <= 20; i += 1) { // what the page does: every 90 ms, at 75° a second
    const goal = Math.min(45, i * 5);
    go(r, { left_hip: goal }, Math.max(0.15, (goal - at) / 75));
    for (let k = 0; k < 9; k += 1) {
      r.step(10);
      const now = angles(r).left_hip;
      assert.ok(now >= at && now <= goal + 1e-3, `${now} after ${at}, going to ${goal}`);
      at = now;
    }
    if (i === 9) assert.ok(at > 25, `far behind: ${at}`);
  }
  assert.equal(at, 45);
  go(r, { left_hip: -45 }, 0.2);
  r.step(100);
  go(r, { left_hip: angles(r).left_hip - 1 }, 3); // very fast, then a short way with much time
  for (let i = 0; i < 300; i += 1) { r.step(10); assert.ok(angles(r).left_hip >= -1.001); }
  assert.ok(Math.abs(angles(r).left_hip + 1) < 0.001);
});

test('a relaxed joint holds still, refuses to move, and takes the whole command with it', () => {
  const r = new VirtualRobot(duck);
  go(r, { neck: 40, left_hip: 40 }, 1);
  r.step(500);
  assert.equal(r.torque(['neck'], false).ok, true);
  r.step(1000);
  assert.deepEqual(angles(r), { ...NEUTRAL, neck: 20, left_hip: 40 }, 'the relaxed one stopped, the other went on');
  assert.equal(r.status().torque, false);
  assert.deepEqual(servos(r, 'neck').map((s) => s.strong), [false]);
  const answer = go(r, { neck: 0, left_hip: 0 });
  assert.equal(answer.ok, false);
  assert.match(answer.message, /목.*힘주기/);
  r.step(1000);
  assert.equal(angles(r).left_hip, 40);
  r.torque([], false);
  assert.ok(r.status().servos.every((s) => !s.strong));
  r.torque([], true);
  assert.equal(r.status().torque, true);
  assert.equal(go(r, { neck: 0 }).ok, true);
  assert.match(r.torque(['wing'], true).message, /"wing"/);
});

test('a command that breaks a rule moves nothing and says why', () => {
  const r = new VirtualRobot(duck);
  const bad = [
    [{ names: ['left_hip', 'neck'], positions: [0.1, toRadians(60.1)], seconds: 1 }, /목.*-60° ~ 60°.*60\.1°/],
    [{ names: ['left_hip', 'left_ankle'], positions: [0.1, 0], seconds: 1 }, /왼쪽 발목.*5° ~ 40°/],
    [{ names: ['left_hip', 'wing'], positions: [0.1, 0], seconds: 1 }, /"wing"/],
    [{ names: ['left_hip', '__proto__'], positions: [0.1, 0], seconds: 1 }, /"__proto__"/],
    [{ names: ['left_hip', 'neck'], positions: [0.1, null], seconds: 1 }, /목.*숫자/], // NaN is null in JSON
    [{ names: ['left_hip', 'neck'], positions: [0.1], seconds: 1 }, /개수/],
    [{ names: ['neck', 'neck'], positions: [0.1, 0.2], seconds: 1 }, /두 번/],
    [{ names: ['neck'], positions: [0.1], seconds: 0 }, /시간/],
    [{ names: ['neck'], positions: [0.1] }, /시간/],
    [{ names: [], positions: [], seconds: 1 }, /개수/],
    [{}, /개수/],
    [undefined, /개수/],
  ];
  for (const [request, says] of bad) {
    const { ok, message } = r.move(request);
    assert.equal(ok, false, message);
    assert.match(message, says);
  }
  r.step(5000);
  assert.deepEqual(angles(r), NEUTRAL);
  assert.equal(go(r, { neck: 60, left_ankle: 40 }).ok, true, 'the edges are allowed');
});

test('both servos of a two-servo joint follow it with mirrored counts and hardly differ', () => {
  const r = new VirtualRobot(duck);
  const def = duck.joints.find((j) => j.name === 'left_hip');
  for (let deg = -45; deg <= 45; deg += 2.5) {
    go(r, { left_hip: deg }, 0.1);
    r.step(100);
    const two = servos(r, 'left_hip');
    assert.deepEqual(two.map((s) => s.name), ['L1a', 'L1b']);
    const [a, b] = two.map((s, i) => s.position - def.servos[i].zero);
    assert.ok(Math.abs(a + b) <= 4 && (Math.abs(deg) < 1 || Math.sign(a) === -Math.sign(b)), `${deg}°: ${a} and ${b} counts`);
    two.forEach((s, i) => {
      assert.ok(Math.abs(s.angle - jointAngle(def.servos[i], s.position)) < 0.001);
      assert.ok(Math.abs(s.angle - deg) < 0.4);
    });
    assert.ok(Math.abs(two[0].angle - two[1].angle) < 0.4);
  }
  // small servos count in steps of 0.325°: the pair must still stay below 0.4°
  const small = structuredClone(duck);
  small.joints[1].servos.forEach((s) => Object.assign(s, { model: 'DRS-0201', zero: 512 }));
  const q = new VirtualRobot(small);
  for (let deg = -45; deg <= 45; deg += 0.05) {
    go(q, { left_hip: deg }, 0.1);
    q.step(100);
    const [a, b] = servos(q, 'left_hip');
    assert.ok(Math.abs(a.angle - b.angle) < 0.4, `${deg}: ${a.angle} ${b.angle}`);
  }
});

test('status has the fields of the proposal; an undecided id is -1; voltage and heat change slowly', () => {
  const def = structuredClone(duck);
  def.joints[0].servos[0].id = null;
  const r = new VirtualRobot(def);
  const st = r.status();
  assert.deepEqual(Object.keys(st).sort(), ['battery_voltage', 'connected', 'message', 'moving', 'name', 'robot', 'servos', 'simulated', 'torque']);
  assert.deepEqual(Object.keys(st.servos[0]).sort(), ['angle', 'heat_percent', 'id', 'joint', 'model', 'name', 'online', 'position',
    'problem_texts', 'problems', 'strong', 'voltage']);
  assert.deepEqual([st.robot, st.name, st.connected, st.simulated], ['duck', '뒤뚱 오리', true, true]);
  assert.equal(st.servos.length, 7);
  assert.deepEqual(st.servos.map((s) => s.id), [-1, 2, 3, 4, 2, 3, 4]);
  let before = st;
  for (let i = 0; i < 600; i += 1) {
    if (i % 2 === 0) go(r, { neck: i % 4 ? 50 : -50 }, 2);
    r.step(1000);
    const now = r.status();
    assert.ok(Math.abs(now.battery_voltage - before.battery_voltage) < 0.5 && now.battery_voltage > 10);
    now.servos.forEach((s, k) => assert.ok(Number.isInteger(s.heat_percent) && Math.abs(s.heat_percent - before.servos[k].heat_percent) <= 1 && s.heat_percent < 60));
    before = now;
  }
  assert.ok(before.servos[0].heat_percent > before.servos[3].heat_percent && before.servos[3].heat_percent > st.servos[3].heat_percent, 'work makes warm');
});

test('behind rosbridge: joints at 10 Hz or more, status, services; closing twice leaves nothing', async (t) => {
  const robot = await startVirtualRobot(duck);
  const client = new RosbridgeClient(robot.url);
  t.after(async () => { client.close(); await robot.close(); });
  await client.connect();
  const heard = { joints: 0, status: 0 };
  client.subscribe('/joint_states', 'sensor_msgs/msg/JointState', () => { heard.joints += 1; });
  client.subscribe('/robot/status', 'hovis_buddy_interfaces/msg/RobotStatus', () => { heard.status += 1; });
  const call = (name, args) => client.callService(`/robot/${name}`, 'x', args);
  assert.equal((await call('move_joints', { names: ['neck'], positions: [0.5], seconds: 0.2 })).ok, true);
  assert.equal((await call('move_joints', 5)).ok, false, 'nonsense gets an answer');
  await new Promise((r) => setTimeout(r, 1000));
  assert.ok(Math.abs(robot.robot.jointState().position[0] - 0.5) < 1e-9);
  assert.ok(heard.joints >= 10 && heard.joints <= 21, `${heard.joints} joint states in a second`);
  assert.ok(heard.status >= 3 && heard.status <= 6, `${heard.status} status in a second`);
  assert.equal((await call('torque', { names: [], on: false })).ok, true);
  assert.equal(robot.robot.status().torque, false);
  assert.deepEqual(await call('stop', {}), { success: true, message: '멈췄어요.' });
  await robot.close();
  await robot.close();
  await assert.rejects(new RosbridgeClient(robot.url).connect(), { code: 'ros_unreachable' });
});

/** Runs scripts/fake-robot.js until it ends or `enough` says so. */
function script(t, args, enough = () => false) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(__dirname, '../scripts/fake-robot.js'), ...args]);
    t.after(() => child.kill());
    let out = '';
    const more = (d) => { out += d; if (enough(out)) child.kill(); };
    child.stdout.setEncoding('utf8').on('data', more);
    child.stderr.setEncoding('utf8').on('data', more);
    child.on('close', (code) => resolve({ code, out }));
  });
}

test('a web page that finds the port cannot connect, and long messages are not kept', async (t) => {
  const server = await startFakeRosbridge(); // what every virtual robot stands behind
  t.after(() => server.close());
  /** What a WebSocket gets for an answer to its hello. */
  const hello = (headers) => new Promise((resolve) => {
    const socket = net.connect(server.port, '127.0.0.1');
    let text = '';
    socket.on('data', (d) => { text += d; socket.destroy(); });
    socket.on('close', () => resolve(text.split('\r\n')[0]));
    socket.write(['GET / HTTP/1.1', 'Host: 127.0.0.1', 'Upgrade: websocket', 'Connection: Upgrade', 'Sec-WebSocket-Version: 13',
      'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==', ...headers, '', ''].join('\r\n'));
  });
  assert.equal(await hello([]), 'HTTP/1.1 101 Switching Protocols');
  for (const page of ['https://example.com', 'http://localhost:4273', 'null']) assert.equal(await hello([`Origin: ${page}`]), '', page);

  const client = new RosbridgeClient(server.url);
  t.after(() => client.close());
  await client.connect();
  client.publish('/note', 'std_msgs/String', { data: 'short' });
  client.publish('/note', 'std_msgs/String', { data: 'x'.repeat(100000) });
  client.publish('/note', 'std_msgs/String', { data: 'last' });
  while (!server.published.some((p) => p.msg.data === 'last')) await new Promise((r) => { setTimeout(r, 5); });
  assert.deepEqual([server.published.map((p) => p.msg.data), server.received.length], [['short', 'last'], 3], 'advertise and the two short ones');
});

test('a program that subscribes without ids gets every topic it asked for, until it takes one back', async (t) => {
  const server = await startFakeRosbridge();
  t.after(() => server.close());
  const socket = new WebSocket(server.url);
  t.after(() => socket.close());
  await new Promise((r) => { socket.onopen = r; });
  const got = [];
  socket.onmessage = (m) => got.push(JSON.parse(m.data).topic);
  const say = (op, topic) => socket.send(JSON.stringify({ op, topic }));
  const until = async (fine) => { while (!fine()) await new Promise((r) => { setTimeout(r, 5); }); };
  say('subscribe', '/joint_states');
  say('subscribe', '/robot/status');
  await until(() => server.subscribed('/robot/status'));
  for (const topic of ['/joint_states', '/robot/status']) server.publish(topic, {});
  await until(() => got.length === 2);
  say('unsubscribe', '/robot/status');
  await until(() => !server.subscribed('/robot/status'));
  for (const topic of ['/robot/status', '/joint_states']) server.publish(topic, {});
  await until(() => got.length === 3);
  assert.deepEqual(got, ['/joint_states', '/robot/status', '/joint_states']);
});

test('scripts/fake-robot.js: starts on this computer only, and explains what is wrong', async (t) => {
  const started = await script(t, ['arm_s', '0'], (o) => /앱에서:.*\n/.test(o));
  assert.match(started.out, /Arm S.*127\.0\.0\.1:\d+/);
  const wrong = await script(t, ['goose', '0']);
  assert.equal(wrong.code, 1);
  assert.match(wrong.out, /"goose".*arm_s/);
  const busy = net.createServer();
  await new Promise((r) => { busy.listen(0, '127.0.0.1', r); });
  t.after(() => busy.close());
  const taken = await script(t, ['arm_s', String(busy.address().port)]);
  assert.equal(taken.code, 1);
  assert.match(taken.out, /다른 프로그램이 쓰고 있어요/);
  assert.doesNotMatch(taken.out, /at .*\.js:/, 'no stack trace');
  for (const args of [['arm_s', 'abc'], ['arm_s', '99999'], ['--hots', 'x'], ['--host']]) assert.equal((await script(t, args)).code, 1, args.join(' '));
});
