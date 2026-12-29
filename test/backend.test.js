// @ts-check
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createBackend, CHANNELS } = require('../src/main/backend');
const { serialWorld, servos, controller } = require('./servo/fake-serial');

const A = '/pretend/ttyA';
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** The real backend in a folder of its own. @param {import('node:test').TestContext} t @param {any} [options] */
function start(t, { answers = {}, before, ...options } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hovis-backend-'));
  /** @type {{ event: string, payload: any }[]} */
  const events = [];
  /** @type {any[]} */
  const asked = [];
  const ask = (/** @type {string} */ name, /** @type {any} */ none) => async (/** @type {any} */ question) => {
    asked.push({ name, ...question });
    const answer = answers[name];
    return (typeof answer === 'function' ? answer(dir, question) : answer) ?? none;
  };
  const paths = Object.fromEntries(['userData', 'appData', 'documents', 'downloads', 'temp'].map((k) => [k, path.join(dir, k)]));
  const host = /** @type {any} */ ({
    kind: 'test', version: '9.9.9', packaged: false, paths,
    openFiles: ask('openFiles', []), saveFile: ask('saveFile', null), pickFolder: ask('pickFolder', null), openExternal: async () => undefined,
  });
  before?.(paths);
  const world = serialWorld({ [A]: servos() });
  const backend = createBackend({
    host, send: (/** @type {string} */ event, /** @type {any} */ payload) => { events.push({ event, payload }); }, SerialPort: world.SerialPort, ...options,
  });
  t.after(async () => {
    await backend.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const call = async (/** @type {string} */ channel, /** @type {string} */ method, /** @type {any[]} */ ...args) => {
    const r = await backend.handle(channel, method, args);
    if (!r.ok) throw Object.assign(new Error(r.detail), r);
    return r.value;
  };
  return { backend, call, events, world, paths, asked };
}

test('replies: a value, or a code with details; never an exception', async (t) => {
  const { backend } = start(t);
  const { handle } = backend;
  assert.deepEqual(await handle('studio', 'appVersion', []), { ok: true, value: '9.9.9' });
  assert.deepEqual(await handle('servo', 'move', [1, 10, 100]), { ok: false, code: 'not_connected', detail: 'not connected', info: undefined });
  await handle('servo', 'connect', [{ kind: 'sim' }]);
  await handle('servo', 'scan', [{ ids: [1, 2] }]);
  const taken = /** @type {any} */ (await handle('servo', 'changeId', [1, 2]));
  assert.equal(taken.code, 'id_taken', 'servo code throws the bare code as its message');
  const plain = /** @type {any} */ (await handle('studio', 'loadRobot', ['../../etc/passwd']));
  assert.deepEqual([plain.ok, plain.code, plain.detail], [false, 'error', 'unknown robot']);
  await handle('servo', 'disconnect', []);
  await handle('studio', 'connect', [A]);
  const inUse = /** @type {any} */ (await handle('servo', 'connect', [{ kind: 'serial', path: A }]));
  assert.deepEqual([inUse.code, inUse.info], ['port_in_use', { path: A, owner: 'studio' }]);
});

test('only what is listed can be called', async (t) => {
  const { backend } = start(t);
  const codeOf = async (/** @type {any[]} */ ...a) => /** @type {any} */ (await backend.handle(.../** @type {[any, any, any]} */ (a))).code;
  for (const channel of [...CHANNELS.filter((c) => c !== 'robots')]) {
    for (const method of ['constructor', 'handleLost', 'close', 'closeBus', '__proto__', '', undefined, 7]) {
      assert.equal(await codeOf(channel, method, []), 'unknown_method', `${channel}.${method}`);
    }
  }
  for (const channel of ['constructor', '', undefined, 'update']) assert.equal(await codeOf(channel, 'info', []), 'unknown_channel');
  assert.equal((await backend.handle('ports', 'list', /** @type {any} */ ('not a list'))).ok, true);
});

test('every listed method exists', (t) => {
  const { services } = start(t).backend;
  /** @type {[any, string[]][]} */
  const lists = [
    [services.studio, require('../src/main/studio-service').METHODS], [services.servo, require('../src/main/servo-service').METHODS],
    [services.files, require('../src/main/playground-files').METHODS],
  ];
  for (const [service, methods] of lists) for (const m of methods) assert.equal(typeof service[m], 'function', m);
});

test('ports: list, info, free and the event', async (t) => {
  const { call, events } = start(t);
  assert.deepEqual(await call('ports', 'info'), { virtualOnly: false, kind: 'test', version: '9.9.9' });
  await call('servo', 'connect', { kind: 'serial', path: A });
  assert.deepEqual(await call('ports', 'list'), [{ path: A, owner: 'playground' }]);
  await call('ports', 'free', A);
  assert.deepEqual(events.filter((e) => e.event === 'ports').map((e) => e.payload), [[{ path: A, owner: 'playground' }], []]);
  assert.deepEqual(events.filter((e) => e.event === 'disconnected').map((e) => e.payload), ['port_taken']);
});

test('virtual only refuses a real port on every channel and says so in info', async (t) => {
  const { backend, call, world } = start(t, { virtualOnly: true });
  assert.equal((await call('ports', 'info')).virtualOnly, true);
  for (const [channel, method, arg] of /** @type {any[]} */ ([['studio', 'connect', A], ['studio', 'findRobot'], ['servo', 'connect', { kind: 'serial', path: A }]])) {
    assert.equal(/** @type {any} */ (await backend.handle(channel, method, [arg])).code, 'virtual_only');
  }
  assert.deepEqual(world.history, []);
});

test('virtual only refuses robots on the network, except a pretend one that was named', async (t) => {
  const { backend, call } = start(t, { virtualOnly: true, pretendRobots: ['localhost:9391'] });
  const codeOf = async (/** @type {any[]} */ ...a) => /** @type {any} */ (await backend.handle(a[0], a[1], a.slice(2))).code;
  const real = '192.0.2.1:9090'; // an address for documents: nobody is there
  assert.equal(await codeOf('robots', 'connect', { id: 'arm_s', kind: 'ros', address: real }), 'virtual_only');
  assert.equal(await codeOf('robots', 'connect', { id: 'arm_s' }), 'virtual_only');
  assert.equal(await codeOf('studio', 'fleetAdd', { name: 'x', address: real }), 'virtual_only');
  const saved = backend.services.studio.fleet.add({ name: 'x', model: 'lite', address: real }); // from when the app ran for real
  assert.equal(await codeOf('studio', 'fleetConnect', saved.id), 'virtual_only');
  const pretend = await call('studio', 'fleetAdd', { name: 'y', model: 'lite', address: 'localhost:9391' });
  assert.notEqual(await codeOf('studio', 'fleetConnect', pretend.id), 'virtual_only', 'nobody listens there now, but it may be asked');
  assert.equal((await call('robots', 'connect', { id: 'arm_s', kind: 'virtual' })).kind, 'virtual');
  const practice = await call('studio', 'fleetPractice', 'lite');
  await call('studio', 'fleetConnect', practice.id);
});

test('virtual servos: found, moved, watched, gone after disconnect', async (t) => {
  const { call, events } = start(t, { virtualOnly: true });
  const info = await call('servo', 'connect', { kind: 'sim' });
  assert.deepEqual([info.connected, info.kind], [true, 'sim']);
  assert.deepEqual((await call('servo', 'scan', { quick: true })).map((/** @type {any} */ s) => s.id), [1, 2, 3]);
  await call('servo', 'move', 1, 30, 50);
  await sleep(300);
  const states = events.filter((e) => e.event === 'states').at(-1)?.payload;
  assert.ok(Math.abs(states[0].angle - 30) < 0.5, `angle ${states[0].angle}`);
  await call('servo', 'disconnect');
  const n = events.length;
  await sleep(150);
  assert.equal(events.length, n, 'no more events');
});

test('settings: page preferences and Studio settings share the file and do not disturb each other', async (t) => {
  const { call, paths } = start(t, {
    before: (/** @type {any} */ p) => {
      fs.mkdirSync(path.join(p.appData, 'HerkuleX Playground'), { recursive: true });
      fs.writeFileSync(path.join(p.appData, 'HerkuleX Playground', 'settings.json'), JSON.stringify({ lang: 'en', sound: false }));
    },
  });
  assert.deepEqual(await call('files', 'loadSettings'), { lang: 'en', sound: false }, 'taken over from the old app');
  assert.equal(await call('files', 'saveSettings', { lang: 'ko', progress: { a: 1 } }), true);
  await call('studio', 'updateSetAuto', false);
  const saved = JSON.parse(fs.readFileSync(path.join(paths.userData, 'settings.json'), 'utf8'));
  assert.deepEqual([saved.prefs, saved.update.auto], [{ lang: 'ko', progress: { a: 1 } }, false]);
  assert.deepEqual((await call('studio', 'getSettings')).update, saved.update);
  await assert.rejects(call('files', 'saveSettings', null), { code: 'bad_settings' });
  assert.deepEqual(await call('files', 'loadSettings'), { lang: 'ko', progress: { a: 1 } });
});

test('playground files: samples appear on the first visit, saving and cancelling', async (t) => {
  let file = '';
  const { call, paths, asked } = start(t, {
    answers: {
      openFiles: (/** @type {string} */ _dir, /** @type {any} */ q) => [path.join(q.defaultPath, fs.readdirSync(q.defaultPath)[0])],
      saveFile: () => file || null,
    },
  });
  const motion = await call('files', 'openMotion');
  assert.ok(motion.frames.length > 0, 'a bundled sample opens');
  assert.equal(await call('files', 'saveMotion', { ...motion, name: 'a/b:c' }), null, 'cancelled');
  assert.equal(path.basename(asked.at(-1).defaultPath), 'a_b_c.json');
  file = path.join(paths.documents, 'dance.json');
  assert.equal(await call('files', 'saveMotion', motion), 'dance.json');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).frames.length, motion.frames.length);
  await assert.rejects(call('files', 'saveMotion', { frames: 'no' }), { code: 'bad_motion' });
  file = path.join(paths.documents, 'log.csv');
  assert.equal(await call('files', 'saveText', 'log.csv', 'a,b'), 'log.csv');
  assert.equal(fs.readFileSync(file, 'utf8'), 'a,b');
});

test('Studio files: a path is written without asking only if the user picked it', async (t) => {
  let target = '';
  const { call, paths, asked } = start(t, { answers: { saveFile: () => target || null } });
  fs.mkdirSync(paths.documents, { recursive: true });
  const other = path.join(paths.documents, 'other.hvs');
  assert.equal(await call('studio', 'saveProgram', { a: 1 }, other), null, 'asks, and the user cancels');
  assert.deepEqual([asked.length, asked[0].defaultPath, fs.existsSync(other)], [1, other, false]);
  target = path.join(paths.documents, 'mine.hvs');
  await call('studio', 'saveProgram', { a: 1 });
  await call('studio', 'saveProgram', { a: 2 }, target);
  assert.equal(asked.length, 2, 'not asked again');
  assert.deepEqual(JSON.parse(fs.readFileSync(target, 'utf8')), { a: 2 });
});

test('no updater outside Electron, and Electron is never loaded', async (t) => {
  const { call } = start(t);
  assert.deepEqual(await call('studio', 'updateCheck', false), { current: '9.9.9', newer: false, off: true, auto: true });
  await assert.rejects(call('studio', 'updateInstall'), { code: 'preview_only' });
  const loaded = Object.keys(require.cache);
  assert.ok(!loaded.some((f) => /[\\/]updater\.js$|node_modules[\\/]electron[\\/]/.test(f)));
});

test('download to the virtual controller; busy meanwhile', async (t) => {
  const { call, events } = start(t);
  await call('studio', 'connect', 'virtual');
  const motion = { name: 'hi', axes: 1, kind: 0, frames: [{ flag: 0, positions: [512], time: 100, delay: 0 }] };
  const job = call('studio', 'download', [{ name: 'hi', motion }]);
  await assert.rejects(call('studio', 'torque', true), { code: 'busy' });
  await job;
  assert.equal(events.filter((e) => e.event === 'download').at(-1)?.payload.step, 'quit');
  await call('studio', 'torque', true);
});

test('close: twice, with everything connected, in the middle of a job; then silence', async (t) => {
  const { backend, call, events, world } = start(t);
  world.plug('/pretend/ttyB', controller());
  await call('servo', 'connect', { kind: 'serial', path: A });
  await call('studio', 'connect', '/pretend/ttyB');
  await call('studio', 'fleetPractice', 'lite');
  const scan = backend.handle('servo', 'scan', [{}]);
  await sleep(50);
  const n = events.length;
  await Promise.all([backend.close(), backend.close()]);
  await scan;
  assert.deepEqual([world.openPorts(), backend.services.ports.list()], [[], []]);
  await sleep(150);
  assert.equal(events.length, n, 'the page hears nothing more');
  assert.equal(/** @type {any} */ (await backend.handle('servo', 'connect', [{ kind: 'sim' }])).code, 'closed');
});

test('preload: codes and details reach the page, only its own events, listeners come and go', async () => {
  /** @type {Map<string, Function[]>} */
  const wires = new Map();
  /** @type {any[]} */
  const calls = [];
  const window = /** @type {any} */ ({});
  /** @type {any[]} */
  const reported = [];
  const electron = {
    contextBridge: { executeInMainWorld: (/** @type {any} */ { func, args }) => func(...args) },
    ipcRenderer: {
      on: (/** @type {string} */ event, /** @type {Function} */ f) => { wires.set(event, [...wires.get(event) ?? [], f]); },
      invoke: async (/** @type {string} */ channel, /** @type {string} */ method, /** @type {any[]} */ args) => {
        calls.push([channel, method, args]);
        if (method === 'bad') return { ok: false, code: 'port_in_use', detail: 'taken', info: { owner: 'studio' } };
        if (method === 'dead') throw new Error('nobody there');
        return { ok: true, value: method };
      },
    },
  };
  const text = fs.readFileSync(path.join(__dirname, '../src/main/preload.js'), 'utf8');
  vm.runInNewContext(`(function (require, process, window, reportError) {${text}\n})`)(() => electron, { platform: 'win32' }, window, (/** @type {any} */ e) => reported.push(e));

  assert.deepEqual(Object.keys(window), ['studio', 'playground', 'robots', 'ports']);
  assert.equal(window.playground.platform, 'win32');
  assert.equal(await window.playground.files('loadSettings', 1), 'loadSettings');
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['files', 'loadSettings', [1]]]);
  await assert.rejects(window.ports.call('bad'), (/** @type {any} */ e) => e.code === 'port_in_use' && e.message === 'taken' && e.info.owner === 'studio');
  await assert.rejects(window.ports.call('dead'), (/** @type {any} */ e) => e.code === 'error' && e.message === 'nobody there');

  /** @type {any[]} */
  const got = [];
  const say = (/** @type {string} */ event, /** @type {any} */ payload) => wires.get(event)?.forEach((f) => f({}, payload));
  window.ports.on('ports', () => { throw new Error('oops'); });
  const off = window.ports.on('ports', (/** @type {any} */ p) => got.push(p));
  window.ports.on('states', (/** @type {any} */ p) => got.push(p))(); // not an event of this one
  say('ports', 1);
  off();
  off();
  say('ports', 2);
  say('states', 3);
  assert.deepEqual([got, reported.length], [[1], 2]);
  assert.throws(() => { 'use strict'; window.ports.call = null; });
});
