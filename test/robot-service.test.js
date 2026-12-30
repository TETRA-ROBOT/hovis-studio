'use strict';
// RobotService: which robots there are, and one robot driven over rosbridge from connect to disconnect.
// Every server here listens on 127.0.0.1 with a free port.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { RobotService, METHODS, parseStl } = require('../src/main/robots');
const { SettingsStore } = require('../src/main/settings');
const { parseRobot } = require('../src/core/robot-def');
const { startVirtualRobot } = require('../src/sim/virtual-robot');
const { startFakeRosbridge } = require('../src/sim/rosbridge-server');

const FIXTURES = path.join(__dirname, 'fixtures', 'robots');
const DUCK = path.join(FIXTURES, 'duck');
const duckText = fs.readFileSync(path.join(DUCK, 'robot.yaml'), 'utf8');
const duck = parseRobot(duckText);

async function until(fn, what, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 5));
  }
  return assert.fail(`timed out: ${what}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** An empty folder that disappears after the test. */
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'robots-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A service with its events; `picks` are the folders the user will choose, one after the other. */
function setup(t, { bundledDir = FIXTURES, picks = [], WebSocket, statusWaitMs, quietMs } = {}) {
  const events = [];
  const settings = new SettingsStore(path.join(temp(t), 'settings.json'));
  const host = /** @type {any} */ ({ kind: 'test', pickFolder: async () => picks.shift() ?? null });
  const service = new RobotService({ send: (event, payload) => events.push({ event, at: performance.now(), ...payload }), host, settings, bundledDir, WebSocket, statusWaitMs, quietMs });
  t.after(() => service.disconnect());
  const of = (type) => events.filter((e) => e.type === type);
  return { service, events, settings, of, last: (type) => of(type).at(-1) };
}

/** A robot folder with another id, or whatever `change` makes of the duck. */
function makeRobot(dir, change = (/** @type {string} */ text) => text) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'robot.yaml'), change(duckText));
  return dir;
}

// ─── files ───────────────────────────────────────────────────────

test('list and load: summary, shape and meshes of a robot the app has never heard of', (t) => {
  const { service } = setup(t);
  const [r, ...rest] = service.list();
  assert.deepEqual(rest, []);
  assert.deepEqual([r.id, r.joints, r.servos, r.source, r.unverified, r.error], ['duck', 5, 7, 'app', 0, undefined]);
  const { def, shape, meshes, unverified, source } = service.load('duck');
  assert.equal(def.joints.length, 5);
  assert.equal(shape.links.body[0].file, 'meshes/body.stl');
  assert.deepEqual([unverified, source], [[], 'app']);
  assert.deepEqual(Object.keys(meshes).sort(), ['meshes/beak.stl', 'meshes/body.stl']); // one ASCII, one binary
  for (const [file, triangles] of [['meshes/body.stl', 8], ['meshes/beak.stl', 4]]) {
    const { positions, normals } = meshes[file];
    assert.ok(positions instanceof Float32Array && normals instanceof Float32Array);
    assert.equal(positions.length, triangles * 9);
    assert.equal(normals.length, positions.length);
    for (let i = 0; i < normals.length; i += 3) assert.ok(Math.abs(Math.hypot(...normals.subarray(i, i + 3)) - 1) < 1e-5);
  }
  assert.deepEqual([...meshes['meshes/beak.stl'].positions.subarray(0, 3)], [16, 8, 20]);
  assert.throws(() => service.load('goose'), { code: 'unknown_robot' });
  assert.throws(() => service.load(undefined), { code: 'unknown_robot' });
});

test('STL: broken files are refused, a binary file that starts with "solid" is still binary', () => {
  const body = fs.readFileSync(path.join(DUCK, 'meshes/body.stl'));
  assert.equal(body.toString('latin1', 0, 5), 'solid');
  assert.equal(parseStl(body).positions.length, 72);
  assert.equal(parseStl(Buffer.concat([body, Buffer.from('more')])).positions.length, 72);
  const nan = Buffer.from(body);
  nan.writeFloatLE(NaN, 84 + 12);
  const none = Buffer.alloc(84);
  for (const bad of [Buffer.alloc(0), Buffer.from('hello'), body.subarray(0, 200), nan, none, Buffer.from('solid x\nendsolid x\n'), Buffer.from('solid x\n vertex 1 2 3\n')]) {
    assert.throws(() => parseStl(bad), Error);
  }
});

test('folders: a user robot replaces the bundled one, a broken one is reported and hides nobody', async (t) => {
  const mine = temp(t);
  makeRobot(path.join(mine, 'my_duck'), (s) => s.replace('뒤뚱 오리', '내 오리').replace('limit: [-60, 60]', 'limit: [-40, 40]'));
  makeRobot(path.join(mine, 'goose'), (s) => s.replace('id: duck', 'id: goose'));
  makeRobot(path.join(mine, 'broken'), (s) => s.replace('limit: [-60, 60]', 'limit: [60, -60]'));
  makeRobot(path.join(mine, 'not_yaml'), () => '{{{');
  fs.mkdirSync(path.join(mine, 'odd', 'robot.yaml'), { recursive: true }); // a folder where the file should be
  fs.mkdirSync(path.join(mine, 'photos'));
  const single = makeRobot(path.join(temp(t), 'swan'), (s) => s.replace('id: duck', 'id: swan'));
  const empty = temp(t);
  const { service, settings } = setup(t, { picks: [mine, single, single, empty] });

  assert.deepEqual((await service.addFolder()).robots.sort(), ['broken', 'duck', 'goose', 'not_yaml', 'odd']);
  assert.deepEqual(await service.addFolder(), { path: single, robots: ['swan'] });
  await service.addFolder(); // the same folder again
  assert.deepEqual(await service.addFolder(), { path: empty, robots: [] });
  assert.equal(await service.addFolder(), null, 'cancelled');
  assert.deepEqual(settings.get('robotFolders'), [mine, single]);

  const list = service.list();
  assert.deepEqual(list.map((r) => [r.id, r.source, !!r.error]), [
    ['duck', 'folder', false], ['goose', 'folder', false], ['swan', 'folder', false],
    ['broken', 'folder', true], ['not_yaml', 'folder', true], ['odd', 'folder', true]]);
  assert.deepEqual(list.map((r) => r.folder), [mine, mine, single, mine, mine, mine], 'every one says which folder to take off the list, also a broken one');
  assert.equal(list[0].name.ko, '내 오리');
  assert.match(list[3].error, /neck\(목\).*limit/);
  assert.equal(service.load('duck').def.joints[0].limit[1], 40);
  assert.throws(() => service.load('broken'), (e) => e.code === 'bad_robot' && e.info[0].code === 'limit_order');
  assert.throws(() => service.load('odd'), { code: 'bad_robot' });
  await assert.rejects(service.connect({ id: 'broken', kind: 'virtual' }), { code: 'bad_robot' });

  assert.deepEqual(service.removeFolder(mine).map((f) => f.path), [single]);
  assert.equal(service.load('duck').def.name.ko, '뒤뚱 오리');
  assert.equal(service.list()[0].folder, undefined, 'the one of the app cannot be taken off');
  assert.ok(fs.existsSync(path.join(mine, 'goose', 'robot.yaml')), 'the files stay');
  fs.rmSync(single, { recursive: true });
  assert.deepEqual(service.list().map((r) => r.id), ['duck'], 'a folder that is gone does no harm');
  assert.deepEqual(service.folders(), [{ path: single, robots: [] }]);
});

test('a broken copy of a bundled robot does not hide the good one', (t) => {
  const mine = temp(t);
  makeRobot(path.join(mine, 'duck'), (s) => s.replace('dir: -1', 'dir: 5'));
  const { service, settings } = setup(t);
  settings.set('robotFolders', [mine]);
  const list = service.list();
  assert.equal(list.length, 2);
  assert.equal(new Set(list.map((r) => r.id)).size, 2, 'every card has its own id');
  assert.equal(list[1].name.ko, 'duck', 'the name of its folder, not the whole path');
  assert.equal(service.load('duck').source, 'app');
  assert.match(list[1].error, /dir/);
  settings.set('robotFolders', 'nonsense');
  assert.equal(service.list().length, 1);
});

test('meshes come only from inside the robot folder', (t) => {
  const root = temp(t);
  const dir = makeRobot(path.join(root, 'mine', 'duck'));
  const body = path.join(DUCK, 'meshes/body.stl');
  fs.copyFileSync(body, path.join(root, 'x.stl'));
  const files = ['../../x.stl', '../../x', path.join(root, 'x.stl'), 'meshes/../ok.stl', 'lost.stl'];
  try {
    fs.symlinkSync(path.join(root, 'x.stl'), path.join(dir, 'link.stl'));
    files.push('link.stl');
  } catch (err) {
    if (process.platform !== 'win32' || err.code !== 'EPERM') throw err; // Windows: only administrators make links
    t.diagnostic('no right to make a link here: links are not tested');
  }
  fs.copyFileSync(body, path.join(dir, 'ok.stl'));
  const { service } = setup(t, { bundledDir: path.join(root, 'mine') });
  const draw = (file) => fs.writeFileSync(path.join(dir, 'shape.json'), JSON.stringify({ format: 1, robot: 'duck', links: { body: [{ type: 'mesh', file, color: '#ffffff' }] } }));
  for (const file of files) {
    draw(file);
    assert.match(service.list()[0].error, /shape\.json/, file);
    assert.throws(() => service.load('duck'), { code: 'bad_robot' }, file);
  }
  draw('ok.stl');
  assert.deepEqual(Object.keys(service.load('duck').meshes), ['ok.stl']);
  fs.writeFileSync(path.join(dir, 'ok.stl'), 'not an stl');
  assert.throws(() => service.load('duck'), (e) => e.code === 'bad_robot' && /ok\.stl/.test(e.message));
  fs.rmSync(path.join(dir, 'shape.json'));
  assert.equal(service.load('duck').shape.made_by, 'stickShape');
});

// ─── a robot over rosbridge ──────────────────────────────────────

/** Connects, moves to the first pose that is not home, relaxes, holds, stops, disconnects. */
async function roundTrip(t, service, of, last, id, options) {
  const { def } = service.load(id);
  const link = await service.connect({ id, ...options });
  assert.deepEqual(service.connection(), link);
  assert.equal(link.id, id);
  const first = of('connection').at(-1);
  assert.deepEqual(first.connection, link);

  await until(() => last('joints') && last('status'), 'joints and status');
  assert.equal(last('status').status.robot, id);
  assert.deepEqual(Object.keys(of('joints')[0].deg), def.joints.map((j) => j.name));
  assert.equal(last('status').status.servos.length, def.joints.reduce((n, j) => n + j.servos.length, 0));

  const where = {};
  const near = (pose) => { for (const e of of('joints')) Object.assign(where, e.deg); return Object.keys(pose).every((n) => Math.abs(where[n] - pose[n]) < 0.01); };
  const pose = def.poses.find((p) => Object.values(p.deg).some((v) => v !== 0)).deg;
  assert.equal((await service.move(pose, 0.3)).ok, true);
  await until(() => near(pose), 'the pose is reached');
  assert.ok(of('joints').length > 3, 'on the way there were joint states');

  assert.equal((await service.torque(false)).ok, true);
  await until(() => last('status').status.torque === false, 'relaxed');
  const refused = await service.move(pose, 0.3);
  assert.equal(refused.ok, false);
  assert.match(refused.message, /힘주기/);
  assert.equal((await service.torque(true)).ok, true);
  await until(() => last('status').status.torque === true, 'holding');

  const joint = def.joints[0];
  assert.equal((await service.move({ [joint.name]: joint.limit[1] }, 5)).ok, true);
  await until(() => last('status').status.moving, 'moving');
  const stopped = await service.stop();
  assert.deepEqual(stopped, { ok: true, message: '멈췄어요.' });
  await until(() => !last('status').status.moving, 'stopped');

  await service.disconnect();
  await service.disconnect();
  assert.equal(service.connection(), null);
  assert.deepEqual({ connection: last('connection').connection, reason: last('connection').reason }, { connection: null, reason: 'disconnected' });
  await assert.rejects(service.move(pose), { code: 'ros_not_connected' });
  await assert.rejects(service.torque(true), { code: 'ros_not_connected' });
  await assert.rejects(service.stop(), { code: 'ros_not_connected' });
}

test('the whole round trip with a virtual robot', async (t) => {
  const { service, of, last, events } = setup(t);
  await roundTrip(t, service, of, last, 'duck', { kind: 'virtual' });
  assert.ok(events.every((e) => e.event === 'robot'));
  assert.deepEqual(events.slice(0, 3).map((e) => e.type), ['connection', 'joints', 'status']);
  assert.equal(of('connection').length, 2, 'one on, one off');
  const n = events.length;
  await sleep(150);
  assert.equal(events.length, n, 'nothing after the end');
  await service.connect({ id: 'duck', kind: 'virtual' }); // and again
  assert.equal(service.connection().kind, 'virtual');
});

test('the same with a robot computer at an address', async (t) => {
  const robot = await startVirtualRobot(duck);
  t.after(() => robot.close());
  const { service, of, last } = setup(t);
  const address = `127.0.0.1:${robot.port}`;
  await roundTrip(t, service, of, last, 'duck', { kind: 'ros', address });
  assert.equal(of('connection')[0].connection.address, address);
});

test('both real robots of the app, too', async (t) => {
  const bundled = path.join(__dirname, '../src/robots');
  const ids = new RobotService(/** @type {any} */ ({ settings: { get: (_k, v) => v } })).list().map((r) => r.id);
  if (!ids.includes('arm_s') || !ids.includes('hovis_lite')) return t.skip('src/robots is not filled yet: node scripts/sync-robots.js');
  for (const id of ids) {
    const { service, of, last } = setup(t, { bundledDir: bundled });
    assert.equal(service.list().find((r) => r.id === id).error, undefined, id);
    assert.ok(service.load(id).shape.links);
    await roundTrip(t, service, of, last, id, { kind: 'virtual' });
  }
});

test('joint states reach the page at most 20 times a second and lose nothing', async (t) => {
  const server = await startFakeRosbridge();
  t.after(() => server.close());
  const { service, of } = setup(t);
  const say = (deg) => server.publish('/joint_states', { name: Object.keys(deg), position: Object.values(deg).map((v) => (v * Math.PI) / 180) });
  const status = () => server.publish('/robot/status', { robot: 'duck', name: '오리', torque: true, servos: [{ joint: 'neck', angle: 12 }, { joint: 'wing', angle: 1 }] });
  const connecting = service.connect({ id: 'duck', kind: 'ros', address: server.url });
  await until(() => server.subscribed('/robot/status'), 'subscribed');
  status();
  await connecting;
  await until(() => of('joints').length, 'angles from the servos when /joint_states is silent');
  assert.deepEqual(of('joints')[0].deg, { neck: 12 });
  const start = performance.now();
  for (let i = 1; i <= 100; i += 1) { // one node tells the neck, another the hip, much too often
    say({ neck: i / 2 });
    say({ left_hip: -i / 4, wheel: 3 });
    await sleep(4);
  }
  await until(() => of('joints').some((e) => e.deg.left_hip === -25), 'the last one arrives');
  const seconds = (performance.now() - start) / 1000;
  const heard = of('joints').slice(1);
  assert.ok(heard.length <= seconds * 20 + 2, `${heard.length} in ${seconds} s`);
  assert.ok(heard.length > 3);
  assert.ok(heard.every((e) => !('wheel' in e.deg)));
  assert.equal(Object.assign({}, ...heard.map((e) => e.deg)).neck, 50);
  // nonsense from the network changes nothing
  server.publish('/joint_states', null);
  server.publish('/joint_states', { name: 'neck' });
  server.publish('/robot/status', 'hello');
  server.publish('/robot/status', { robot: 'duck' });
  await until(() => of('status').length === 2, 'the poor status');
  assert.deepEqual(of('status')[1].status.servos, []);
});

test('a command over the limits is refused before anything is sent', async (t) => {
  const server = await startFakeRosbridge();
  t.after(() => server.close());
  server.services.set('/robot/move_joints', () => ({ ok: true, message: '' }));
  const { service } = setup(t);
  const timer = setInterval(() => server.publish('/robot/status', { robot: 'duck', servos: [] }), 20);
  t.after(() => clearInterval(timer));
  await service.connect({ id: 'duck', kind: 'ros', address: server.url });
  const bad = [
    [[{ left_hip: 10, neck: 61 }, 1], 'over_limit'],
    [[{ left_ankle: 0 }], 'over_limit'],
    [[{ wing: 1 }], 'unknown_joint'],
    [[{ neck: NaN }], 'not_a_number'],
    [[{ neck: '10' }], 'not_a_number'],
    [[{}], 'no_joints'],
    [[null], 'no_joints'],
    [[{ neck: 1 }, 0], 'bad_seconds'],
    [[{ neck: 1 }, NaN], 'bad_seconds'],
    [[{ neck: 1 }, Infinity], 'bad_seconds'],
  ];
  for (const [args, code] of bad) await assert.rejects(service.move(...args), { code }, JSON.stringify(args));
  await assert.rejects(service.move({ left_hip: 10, neck: 61 }), (e) => {
    assert.deepEqual(e.info, [{ joint: 'neck', value: 61, min: -60, max: 60, code: 'over_limit' }]);
    return true;
  });
  await assert.rejects(service.torque(true, ['wing']), { code: 'unknown_joint' });
  await assert.rejects(service.torque('no'), { code: 'bad_torque' });
  assert.deepEqual(server.received.filter((m) => m.op === 'call_service'), []);
  assert.equal((await service.move({ neck: 60 }, 0.5)).ok, true);
  const sent = server.received.filter((m) => m.op === 'call_service');
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].args, { names: ['neck'], positions: [Math.PI / 3], seconds: 0.5 });
  await assert.rejects(service.stop(), { code: 'ros_service_failed' }, 'a robot without that service');
});

test('a robot whose computer goes away gives one event with a reason, and can be connected again', async (t) => {
  const robot = await startVirtualRobot(duck);
  const { service, of, events } = setup(t);
  await service.connect({ id: 'duck', kind: 'ros', address: robot.url });
  const answer = service.move({ neck: 10 });
  await robot.close();
  await answer.catch((e) => assert.equal(e.code, 'ros_not_connected'));
  await until(() => of('connection').length === 2, 'the end is told');
  await sleep(150);
  const ends = of('connection').filter((e) => !e.connection);
  assert.deepEqual(ends.map((e) => e.reason), ['lost']);
  assert.equal(events.at(-1).type, 'connection', 'nothing after it');
  assert.equal(service.connection(), null);
  await assert.rejects(service.connect({ id: 'duck', kind: 'ros', address: robot.url }), { code: 'ros_unreachable' });
  assert.equal(of('connection').length, 2, 'a try that failed is no connection');
  const back = await startVirtualRobot(duck, { port: robot.port });
  t.after(() => back.close());
  assert.equal((await service.connect({ id: 'duck', kind: 'ros', address: back.url })).id, 'duck');
  assert.equal((await service.move({ neck: 10 })).ok, true);
});

test('a robot that falls silent is reported as lost although its computer still answers', async (t) => {
  const server = await startFakeRosbridge();
  t.after(() => server.close());
  const { service, of } = setup(t, { quietMs: 250 });
  const timer = setInterval(() => server.publish('/robot/status', { robot: 'duck', servos: [] }), 20);
  t.after(() => clearInterval(timer));
  await service.connect({ id: 'duck', kind: 'ros', address: server.url });
  await sleep(600);
  assert.equal(service.connection()?.id, 'duck', 'as long as it talks it stays');
  clearInterval(timer);
  await until(() => of('connection').length === 2, 'the end is told');
  assert.deepEqual([of('connection')[1].connection, of('connection')[1].reason, service.connection()], [null, 'lost', null]);
});

test('another robot than the chosen one is reported and gets no command except stop', async (t) => {
  const goose = await startVirtualRobot(parseRobot(duckText.replace('id: duck', 'id: goose').replace('뒤뚱 오리', '거위')));
  t.after(() => goose.close());
  const { service, of, last } = setup(t);
  await service.connect({ id: 'duck', kind: 'ros', address: goose.url });
  assert.equal(last('status').status.robot, 'goose'); // the page says so and hangs up
  assert.equal(of('joints').length, 0);
  await assert.rejects(service.move({ neck: 10 }), (e) => e.code === 'wrong_robot' && /거위/.test(e.message));
  await assert.rejects(service.torque(false), { code: 'wrong_robot' });
  assert.equal(goose.robot.moving, false);
  assert.equal((await service.stop()).ok, true);
});

test('an address is never guessed, and a computer without the robot program is told apart', async (t) => {
  let opened = 0;
  class Spy { constructor() { opened += 1; throw new Error('nobody may connect here'); } }
  const { service } = setup(t, { WebSocket: Spy });
  for (const address of [undefined, '', '  ', 'my robot']) await assert.rejects(service.connect({ id: 'duck', kind: 'ros', address }), { code: 'bad_address' }, String(address));
  await assert.rejects(service.connect({ id: 'duck', kind: /** @type {any} */ ('usb') }), { code: 'bad_connection' });
  await assert.rejects(service.connect(/** @type {any} */ (undefined)), { code: 'bad_connection' });
  await assert.rejects(service.connect({ id: 'goose', kind: 'virtual' }), { code: 'unknown_robot' });
  assert.equal(opened, 0);

  const silent = await startFakeRosbridge(); // rosbridge runs, the robot program does not
  t.after(() => silent.close());
  const real = setup(t, { statusWaitMs: 300 });
  await assert.rejects(real.service.connect({ id: 'duck', kind: 'ros', address: silent.url }), { code: 'ros_timeout' });
  assert.deepEqual(real.events, []);
  await until(() => !silent.subscribed('/robot/status'), 'the line is closed');
  // and one that goes away while we wait for its first word
  const waiting = real.service.connect({ id: 'duck', kind: 'ros', address: silent.url });
  await until(() => silent.subscribed('/robot/status'), 'subscribed');
  silent.dropClients();
  await assert.rejects(waiting, { code: 'ros_unreachable' });
});

test('calling it off, or connecting twice: the last wish counts and the first try ends quietly', async (t) => {
  const deaf = net.createServer(); // takes the call and never says a word
  const sockets = new Set();
  deaf.on('connection', (s) => { sockets.add(s); s.resume().on('error', () => undefined).on('close', () => sockets.delete(s)); });
  await new Promise((r) => { deaf.listen(0, '127.0.0.1', r); });
  t.after(() => { for (const s of sockets) s.destroy(); deaf.close(); });
  const { service, of } = setup(t);
  const address = `127.0.0.1:${/** @type {any} */ (deaf.address()).port}`;
  const first = service.connect({ id: 'duck', kind: 'ros', address });
  await until(() => sockets.size, 'calling');
  const start = performance.now();
  await service.disconnect();
  assert.equal(await first, null);
  assert.ok(performance.now() - start < 1000, 'without waiting for the time limit');
  assert.deepEqual(of('connection'), []);

  const wishes = [1, 2, 3].map(() => service.connect({ id: 'duck', kind: 'virtual' }));
  assert.deepEqual((await Promise.all(wishes)).map((c) => c?.id), [undefined, undefined, 'duck']);
  assert.equal(of('connection').length, 1);
  // over a living connection: the old one ends first
  const [a, b] = await Promise.all([1, 2].map(() => service.connect({ id: 'duck', kind: 'virtual' })));
  assert.deepEqual([a, b?.id], [null, 'duck']);
  assert.deepEqual(of('connection').map((e) => e.connection?.id ?? e.reason), ['duck', 'disconnected', 'duck']);
  // closing while a virtual robot is being switched on
  const late = service.connect({ id: 'duck', kind: 'virtual' });
  await service.disconnect();
  assert.equal(await late, null);
  assert.equal(service.connection(), null);
});

test('a process that used the service ends by itself', async (t) => {
  const code = `
    const { RobotService } = require(${JSON.stringify(path.join(__dirname, '../src/main/robots'))});
    const s = new RobotService({ send() {}, host: {}, settings: { get: (k, v) => v }, bundledDir: ${JSON.stringify(FIXTURES)} });
    (async () => {
      await s.connect({ id: 'duck', kind: 'virtual' });
      await s.move({ neck: 10 }, 5);
      await s.disconnect();
      s.connect({ id: 'duck', kind: 'virtual' });
      await s.disconnect();
      await new Promise((r) => setTimeout(r, 20)); // a closed server leaves the list a round later
      const left = process.getActiveResourcesInfo().filter((r) => /Timeout|TCPServer/.test(r));
      console.log('done', left.join());
    })();`;
  const child = spawn(process.execPath, ['-e', code]);
  t.after(() => child.kill());
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const start = performance.now();
  const status = await new Promise((r) => { child.on('close', r); });
  assert.equal(status, 0, out);
  assert.match(out, /^done \n$/);
  assert.ok(performance.now() - start < 3000);
});

test('the page may call exactly the methods of the contract', () => {
  assert.deepEqual([...METHODS].sort(), ['addFolder', 'connect', 'connection', 'disconnect', 'folders', 'list', 'load', 'move', 'removeFolder', 'stop', 'torque']);
  for (const m of METHODS) assert.equal(typeof RobotService.prototype[m], 'function');
});
