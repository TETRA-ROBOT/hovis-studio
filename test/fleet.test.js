'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { RosbridgeClient, normalizeUrl } = require('../src/core/rosbridge');
const G = require('../src/core/gridmap');
const { Fleet, plainMap, plainPath, answer } = require('../src/main/fleet');
const { startFakeRosbridge, frame, readFrames } = require('../src/sim/rosbridge-server');
const { startVirtualHovis } = require('../src/sim/virtual-hovis');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 2000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await wait(10);
  }
  assert.fail('timed out');
}

test('addresses become rosbridge URLs on port 9090 unless one is given', () => {
  assert.equal(normalizeUrl('192.168.0.10'), 'ws://192.168.0.10:9090');
  assert.equal(normalizeUrl(' robot.local:9091 '), 'ws://robot.local:9091');
  assert.equal(normalizeUrl('ws://10.0.0.2:9090/'), 'ws://10.0.0.2:9090');
  assert.equal(normalizeUrl('localhost'), 'ws://localhost:9090');
  assert.throws(() => normalizeUrl(''), { code: 'bad_address' });
  assert.throws(() => normalizeUrl('ws://'), { code: 'bad_address' });
});

test('fake server frames round-trip, long ones too', () => {
  for (const n of [5, 300, 70000]) {
    const text = 'x'.repeat(n);
    const { frames, rest } = readFrames(Buffer.concat([frame(text), Buffer.from([0x81])]));
    assert.equal(frames.length, 1);
    assert.equal(frames[0].data.toString(), text);
    assert.equal(rest.length, 1);
  }
});

test('rosbridge client: subscribe, publish, services, failures and timeouts', async (t) => {
  const server = await startFakeRosbridge();
  t.after(() => server.close());
  const client = new RosbridgeClient(server.url, { serviceTimeoutMs: 200 });
  await client.connect();
  assert.ok(client.open);

  const got = [];
  const sub = client.subscribe('/hovis/status', 'herkulex_buddy_interfaces/msg/HovisStatus', (m) => got.push(m), { throttleMs: 200 });
  await until(() => server.subscribed('/hovis/status'));
  const op = server.received.find((m) => m.op === 'subscribe');
  assert.equal(op.throttle_rate, 200);
  assert.equal(op.type, 'herkulex_buddy_interfaces/msg/HovisStatus');
  server.publish('/hovis/status', { x: 1.5 });
  server.publish('/other', { x: 9 });
  await until(() => got.length === 1);
  assert.deepEqual(got, [{ x: 1.5 }]);

  client.publish('/cmd_vel', 'geometry_msgs/msg/Twist', { linear: { x: 0.1 } });
  client.publish('/cmd_vel', 'geometry_msgs/msg/Twist', { linear: { x: 0.2 } });
  await until(() => server.published.length === 2);
  assert.equal(server.received.filter((m) => m.op === 'advertise').length, 1);

  server.services.set('/hovis/stop', () => ({ success: true, message: 'stopped' }));
  assert.deepEqual(await client.callService('/hovis/stop', 'std_srvs/srv/Trigger'), { success: true, message: 'stopped' });
  await assert.rejects(client.callService('/nope', 'std_srvs/srv/Trigger'), { code: 'ros_service_failed' });
  server.services.set('/slow', () => new Promise(() => undefined));
  await assert.rejects(client.callService('/slow', 'std_srvs/srv/Trigger'), { code: 'ros_timeout' });

  client.unsubscribe(sub);
  await until(() => !server.subscribed('/hovis/status'));
  client.close();
  assert.equal(client.open, false);
  assert.throws(() => client.publish('/cmd_vel', 'x', {}), { code: 'ros_not_connected' });
});

test('rosbridge client: a robot that is not there fails quickly', async () => {
  const server = await startFakeRosbridge();
  const url = server.url;
  await server.close();
  const client = new RosbridgeClient(url, { connectTimeoutMs: 1000 });
  await assert.rejects(client.connect(), { code: 'ros_unreachable' });
});

test('fleet: add, connect, stream status, drive, call services, reconnect, remove', async (t) => {
  const server = await startFakeRosbridge();
  t.after(() => server.close());
  const events = [];
  let saved = [];
  const fleet = new Fleet((event, payload) => events.push({ event, ...payload }), { load: () => [], save: (r) => { saved = r; } });
  t.after(() => fleet.disconnectAll());

  const robot = fleet.add({ name: '', model: 'fighter', address: `127.0.0.1:${server.port}` });
  assert.equal(robot.name, 'Fighter 1호');
  assert.equal(robot.address, server.url);
  assert.deepEqual(saved.map((r) => r.id), [robot.id]);
  assert.throws(() => fleet.drive(robot.id, 0.1, 0, 0), { code: 'ros_not_connected' });

  assert.equal((await fleet.connect(robot.id)).state, 'on');
  await until(() => server.subscribed('/hovis/status'));
  assert.equal(server.subscribed('/map'), false); // only the robot on screen gets map and scan
  fleet.watch(robot.id);
  await until(() => server.subscribed('/map') && server.subscribed('/scan'));
  server.publish('/hovis/status', { battery_percent: 80 });
  server.publish('/map', { info: { width: 2, height: 1, resolution: 0.1, origin: { position: { x: -1, y: 2 } } }, data: [0, 100] });
  await until(() => events.some((e) => e.kind === 'map'));
  assert.deepEqual(events.find((e) => e.kind === 'status').data, { battery_percent: 80 });
  assert.deepEqual(events.find((e) => e.kind === 'map').data, { width: 2, height: 1, resolution: 0.1, origin: { x: -1, y: 2 }, data: [0, 100] });

  fleet.drive(robot.id, 5, -0.05, -9);
  await until(() => server.published.length === 1);
  assert.deepEqual(server.published[0], { topic: '/cmd_vel', msg: { linear: { x: 0.3, y: -0.05, z: 0 }, angular: { x: 0, y: 0, z: -1.5 } } });

  server.services.set('/hovis/motion', (a) => ({ ok: true, message: `motion ${a.number} ${a.ready_only}` }));
  server.services.set('/hovis/mapping', (a) => ({ success: true, message: `mapping ${a.data}` }));
  server.services.set('/hovis/save_map', (a) => ({ ok: true, message: 'saved', path: `/m/${a.name}.yaml`, maps: [a.name] }));
  server.services.set('/hovis/stop', () => ({ success: true, message: 'stop' }));
  assert.deepEqual(await fleet.motion(robot.id, 12, true), { ok: true, message: 'motion 12 true' });
  await assert.rejects(fleet.motion(robot.id, 200), { code: 'bad_motion' });
  assert.deepEqual(await fleet.mapping(robot.id, true), { ok: true, message: 'mapping true' });
  assert.deepEqual(await fleet.saveMap(robot.id, '거실'), { ok: true, message: 'saved', path: '/m/거실.yaml', maps: ['거실'] });
  assert.deepEqual(await fleet.stop(robot.id), { ok: true, message: 'stop' });
  assert.deepEqual(server.published.at(-1).msg.linear, { x: 0, y: 0, z: 0 }); // stop also zeroes /cmd_vel

  // the link drops: the fleet tries again and subscribes again, map included
  server.dropClients();
  await until(() => events.some((e) => e.kind === 'conn' && e.data.state === 'retry'));
  await until(() => fleet.list()[0].state === 'on', 6000);
  await until(() => server.subscribed('/hovis/status') && server.subscribed('/map'));

  fleet.remove(robot.id);
  assert.deepEqual(fleet.list(), []);
  assert.deepEqual(saved, []);
});

/** True when nobody listens at a practice robot's address any more. */
async function switchedOff(url) {
  const client = new RosbridgeClient(url, { connectTimeoutMs: 1000 });
  const gone = await client.connect().then(() => false, (e) => e.code === 'ros_unreachable');
  client.close();
  return gone;
}

test('fleet: a practice robot is listed and connected like a real one, but never saved', async (t) => {
  const events = [];
  const saved = [];
  const fleet = new Fleet((event, payload) => events.push({ event, ...payload }), { load: () => [], save: (r) => saved.push(r.map((x) => x.name)) });
  t.after(() => fleet.disconnectAll());
  assert.deepEqual(fleet.list(), []); // nothing is there and nothing connects before somebody asks

  const [robot, same] = await Promise.all([fleet.practice('lite'), fleet.practice('lite')]);
  assert.equal(robot.id, same.id);
  assert.equal((await fleet.practice()).id, robot.id);
  assert.equal(fleet.list().length, 1);
  assert.deepEqual({ ...fleet.list()[0], address: '' }, { id: 'practice-lite', name: '연습용 HOVIS Lite', model: 'lite', address: '', practice: true, state: 'on', error: '' });
  const { address } = fleet.list()[0];
  assert.match(address, /^ws:\/\/127\.0\.0\.1:\d+$/);
  await until(() => events.some((e) => e.kind === 'status' && e.data.simulated));
  assert.equal((await fleet.stop(robot.id)).ok, true);

  // a second model is another robot; a real one next to them is the only one that is saved
  const fighter = await fleet.practice('fighter');
  assert.equal(fighter.model, 'fighter');
  assert.deepEqual(saved, []);
  fleet.add({ model: 'lite', address: '127.0.0.1:1' });
  assert.deepEqual(saved, [['Lite 1호']]);

  // disconnect keeps it in the list and switched on, so its maps are still there afterwards
  await fleet.mapping(robot.id, true);
  await fleet.saveMap(robot.id, '거실');
  fleet.disconnect(robot.id);
  assert.equal(fleet.list()[0].state, 'off');
  assert.throws(() => fleet.drive(robot.id, 0.1, 0, 0), { code: 'ros_not_connected' });
  assert.equal((await fleet.connect(robot.id)).state, 'on');
  assert.equal(fleet.list()[0].address, address);
  assert.equal((await fleet.navigation(robot.id, '거실')).ok, true);

  // remove switches it off, and practising again starts a new one
  await fleet.remove(robot.id);
  assert.deepEqual(saved, [['Lite 1호']]);
  assert.equal(await switchedOff(address), true);
  assert.equal(fleet.list().some((r) => r.id === robot.id), false);
  await fleet.practice('lite');
  assert.equal((await fleet.navigation(robot.id, '거실')).ok, false);

  const urls = fleet.list().filter((r) => r.practice).map((r) => r.address);
  assert.equal(urls.length, 2);
  await fleet.disconnectAll();
  for (const url of urls) assert.equal(await switchedOff(url), true);
  assert.equal((await fleet.connect(robot.id)).state, 'on'); // and it can be switched on again
});

test('fleet: a practice robot taken away while it starts leaves no server behind', async () => {
  const hovis = [];
  const startHovis = async (opts) => {
    const h = await startVirtualHovis(opts);
    hovis.push(h);
    return h;
  };
  const fleet = new Fleet(() => undefined, { load: () => [], save: () => undefined }, { startHovis });
  const removed = fleet.practice('lite');
  await fleet.remove('practice-lite');
  await removed;
  const closing = fleet.practice('fighter');
  await fleet.disconnectAll();
  await closing;
  assert.equal(hovis.length, 2);
  for (const h of hovis) assert.equal(await switchedOff(h.url), true);
  assert.deepEqual(fleet.list().map((r) => [r.id, r.state]), [['practice-fighter', 'off']]);
});

test('fleet: nav2 goals, walk calibration and servo calibration go to the robot', async (t) => {
  const server = await startFakeRosbridge();
  t.after(() => server.close());
  const events = [];
  const fleet = new Fleet((event, payload) => events.push({ event, ...payload }), { load: () => [], save: () => undefined });
  t.after(() => fleet.disconnectAll());
  const robot = fleet.add({ model: 'lite', address: `127.0.0.1:${server.port}` });
  await fleet.connect(robot.id);
  fleet.watch(robot.id);
  await until(() => server.subscribed('/plan'));

  const calls = [];
  for (const name of ['navigation', 'goto', 'set_pose', 'walk_steps', 'set_walk']) {
    server.services.set(`/hovis/${name}`, (a) => {
      calls.push([name, a]);
      return { ok: true, message: name };
    });
  }
  server.services.set('/hovis/cancel_goal', () => ({ success: false, message: 'nothing' }));
  assert.deepEqual(await fleet.navigation(robot.id, '거실'), { ok: true, message: 'navigation' });
  assert.deepEqual(await fleet.goto(robot.id, '1.5', -2, 0.5), { ok: true, message: 'goto' });
  await assert.rejects(fleet.goto(robot.id, NaN, 0, 0), { code: 'bad_pose' });
  assert.deepEqual(await fleet.cancelGoal(robot.id), { ok: false, message: 'nothing' });
  await fleet.setPose(robot.id, 0, 0, Math.PI);
  await fleet.walkSteps(robot.id, 'forward', 10);
  await assert.rejects(fleet.walkSteps(robot.id, 'moonwalk', 3), { code: 'bad_walk' });
  await assert.rejects(fleet.walkSteps(robot.id, 'forward', 0), { code: 'bad_count' });
  await fleet.setWalk(robot.id, { walk: 'turn_left', motion: '3', dx: 0, dy: 0, turn: 13.2, seconds: 1.25 });
  await assert.rejects(fleet.setWalk(robot.id, { walk: 'forward', motion: 1, dx: 0.05, dy: 0, turn: 0, seconds: 0 }), { code: 'bad_walk' });
  assert.deepEqual(calls, [
    ['navigation', { name: '거실' }],
    ['goto', { x: 1.5, y: -2, yaw: 0.5 }],
    ['set_pose', { x: 0, y: 0, yaw: Math.PI }],
    ['walk_steps', { walk: 'forward', count: 10 }],
    ['set_walk', { setting: { walk: 'turn_left', motion: 3, dx: 0, dy: 0, turn: 13.2, seconds: 1.25 } }],
  ]);

  server.services.set('/hovis/calibrate_servos', (a) => ({
    ok: false, message: `apply ${a.apply}`, ids: a.ids, models: ['DRS-0101', ''], positions: [a.targets[0], -1],
    differences: [6, 0], done: [true, false], errors: ['', 'no answer'],
  }));
  assert.deepEqual(await fleet.calibrateServos(robot.id, { ids: [3, 4], targets: [511.6, 600], apply: true, clear: false }), {
    ok: false, message: 'apply true', servos: [
      { id: 3, model: 'DRS-0101', position: 512, diff: 6, done: true, error: '' },
      { id: 4, model: '', position: -1, diff: 0, done: false, error: 'no answer' },
    ],
  });

  server.publish('/plan', { poses: [{ pose: { position: { x: 1, y: 2 } } }] });
  await until(() => events.some((e) => e.kind === 'plan'));
  assert.deepEqual(events.find((e) => e.kind === 'plan').data, [[1, 2]]);
});

test('nav2 paths are thinned but keep their end', () => {
  const at = (/** @type {number} */ i) => ({ pose: { position: { x: i, y: -i } } });
  const path = plainPath({ poses: Array.from({ length: 1000 }, (_, i) => at(i)) });
  assert.ok(path.length <= 301);
  assert.deepEqual(path[0], [0, -0]);
  assert.deepEqual(path.at(-1), [999, -999]);
  assert.deepEqual(plainPath({}), []);
});

test('fleet keeps robots from settings and answers for unknown ones', () => {
  const fleet = new Fleet(() => undefined, { load: () => [{ id: 'a', name: 'A', model: 'lite', address: 'ws://x:9090' }, { bad: 1 }], save: () => undefined });
  assert.deepEqual(fleet.list(), [{ id: 'a', name: 'A', model: 'lite', address: 'ws://x:9090', state: 'off', error: '' }]);
  assert.throws(() => fleet.get('zz'), { code: 'unknown_robot' });
  assert.deepEqual(answer({ success: false, message: 'm' }), { ok: false, message: 'm' });
  assert.deepEqual(plainMap({}).origin, { x: 0, y: 0 });
});

test('grid map: rows flip so +y is up, and world <-> pixel agree', () => {
  // 2x2: bottom row [unknown, free], top row [occupied, half]
  const rgba = G.gridToRgba(2, 2, [-1, 0, 100, 50]);
  const px = (i) => [...rgba.slice(i * 4, i * 4 + 3)];
  assert.deepEqual(px(0), G.COLORS.occupied);
  assert.deepEqual(px(2), G.COLORS.unknown);
  assert.deepEqual(px(3), G.COLORS.free);
  const mid = px(1);
  assert.ok(mid[0] < 255 && mid[0] > G.COLORS.occupied[0]);

  const info = { width: 100, height: 50, resolution: 0.05, origin: { x: -1, y: -2 } };
  assert.deepEqual(G.worldToPixel(info, -1, -2), [0, 50]);
  const [c, r] = G.worldToPixel(info, 0.5, 0.25);
  const [x, y] = G.pixelToWorld(info, c, r);
  assert.ok(Math.abs(x - 0.5) < 1e-9 && Math.abs(y - 0.25) < 1e-9);
});

test('grid map: laser hits land around the robot, misses are skipped', () => {
  const scan = { angle_min: -Math.PI, angle_increment: Math.PI / 2, range_min: 0.1, range_max: 8, ranges: [1, null, 2, 50] };
  const hits = G.scanToWorld(scan, { x: 1, y: 1, yaw: Math.PI / 2 });
  // beam 0 points behind (-pi) and beam 2 ahead; the robot faces +y
  assert.equal(hits.length, 2);
  assert.ok(Math.abs(hits[0][0] - 1) < 1e-9 && Math.abs(hits[0][1] - 0) < 1e-9);
  assert.ok(Math.abs(hits[1][0] - 1) < 1e-9 && Math.abs(hits[1][1] - 3) < 1e-9);
  assert.ok(Math.abs(G.yawOf({ x: 0, y: 0, z: Math.sin(0.4), w: Math.cos(0.4) }) - 0.8) < 1e-9);
});
