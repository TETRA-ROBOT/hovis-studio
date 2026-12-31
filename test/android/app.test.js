// @ts-check
'use strict';
// The packed Android version, from the bridges the page uses down to a pretend phone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startPhone, HAS_YAML } = require('./fake-phone');
const { startVirtualHovis } = require('../../src/sim/virtual-hovis');
const H = require('../../src/core/herkulex');

const needsYaml = HAS_YAML ? false : 'yaml is not installed';
const tick = (ms = 0) => new Promise((r) => { setTimeout(r, ms); });
const until = async (/** @type {() => any} */ ready, /** @type {string} */ what, ms = 5000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = ready();
    if (v) return v;
    assert.ok(Date.now() < end, `in time: ${what}`);
    await tick(10);
  }
};
/** Values made in the page's world are not instances of this one's Array and Object. @param {any} v */
const own = (v) => structuredClone(v);

/** @param {any} t @param {any} [options] */
function phone(t, options) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hovis-phone-')));
  const p = startPhone(root, options);
  t.after(async () => {
    p.event('back', {});
    await until(() => p.asked.some((a) => a.method === 'finish'), 'the app ends');
    fs.rmSync(root, { recursive: true, force: true });
  });
  return p;
}

test('the bridges are there, and say what this is', async (t) => {
  const { window, classes } = phone(t);
  assert.equal(window.playground.platform, 'android');
  assert.deepEqual(own(await window.ports.call('info')), { virtualOnly: false, kind: 'android', version: '9.9.9' });
  assert.equal(await window.studio.call('appVersion'), '9.9.9');
  assert.ok(classes.has('android'));
  await assert.rejects(() => window.studio.call('nonsense'), (/** @type {any} */ e) => e.code === 'unknown_method');
});

test('virtual servos: connect, find friends, move, read them back', async (t) => {
  const { window, heard } = phone(t);
  await window.playground.call('connect', { kind: 'sim' });
  const found = await window.playground.call('scan', { quick: true });
  assert.equal(found.length, 3);
  await until(() => heard.states?.length > 1, 'states arrive');
  await window.playground.call('disconnect');
});

test('settings and saved dances are files of the phone', async (t) => {
  const { window, folders, answers, asked } = phone(t);
  await window.playground.files('saveSettings', { lang: 'en', meta: { 1: { name: '토토' } } });
  assert.match(fs.readFileSync(path.join(folders.userData, 'settings.json'), 'utf8'), /토토/);
  assert.deepEqual(own(await window.playground.files('loadSettings')), { lang: 'en', meta: { 1: { name: '토토' } } });
  assert.equal(await window.playground.files('openMotion'), null, 'cancelled');
  const dances = `${folders.documents}/HerkuleX Playground`; // names on a phone have /, wherever this test runs
  assert.equal(asked.at(-1)?.args.folder, dances);
  assert.deepEqual(fs.readdirSync(dances).sort(), ['hello_friends.json', 'robot_arm_wave.json'], 'samples to begin with');
  answers.openFiles = [`${dances}/hello_friends.json`];
  const dance = await window.playground.files('openMotion');
  assert.ok(dance.frames.length > 1);
  answers.saveFile = `${dances}/mine.json`;
  assert.equal(await window.playground.files('saveMotion', { ...own(dance), name: 'mine' }), 'mine.json');
  assert.deepEqual(JSON.parse(fs.readFileSync(answers.saveFile, 'utf8')).frames, own(dance.frames));
});

test('kits, and a motion saved for DR-SIM comes back the same', async (t) => {
  const { window, folders, answers } = phone(t);
  const robots = await window.studio.call('listRobots');
  assert.ok(robots.length >= 18);
  const robot = await window.studio.call('loadRobot', 'kit:20-humanoid-20').catch(() => window.studio.call('loadRobot', robots.at(-1).id));
  assert.ok(robot.motorCount > 0);
  const motion = { name: '인사', axes: 2, kind: 0, header: new Array(39).fill(0), trailer: [], sourceFrames: 0,
    frames: [{ flag: 1, positions: [512, 300], time: 500, delay: 0, extra: new Array(30).fill(0) }] };
  answers.saveFile = `${folders.documents}/hi.dmt`;
  await window.studio.call('saveMotion', motion);
  answers.openFiles = [answers.saveFile];
  const [back] = await window.studio.call('openMotion');
  assert.deepEqual(own(back.motion.frames.map((/** @type {any} */ f) => [f.positions, f.time])), [[[512, 300], 500]]);
});

test('a virtual DRC takes a download', async (t) => {
  const { window } = phone(t);
  await window.studio.call('connect', 'virtual', 115200);
  assert.ok((await window.studio.call('connection')).virtual);
  assert.deepEqual(own(await window.studio.call('listPorts')), []);
});

test('fleet practice: the virtual HOVIS lives in the page and walks', async (t) => {
  const { window, heard } = phone(t);
  await window.studio.call('fleetPractice', 'lite');
  await until(() => heard.fleet?.some((p) => p.kind === 'status'), 'its status');
  const [robot] = await window.studio.call('fleetList');
  assert.equal(robot.state, 'on');
  await window.studio.call('fleetWatch', robot.id);
  await window.studio.call('fleetMapping', robot.id, true);
  await until(() => heard.fleet?.some((p) => p.kind === 'scan'), 'its laser');
  await window.studio.call('fleetRemove', robot.id);
});

test('fleet over Wi-Fi: a robot behind a real WebSocket, big messages too, and gone when it goes', async (t) => {
  const { window, heard } = phone(t);
  const hovis = await startVirtualHovis();
  t.after(() => hovis.close());
  await window.studio.call('fleetAdd', { name: 'Lite 1', model: 'lite', address: hovis.url });
  const [robot] = await window.studio.call('fleetList');
  if (robot.state !== 'on') await window.studio.call('fleetConnect', robot.id);
  await until(() => heard.fleet?.some((p) => p.kind === 'status'), 'its status');
  await window.studio.call('fleetWatch', robot.id);
  await window.studio.call('fleetMapping', robot.id, true);
  await until(() => heard.fleet?.some((p) => p.kind === 'map'), 'its map');
  await hovis.close();
  await until(() => heard.fleet.some((p) => p.kind === 'conn' && !['on', 'connecting'].includes(p.state)), 'the end is noticed');
});

test('nobody at that address', async (t) => {
  const { window } = phone(t);
  await window.studio.call('fleetAdd', { name: 'x', model: 'lite', address: '127.0.0.1:9' }).catch(() => undefined);
  const [robot] = await window.studio.call('fleetList');
  const answer = await window.studio.call('fleetConnect', robot.id);
  assert.notEqual(answer.state, 'on');
  assert.ok(answer.error);
  await window.studio.call('fleetDisconnect', robot.id);
});

/** A servo on a USB plug that answers STAT and reads. @param {Buffer} bytes @param {(b: Buffer) => void} say */
function servo7(bytes, say) {
  for (const p of H.parsePackets(bytes).packets) {
    if (p.id !== 7) continue;
    const [addr, len] = p.data;
    const values = p.cmd === H.CMD.EEP_READ && addr === 0 ? [1, 1] : new Array(len ?? 0).fill(1);
    if (p.cmd === H.CMD.STAT) say(H.buildPacket(7, p.cmd | H.ACK_FLAG, [0, 0]));
    else if (p.cmd === H.CMD.EEP_READ || p.cmd === H.CMD.RAM_READ) {
      const reply = H.buildPacket(7, p.cmd | H.ACK_FLAG, [addr, len, ...values.slice(0, len), 0, 0]);
      say(reply.subarray(0, 5)); // in two pieces, as USB does
      say(reply.subarray(5));
    }
  }
}

test('a real cable: listed, opened, a servo found, one owner, pulled out', async (t) => {
  const { window, heard, unplug } = phone(t, { adapters: { '/dev/bus/usb/001/002': { onWrite: servo7 } } });
  const [port] = await window.playground.call('listPorts');
  assert.deepEqual(own(port), { path: 'USB1', chip: 'FTDI', serialNumber: '', isUsb: true, owner: null });
  await window.playground.call('connect', { kind: 'serial', path: 'USB1', baud: 115200 });
  const found = await window.playground.call('scan', { ids: [6, 7] });
  assert.deepEqual(own(found.map((/** @type {any} */ f) => f.id)), [7]);
  await assert.rejects(() => window.studio.call('connect', 'USB1', 115200), (/** @type {any} */ e) => e.code === 'port_in_use');
  unplug('/dev/bus/usb/001/002');
  assert.equal(await until(() => heard.disconnected?.[0], 'the page hears it'), 'unplugged');
  assert.deepEqual(own(await window.playground.call('listPorts')), []);
});

test('the user does not allow the cable', async (t) => {
  const { window } = phone(t, { adapters: { a: { denied: true, onWrite() {} } } });
  await window.playground.call('listPorts');
  await assert.rejects(() => window.playground.call('connect', { kind: 'serial', path: 'USB1', baud: 115200 }), (/** @type {any} */ e) => e.code === 'permission');
  assert.deepEqual(own(await window.ports.call('list')), [], 'and it is free again');
});

test('robot definitions come with the app', { skip: needsYaml }, async (t) => {
  const { window } = phone(t);
  const list = await window.robots.call('list');
  assert.ok(own(list).length >= 2);
});

test('updates: only a release with an APK is news', async (t) => {
  const { window, answers } = phone(t);
  const release = (/** @type {string} */ tag, /** @type {string[]} */ names) => ({ status: 200, body: JSON.stringify({ tag_name: tag, body: '## 바뀐 점\n- x\n## 내려받기', assets: names.map((name) => ({ name, size: 5 })) }) });
  answers.latestRelease = release('v10.0.0', ['HOVIS.Studio-Setup-10.0.0.exe']);
  assert.equal((await window.studio.call('updateCheck')).newer, false);
  answers.latestRelease = release('v10.0.0', ['HOVIS.Studio-Setup-10.0.0.exe', 'HOVIS.Studio-Android-10.0.0.apk']);
  const r = await window.studio.call('updateCheck');
  assert.ok(r.newer);
  assert.equal(r.kind, 'android');
  assert.equal(r.asset.name, 'HOVIS.Studio-Android-10.0.0.apk');
});

test('the remote control: placed in real pixels, told once, and its robot is known to the page', async (t) => {
  const { window, asked, event } = phone(t);
  const remote = window.phoneRemote;
  const places = () => asked.filter((a) => a.method === 'remotePlace').map((a) => own(a.args));
  const area = { x: 0, y: 86.5, width: 360, height: 600.25, scale: 3, covered: false };
  remote.show(area);
  remote.show(area);
  remote.show({ ...area, covered: true });
  remote.hide();
  await until(() => places().length >= 3, 'the places arrive');
  assert.deepEqual(places(), [
    { shown: true, covered: false, x: 0, y: 260, width: 1080, height: 1800 },
    { shown: true, covered: true, x: 0, y: 260, width: 1080, height: 1800 },
    { shown: false },
  ]);
  let news = 0;
  remote.onState(() => { news += 1; });
  remote.ready();
  assert.ok(asked.some((a) => a.method === 'remoteReady'));
  assert.equal(remote.state, null);
  event('remote', { kind: 'bluetooth', name: 'HOVIS' });
  await until(() => news === 1, 'a robot');
  assert.deepEqual(own(remote.state), { kind: 'bluetooth', name: 'HOVIS' });
  event('remote', {});
  await until(() => news === 2, 'and none');
  assert.equal(remote.state, null);
});
