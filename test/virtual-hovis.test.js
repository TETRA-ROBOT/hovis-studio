'use strict';
// The virtual HOVIS: first the robot itself, whose time only passes in step(), then behind its rosbridge
// address, asked the way the 관제 tab asks. There its time runs 20 to 40 times faster than the clock.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { RosbridgeClient } = require('../src/core/rosbridge');
const { startVirtualHovis, VirtualHovis } = require('../src/sim/virtual-hovis');

const STEP = 0.06 * 0.85; // m a Lite really walks with one step: 85% of its setting
const TURN = 15 * 0.85; // degrees

async function until(fn, what, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail(`timed out: ${what}`);
}

/** A virtual robot and a visitor who hears everything it says; `now` holds the newest message of each topic. */
async function visit(t, opts = {}) {
  const hovis = await startVirtualHovis({ speed: 40, ...opts });
  const client = new RosbridgeClient(hovis.url);
  t.after(async () => {
    client.close();
    await hovis.close();
  });
  await client.connect();
  /** @type {any} */
  const now = { said: [] };
  client.subscribe('/hovis/status', 'herkulex_buddy_interfaces/msg/HovisStatus', (m) => { now.status = m; });
  client.subscribe('/hovis/reply', 'std_msgs/msg/String', (m) => { now.said.push(m.data); });
  client.subscribe('/scan', 'sensor_msgs/msg/LaserScan', (m) => { now.scan = m; });
  client.subscribe('/map', 'nav_msgs/msg/OccupancyGrid', (m) => { now.map = m; });
  client.subscribe('/plan', 'nav_msgs/msg/Path', (m) => { now.plan = m; });
  const call = (name, args = {}) => client.callService(`/hovis/${name}`, 'test', args);
  /** Holds a walking button down, the way the page does; returns what lets it go. */
  const hold = (vx, vy, wz) => {
    const send = () => client.publish('/cmd_vel', 'geometry_msgs/msg/Twist', { linear: { x: vx, y: vy, z: 0 }, angular: { x: 0, y: 0, z: wz } });
    send();
    const timer = setInterval(send, 100);
    t.after(() => clearInterval(timer));
    return () => clearInterval(timer);
  };
  /** The next status sent from now on that looks like this. */
  const status = async (fits, what) => {
    now.status = null;
    await until(() => now.status && fits(now.status), what);
    return now.status;
  };
  return { hovis, now, call, hold, status };
}

const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} should be ${b} ± ${by}`);
/** What the map says about a place: -1 not seen, 0 free, 100 wall. */
const mapAt = ({ info, data }, x, y) => {
  const { position } = info.origin;
  return data[Math.floor((y - position.y) / info.resolution) * info.width + Math.floor((x - position.x) / info.resolution)];
};

test('messages have exactly the fields of the herkulex_buddy interfaces', () => {
  const hovis = new VirtualHovis();
  const st = hovis.status();
  assert.deepEqual(Object.keys(st).sort(), ['stamp', 'robot', 'name', 'connected', 'simulated', 'mode', 'walk', 'playing_motion', 'mapping',
    'torque', 'battery_voltage', 'battery_percent', 'pose_frame', 'x', 'y', 'yaw', 'steps', 'maps', 'navigating', 'nav_map', 'goal_state',
    'goal_x', 'goal_y', 'goal_yaw', 'goal_distance', 'calibrating', 'measured_seconds', 'walks', 'message', 'servos'].sort());
  for (const s of st.servos) {
    assert.deepEqual(Object.keys(s).sort(), ['id', 'name', 'model', 'online', 'angle', 'position', 'voltage', 'heat_percent', 'effort', 'strong',
      'moving', 'mood', 'problems', 'problem_texts'].sort());
  }
  assert.deepEqual(st.walks.map((w) => w.walk), ['forward', 'backward', 'turn_left', 'turn_right', 'side_left', 'side_right']);
  for (const w of st.walks) assert.deepEqual(Object.keys(w).sort(), ['walk', 'motion', 'dx', 'dy', 'turn', 'seconds'].sort());
  assert.deepEqual(Object.keys(hovis.calibrate({ ids: [3] })).sort(), ['ok', 'message', 'ids', 'models', 'positions', 'differences', 'done', 'errors'].sort());
});

test('a step is as long at any speed of the clock, and walls stop it', () => {
  for (const tick of [35, 50, 400, 5000]) {
    const hovis = new VirtualHovis();
    hovis.walkSteps('forward', 5);
    while (hovis.job) hovis.step(tick);
    near(hovis.pose().x, 5 * STEP, 1e-9);
    hovis.walkSteps('turn_left', 4);
    while (hovis.job) hovis.step(tick);
    near((hovis.pose().yaw * 180) / Math.PI, 4 * TURN, 1e-9);
    assert.equal(hovis.steps, 9);
  }
  const hovis = new VirtualHovis();
  hovis.drive(-0.1, 0, 0);
  hovis.step(60000);
  near(hovis.pose().x, -0.6 + 0.12, 0.01); // the left wall is 0.6 m behind the start
  hovis.drive(0.1, 0, 0);
  hovis.step(6000);
  assert.ok(hovis.pose().x > -0.4, 'it walks away from the wall again');
});

test('a goal ends: reached, blocked, called off or driven over', () => {
  const hovis = new VirtualHovis();
  const until = (state) => {
    for (let ms = 0; ms < 600000 && hovis.goal.state === 'moving'; ms += 50) hovis.step(50);
    assert.equal(hovis.goal.state, state);
  };
  assert.equal(hovis.goTo({ x: 1, y: 0, yaw: 0 }).ok, false); // finding the way is off
  hovis.setMapping(true);
  assert.equal(hovis.goTo({ x: 0.6, y: 1.8, yaw: Math.PI / 2 }).ok, true);
  until('reached');
  const { x, y, yaw } = hovis.pose();
  assert.ok(Math.hypot(x - 0.6, y - 1.8) <= 0.12 && Math.abs(yaw - Math.PI / 2) <= 0.35);

  hovis.goTo({ x: 3.4, y: 0, yaw: 0 }); // behind the partition: the way leads through its doorway
  const door = hovis.plan(hovis.goal).poses.map((p) => p.pose.position).find((p) => p.x > 2.4);
  assert.ok(door.y > 1.75 && door.y < 2.45, `through the wall at ${door.y}`);
  until('reached');
  assert.ok(Math.hypot(hovis.pose().x - 3.4, hovis.pose().y) <= 0.12);
  hovis.goTo({ x: -0.52, y: 1.5, yaw: 0 }); // right at a wall: it stops in front
  until('reached');
  assert.ok(hovis.pose().x > -0.48 && hovis.pose().x < -0.2, String(hovis.pose().x));

  for (const nowhere of [{ x: 1.1, y: 2.8 }, { x: 9, y: 0 }]) { // inside the desk, outside the room
    assert.equal(hovis.goTo({ ...nowhere, yaw: 0 }).ok, false); // it says so at once
    assert.deepEqual(hovis.plan(hovis.goal).poses, []);
    until('failed');
    assert.match(hovis.message, /길이 막혔거나/);
  }
  hovis.advance = () => { hovis.walk = null; }; // the feet slip: it must not walk on the spot for ever
  hovis.goTo({ x: 1, y: 0, yaw: 0 });
  until('failed');
  delete hovis.advance;
  hovis.setWalk({ walk: 'forward', motion: -1, dx: 0.06, dy: 0, turn: 0, seconds: 1.2 }); // a walk that is switched off
  hovis.resetPose();
  hovis.goTo({ x: 1, y: 0, yaw: 0 });
  until('failed');

  hovis.goTo({ x: 0, y: 1, yaw: 0 });
  assert.deepEqual(hovis.cancelGoal(), { ok: true, message: '✋ 이동을 취소했어요.' });
  until('canceled');
  hovis.goTo({ x: 0, y: 1, yaw: 0 });
  hovis.drive(0, 0, -0.6);
  hovis.step(50);
  assert.deepEqual([hovis.goal.state, hovis.walk.name], ['canceled', 'turn_right']);
});

test('the goal is reached from the corner of a shelf, and from where somebody puts the robot on the way', () => {
  const hovis = new VirtualHovis();
  hovis.setMapping(true);
  const until = (done) => { for (let ms = 0; ms < 600000 && !done(); ms += 50) hovis.step(50); };
  const walkSteps = (walk, count) => {
    hovis.walkSteps(walk, count);
    until(() => !hovis.job);
  };
  walkSteps('turn_left', 3);
  walkSteps('forward', 28);
  near(hovis.pose().x, 0.87, 0.02); // the left end of the low shelf: it cannot go on from here
  near(hovis.pose().y, 0.68, 0.02);
  for (const [x, y] of [[0, 1.6], [0, 0.95]]) {
    hovis.goTo({ x, y, yaw: 0 });
    if (y === 0.95) {
      until(() => hovis.goal.distance < 0.35);
      assert.equal(hovis.setPose({ x: 2.05, y: -0.15, yaw: 0 }).ok, true);
    }
    until(() => hovis.goal.state !== 'moving');
    assert.equal(hovis.goal.state, 'reached');
    assert.ok(Math.hypot(hovis.pose().x - x, hovis.pose().y - y) <= 0.12);
  }
});

test('a saved map comes back when finding the way on it', () => {
  const hovis = new VirtualHovis();
  assert.equal(hovis.saveMap('거실').ok, false); // nothing drawn yet
  hovis.setMapping(true);
  for (let i = 0; i < 4; i += 1) hovis.scan();
  assert.deepEqual(hovis.saveMap(' 거실 ').maps, ['거실']);
  hovis.setMapping(true); // a new, still empty map
  assert.equal(mapAt(hovis.map(), 0, 0), -1);
  assert.equal(hovis.saveMap('').maps.length, 2); // no name is fine, too

  assert.equal(hovis.navigate('없는 지도').ok, false);
  assert.equal(hovis.navigate('거실').ok, true);
  assert.deepEqual([mapAt(hovis.map(), 0, 0), mapAt(hovis.map(), -0.6, 0)], [0, 100]);
  assert.deepEqual([hovis.mapping, hovis.nav, hovis.navMap], [false, true, '거실']);
  assert.equal(hovis.setPose({ x: 1, y: 2.8, yaw: 0 }).ok, false); // inside the desk
  assert.equal(hovis.setPose({ x: -2, y: 0, yaw: 0 }).ok, false); // outside the room
  assert.equal(hovis.setPose({ x: 2, y: 1.2, yaw: 1 }).ok, true);
  assert.equal(hovis.navigate('').ok, true);
  assert.equal(hovis.nav, false);
});

test('starts on any free port of this computer and says who it is', async (t) => {
  const { hovis, now, status } = await visit(t);
  assert.ok(hovis.port > 0 && hovis.port !== 9090);
  assert.equal(hovis.url, `ws://127.0.0.1:${hovis.port}`);
  const st = await status(() => true, 'a status');
  assert.equal(st.robot, 'lite');
  assert.equal(st.name, 'HOVIS Lite');
  assert.equal(st.simulated, true);
  assert.equal(st.mode, 'idle');
  assert.equal(st.pose_frame, 'odom');
  assert.ok(st.battery_percent > 80 && st.battery_percent <= 100);
  assert.equal(st.servos.length, 20);
  assert.equal(st.servos[7].online, false); // one that does not answer and one that is too hot, for practice
  assert.deepEqual(st.servos[11].problems, ['too_hot']);
  await until(() => now.scan, 'a scan');
  assert.equal(now.scan.ranges.length, 360);
  near(now.scan.ranges[180], 2.4, 0.02); // ahead: the partition, 3 m from the left wall
  near(now.scan.ranges[0], 0.6, 0.02); // behind: the left wall
  assert.equal(now.map, undefined); // no map before somebody starts drawing one

  const fighter = await visit(t, { model: 'fighter' });
  const other = await fighter.status(() => true, 'a status of the Fighter');
  assert.equal(other.name, 'HOVIS Fighter');
  assert.equal(other.servos.length, 17);
});

test('walks while the button is held, and stops when no command comes any more', async (t) => {
  const { hold, status, call } = await visit(t, { speed: 20 });
  const letGo = hold(0.1, 0, 0);
  const walking = await status((s) => s.mode === 'walking', 'walking');
  assert.deepEqual([walking.walk, walking.playing_motion], ['forward', 1]);
  letGo(); // nobody says stop: after 0.6 s without a command it does not start another step
  const still = await status((s) => s.mode === 'idle', 'standing still again');
  near(still.x, still.steps * STEP, 1e-6); // whole steps only
  assert.equal((await status(() => true, 'a later status')).steps, still.steps);

  const letGoToo = hold(0, 0, 0.6);
  await status((s) => s.walk === 'turn_left', 'turning left');
  letGoToo();
  assert.deepEqual(await call('stop'), { success: true, message: '🧊 멈췄어요!' });
  assert.deepEqual(await call('reset_pose'), { success: true, message: '📍 지금 자리를 출발점(0, 0)으로 정했어요.' });
  const reset = await status((s) => s.mode === 'idle', 'the pose after a reset');
  assert.deepEqual([reset.x, reset.y, reset.yaw, reset.steps], [0, 0, 0, 0]);
});

test('draws a map, reaches a goal, saves the map', async (t) => {
  const { now, call, status } = await visit(t);
  assert.deepEqual(await call('mapping', { data: true }), { success: true, message: '🗺️ 지도 그리기를 시작했어요. 천천히 걸어서 방을 한 바퀴 돌아 보세요!' });
  await until(() => now.map && mapAt(now.map, -0.6, 0) === 100, 'the left wall on the map');
  assert.equal(now.map.data.length, now.map.info.width * now.map.info.height);
  assert.equal(mapAt(now.map, 0, 0), 0); // the floor it stands on
  assert.equal(mapAt(now.map, -0.9, 0), -1); // behind the wall
  const st = await status(() => true, 'a status while mapping');
  assert.deepEqual([st.mapping, st.navigating, st.nav_map, st.pose_frame], [true, true, '', 'map']); // goals work while mapping

  assert.equal((await call('goto', { x: 0.6, y: 1.8, yaw: 0 })).ok, true);
  await until(() => now.plan, 'the way to the goal');
  assert.deepEqual(now.plan.poses.at(-1).pose.position, { x: 0.6, y: 1.8, z: 0 });
  await status((s) => s.goal_state === 'moving' && s.goal_distance > 0, 'on the way');
  const there = await status((s) => s.goal_state === 'reached', 'the goal');
  assert.ok(Math.hypot(there.x - 0.6, there.y - 1.8) <= 0.12);
  assert.ok(now.said.includes('🎯 목표점에 도착했어요!'));

  const saved = await call('save_map', { name: '거실' });
  assert.deepEqual([saved.ok, saved.maps], [true, ['거실']]);
  assert.equal((await call('navigation', { name: '거실' })).ok, true);
  assert.equal((await call('set_pose', { x: 0, y: 0, yaw: 0 })).ok, true);
  const onMap = await status(() => true, 'finding the way on the saved map');
  assert.deepEqual([onMap.navigating, onMap.nav_map, onMap.mapping, onMap.maps, onMap.x], [true, '거실', false, ['거실'], 0]);
  assert.equal((await call('mapping', { data: false })).success, true);
  assert.equal((await call('goto', { x: 1, y: 0, yaw: 0 })).ok, false);
});

test('걸음 보정: walks the steps, tells how long one took, keeps the new setting', async (t) => {
  const { call, status } = await visit(t);
  assert.equal((await call('walk_steps', { walk: 'moonwalk', count: 3 })).ok, false);
  assert.equal((await call('walk_steps', { walk: 'forward', count: 0 })).ok, false);
  assert.equal((await call('walk_steps', { walk: 'forward', count: 5 })).ok, true);
  assert.equal((await call('walk_steps', { walk: 'forward', count: 5 })).ok, false); // one at a time
  const done = await status((s) => !s.calibrating && s.steps === 5, 'five steps');
  near(done.x, 5 * STEP, 1e-6);
  assert.ok(done.measured_seconds > 1.2 && done.measured_seconds < 1.4);

  const setting = { walk: 'forward', motion: 9, dx: 0.051, dy: 0, turn: 0, seconds: 1.27 };
  assert.equal((await call('set_walk', { setting })).ok, true);
  assert.equal((await call('set_walk', { setting: { ...setting, seconds: 0 } })).ok, false);
  const changed = await status(() => true, 'the new setting');
  assert.deepEqual(changed.walks[0], setting);
});

test('servo zero calibration: read, set, clear, and say why not', async (t) => {
  const { call } = await visit(t);
  const before = await call('calibrate_servos', { ids: [0, 1, 7], targets: [], apply: false, clear: false });
  assert.deepEqual([before.ok, before.message], [true, '서보 2/3개를 읽었어요.']);
  assert.deepEqual(before.models, ['DRS-0101', 'DRS-0101', '']);
  assert.equal(before.positions[2], -1);
  assert.notEqual(before.positions[0], 512); // horns sit a little off
  assert.deepEqual(before.differences, [0, 0, 0]);

  const set = await call('calibrate_servos', { ids: [0, 1, 7], targets: [512, before.positions[1] + 400, 512], apply: true, clear: false });
  assert.equal(set.ok, false);
  assert.deepEqual(set.done, [true, false, false]);
  assert.deepEqual([set.positions[0], set.differences[0]], [512, before.positions[0] - 512]);
  assert.match(set.errors[1], /너무 많이 틀어졌어요/);
  assert.match(set.errors[2], /대답하지 않아요/);

  const clear = await call('calibrate_servos', { ids: [0], targets: [], apply: false, clear: true });
  assert.deepEqual([clear.ok, clear.positions, clear.differences], [true, [before.positions[0]], [0]]);
  assert.equal((await call('calibrate_servos', { ids: [0], targets: [], apply: true, clear: false })).ok, false);
  assert.equal((await call('calibrate_servos', {})).ids.length, 20); // no ids = all of them
});

test('motions and torque show in the status', async (t) => {
  const { call, status } = await visit(t, { speed: 3 });
  assert.equal((await call('motion', { number: 12, ready_only: false })).ok, true);
  const playing = await status((s) => s.mode === 'motion', 'a motion');
  assert.equal(playing.playing_motion, 12);
  assert.ok(playing.servos[0].moving);
  await status((s) => s.mode === 'idle' && s.playing_motion === -1, 'the end of the motion');
  assert.equal((await call('motion', { number: 128 })).ok, false);
  assert.equal((await call('motion', { number: -1 })).ok, true);
  assert.equal((await call('torque', { data: false })).success, true);
  assert.equal((await status((s) => !s.torque, 'torque off')).servos[0].strong, false);
});

test('close() leaves nothing behind: a program that used it ends by itself', () => {
  const program = `
    const net = require('node:net');
    const { startVirtualHovis } = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'sim', 'virtual-hovis.js'))});
    (async () => {
      const hovis = await startVirtualHovis();
      const ws = new WebSocket(hovis.url);
      await new Promise((r) => { ws.onopen = r; });
      const silent = net.connect(hovis.port, '127.0.0.1').on('error', () => undefined); // never says a word
      await new Promise((r) => silent.once('connect', r));
      await hovis.close();
      await hovis.close(); // twice does no harm
      await fetch('http://127.0.0.1:' + hovis.port).then(() => console.log('still there'), () => console.log('closed'));
    })();`;
  const r = spawnSync(process.execPath, ['-e', program], { encoding: 'utf8', timeout: 10000 });
  assert.equal(r.status, 0, `stopped by the time limit or crashed: ${r.stderr}`);
  assert.equal(r.stdout, 'closed\n');
});
