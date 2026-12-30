// @ts-check
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PortOwner, takeTurns } = require('../src/main/port-owner');
const { ServoService } = require('../src/main/servo-service');
const { StudioService } = require('../src/main/studio-service');
const { serialWorld, servos, controller, controllerWithMemory, silent } = require('./servo/fake-serial');

const A = '/pretend/ttyA';
const B = '/pretend/ttyB';
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const code = (/** @type {string} */ c, /** @type {any} */ info = undefined) => (/** @type {any} */ err) => {
  assert.equal(err.code, c, err.stack);
  if (info) assert.deepEqual(err.info, info);
  return true;
};

/**
 * The playground and the Studio on pretend cables. @param {import('node:test').TestContext} t
 * @param {Record<string, any>} plugged @param {{ virtualOnly?: boolean }} [options]
 */
function app(t, plugged, options = {}) {
  const world = serialWorld(plugged);
  const ports = new PortOwner({ ...options, SerialPort: world.SerialPort });
  /** @type {{ event: string, payload: any }[]} */
  const events = [];
  const send = (/** @type {string} */ event, /** @type {any} */ payload) => { events.push({ event, payload }); };
  const values = { drsimFolders: [] };
  const settings = /** @type {any} */ ({ get: (/** @type {string} */ k, /** @type {any} */ d) => values[k] ?? d, set() {}, all: () => ({}) });
  const servo = new ServoService(send, { ports });
  const studio = new StudioService({ send, host: /** @type {any} */ ({ version: '0' }), settings, ports });
  t.after(() => Promise.all([servo.close(), studio.close()]));
  const heard = (/** @type {string} */ event) => events.filter((e) => e.event === event).map((e) => e.payload);
  return { world, ports, servo, studio, heard };
}

test('one port, one owner: playground first, then Studio, and the other way round', async (t) => {
  const { world, ports, servo, studio } = app(t, { [A]: servos() });
  await servo.connect({ kind: 'serial', path: A });
  assert.deepEqual(ports.list(), [{ path: A, owner: 'playground' }]);
  assert.equal((await studio.listPorts())[0].owner, 'playground');
  await assert.rejects(studio.connect(A), code('port_in_use', { path: A, owner: 'playground' }));
  assert.equal(servo.info().connected, true, 'the playground keeps its connection');
  await servo.disconnect();
  assert.deepEqual(ports.list(), []);

  await studio.connect(A);
  assert.equal((await servo.listPorts())[0].owner, 'studio');
  await assert.rejects(servo.connect({ kind: 'serial', path: A }), code('port_in_use', { path: A, owner: 'studio' }));
  await assert.rejects(servo.scanBauds({ path: A }), code('port_in_use'));
  await assert.rejects(servo.matchBaud({ path: A, id: 1, fromBaud: 115200, toBaud: 57600 }), code('port_in_use'));
  await studio.disconnect();
  assert.deepEqual([ports.list(), world.openPorts()], [[], []]);
});

test('virtual servos and the virtual robot need no port', async (t) => {
  const { ports, servo, studio } = app(t, {});
  await servo.connect({ kind: 'sim' });
  await studio.connect('virtual');
  assert.deepEqual(ports.list(), []);
});

test('pulling the cable frees the port and tells the page once', async (t) => {
  const { world, ports, servo, studio, heard } = app(t, { [A]: servos(), [B]: controller() });
  await servo.connect({ kind: 'serial', path: A });
  await studio.connect(B);
  world.unplug(A);
  world.unplug(B);
  await sleep(20);
  assert.deepEqual(ports.list(), []);
  assert.deepEqual(heard('disconnected'), ['unplugged']);
  assert.equal(heard('connection').at(-1), null);
  assert.equal(studio.connection(), null);
  world.plug(A, servos());
  await servo.connect({ kind: 'serial', path: A });
  assert.deepEqual((await servo.scan({ ids: [0, 1, 2] })).map((s) => s.id), [1, 2]);
});

test('servos that share an ID are reported, not lost; one garbled answer is not a clash', async (t) => {
  const device = servos();
  const { answer } = device;
  let noise = 1;
  device.answer = (bytes) => answer(bytes).map((reply) => {
    if (reply[3] === 2 || (reply[3] === 3 && noise-- > 0)) reply[5] ^= 0x54; // two talk at once: the checksum is wrong
    return reply;
  });
  const { servo } = app(t, { [A]: device });
  await servo.connect({ kind: 'serial', path: A });
  assert.deepEqual((await servo.scan({ ids: [0, 1, 2, 3, 4] })).map((s) => s.id), [1, 3]);
  assert.deepEqual(servo.scanClashes(), [2]);
  await assert.rejects(servo.addServo(2), code('id_clash'));
  await assert.rejects(servo.addServo(9), code('no_answer'));
  await assert.rejects(servo.changeId(1, 2), /id_taken/);
  await servo.scan({ ids: [1] });
  assert.deepEqual(servo.scanClashes(), []);
  await servo.disconnect();
  const speeds = await servo.scanBauds({ path: A, bauds: [57600, 115200] });
  assert.deepEqual(speeds.map((r) => [r.baud, r.found.map((s) => s.id), r.clashes]), [[115200, [1, 3], [2]]]);
});

test('a port that breaks while writing: an error for the caller, the port is free, nothing hangs', async (t) => {
  const device = servos();
  const { ports, servo, studio, heard } = app(t, { [A]: device, [B]: controller({ writeError: 'EIO: write failed' }) });
  await servo.connect({ kind: 'serial', path: A });
  await servo.scan({ ids: [1] });
  device.writeError = 'EIO: write failed';
  await assert.rejects(servo.move(1, 10, 100), code('io_error'));
  await studio.connect(B);
  await assert.rejects(studio.torque(true));
  await sleep(20);
  assert.deepEqual(ports.list(), []);
  assert.deepEqual(heard('disconnected'), ['io_error']);
  assert.equal(heard('connection').at(-1), null);
});

test('a port that does not open is not kept', async (t) => {
  const { ports, servo, studio } = app(t, { [A]: servos({ openError: 'Error: Permission denied, cannot open' }) });
  await assert.rejects(servo.connect({ kind: 'serial', path: A }), code('permission'));
  await assert.rejects(servo.connect({ kind: 'serial', path: B }), code('not_found'));
  await assert.rejects(servo.connect({ kind: 'serial', path: A, baud: Number('fast') }));
  await assert.rejects(servo.scanBauds({ path: A }), code('permission'));
  await assert.rejects(studio.connect(A), code('permission'));
  await assert.rejects(studio.connect(B), code('not_found'));
  assert.deepEqual(ports.list(), []);
});

test('finding a robot says why when a port cannot even be opened, but only if nothing answers', async (t) => {
  const { world, ports, studio } = app(t, { [A]: servos({ openError: 'Error: Permission denied, cannot open' }) });
  await assert.rejects(studio.findRobot(), code('permission'));
  world.plug(A, controller({ openError: 'Error Resource temporarily unavailable Cannot lock port' }));
  await assert.rejects(studio.findRobot(), code('port_busy')); // not 'busy': that is a robot at work in the Studio
  await assert.rejects(studio.connect(A), code('port_busy'));
  assert.deepEqual(ports.list(), []);
  world.plug(B, controller());
  assert.equal((await studio.findRobot())?.path, B);
});

/** Three motions long enough to be in the middle of. */
const MOTIONS = ['one', 'two', 'three'].map((name) => ({
  name, motion: { name, axes: 1, kind: 0, frames: Array.from({ length: 40 }, () => ({ flag: 0, positions: [512], time: 100, delay: 0 })) },
}));

test('nobody cuts a download: connecting, disconnecting and finding a robot have to wait', async (t) => {
  const device = controllerWithMemory();
  const { world, ports, studio, heard } = app(t, { [A]: device, [B]: controller() });
  await studio.connect(A);
  const job = studio.download(MOTIONS);
  while (!heard('download').some((p) => p.step === 'motion' && p.done === 1)) await sleep(1);
  for (const cut of [() => studio.disconnect(), () => studio.connect(B), () => studio.connect('virtual'), () => studio.findRobot(), () => ports.free(A)]) {
    await assert.rejects(cut(), code('busy', { owner: 'studio' }));
  }
  assert.deepEqual((await job).map((m) => m.name.trim()), ['one', 'two', 'three']);
  assert.equal(device.mode, 'normal');
  assert.deepEqual([studio.connection()?.path, world.openPorts()], [A, [A]]);
  await studio.disconnect();
});

test('the cable comes out during a download: that is what the user hears', async (t) => {
  const { world, ports, studio, heard } = app(t, { [A]: controllerWithMemory() });
  await studio.connect(A);
  const job = studio.download(MOTIONS);
  while (!heard('download').some((p) => p.step === 'motion' && p.done === 1)) await sleep(1);
  world.unplug(A);
  await assert.rejects(job, code('unplugged', { path: A }));
  await sleep(20);
  assert.deepEqual([studio.connection(), heard('connection').at(-1), ports.list()], [null, null, []]);
});

test('hand-over: the Studio takes the cable from the playground and back', async (t) => {
  const { world, ports, servo, studio, heard } = app(t, { [A]: servos() });
  await servo.connect({ kind: 'serial', path: A });
  await ports.free(A);
  assert.deepEqual([ports.list(), world.openPorts()], [[], []]);
  assert.deepEqual(heard('disconnected'), ['port_taken']);
  await studio.connect(A);

  studio.busy = true; // in the middle of a download
  await assert.rejects(ports.free(A), code('busy', { owner: 'studio' }));
  assert.deepEqual(ports.list(), [{ path: A, owner: 'studio' }]);
  studio.busy = false;
  await ports.free(A);
  await ports.free(A); // nobody has it any more: fine
  assert.equal(studio.connection(), null);
  await servo.connect({ kind: 'serial', path: A });
});

test('a speed search gives way: to stopScan, to another connection, to the Studio', async (t) => {
  const { world, ports, servo, heard } = app(t, { [A]: silent() });
  for (const interrupt of [() => servo.stopScan(), () => servo.connect({ kind: 'sim' }), () => ports.free(A)]) {
    const search = servo.scanBauds({ path: A });
    await sleep(60);
    assert.deepEqual(world.openPorts(), [A]);
    await interrupt();
    assert.deepEqual(await search, []);
    assert.deepEqual([ports.list(), world.openPorts()], [[], []]);
  }
  assert.deepEqual(heard('disconnected'), [], 'the page had no connection to lose');
});

test('the speed search finds the servos and matchBaud leaves the port free', async (t) => {
  const { world, ports, servo } = app(t, { [A]: servos({ baud: 57600 }) });
  const found = await servo.scanBauds({ path: A, bauds: [57600] });
  assert.deepEqual(found.map((r) => [r.baud, r.found.map((s) => s.id)]), [[57600, [1, 2, 3]]]);
  await assert.rejects(servo.matchBaud({ path: A, id: 9, fromBaud: 57600, toBaud: 115200 }), code('no_answer'));
  await assert.rejects(servo.matchBaud({ path: A, id: 1, fromBaud: 57600, toBaud: 1 }), code('baud_unsupported'));
  assert.deepEqual([ports.list(), world.openPorts()], [[], []]);
});

test('connecting twice at once and disconnecting in between leaves one connection and one claim', async (t) => {
  const { world, ports, servo, studio } = app(t, { [A]: servos(), [B]: controller() });
  await Promise.all([servo.connect({ kind: 'serial', path: A }), servo.connect({ kind: 'serial', path: A })]);
  await Promise.all([studio.connect(B), studio.disconnect(), studio.connect(B)]);
  assert.deepEqual(world.openPorts().sort(), [A, B]);
  assert.equal(ports.list().length, 2);
  await Promise.all([servo.connect({ kind: 'serial', path: A }), servo.disconnect(), servo.disconnect()]);
  assert.deepEqual(ports.list(), [{ path: B, owner: 'studio' }]);
});

test("findRobot finds the controller and leaves the playground's cable alone", async (t) => {
  const { world, servo, studio } = app(t, { [A]: servos(), [B]: controller() });
  await servo.connect({ kind: 'serial', path: A });
  world.history.length = 0;
  assert.deepEqual(await studio.findRobot(), { path: B, baud: 115200, skipped: [A] });
  assert.deepEqual(studio.connection(), { path: B, virtual: false });
  assert.ok(world.history.every((h) => h.startsWith(B)), 'the playground port was never opened');
  world.unplug(B);
  assert.deepEqual(await studio.findRobot(), { path: null, skipped: [A] });
  await servo.disconnect();
  world.unplug(A);
  assert.equal(await studio.findRobot(), null);
});

test('two names of one port are one port', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hovis-ports-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const device = path.join(dir, 'ttyUSB0');
  const byId = path.join(dir, 'usb-FTDI_A1');
  fs.writeFileSync(device, '');
  try {
    fs.symlinkSync(device, byId);
  } catch {
    t.skip('no symbolic links here (Windows without the right)');
    return;
  }
  const { ports, servo, studio } = app(t, { [device]: servos() });
  await servo.connect({ kind: 'serial', path: byId });
  assert.equal(ports.ownerOf(device), 'playground');
  await assert.rejects(studio.connect(device), code('port_in_use'));
  fs.rmSync(byId); // unplugged: the names are gone before the port is closed
  fs.rmSync(device);
  await servo.disconnect();
  assert.deepEqual(ports.list(), []);
});

test('COM ports: capitals and the long form do not matter', () => {
  const ports = new PortOwner();
  ports.claim('COM3', 'studio');
  assert.equal(ports.ownerOf('com3'), 'studio');
  assert.equal(ports.ownerOf('\\\\.\\COM3'), 'studio');
  assert.equal(ports.ownerOf('COM30'), null);
  ports.release('com3', 'playground'); // not theirs
  assert.equal(ports.ownerOf('COM3'), 'studio');
  ports.release('com3', 'studio');
  assert.deepEqual(ports.list(), []);
});

test('virtual only: every way to a real port is closed, virtual ones stay open', async (t) => {
  const { world, ports, servo, studio } = app(t, { [A]: servos() }, { virtualOnly: true });
  assert.deepEqual([await servo.listPorts(), await studio.listPorts()], [[], []]);
  const attempts = [
    () => servo.connect({ kind: 'serial', path: A }), () => servo.scanBauds({ path: A }),
    () => servo.matchBaud({ path: A, id: 1, fromBaud: 115200, toBaud: 57600 }),
    () => studio.connect(A), () => studio.findRobot(), () => ports.claim(A, 'studio'), () => ports.SerialPort,
  ];
  for (const attempt of attempts) await assert.rejects(async () => attempt(), code('virtual_only'));
  assert.deepEqual([world.history, ports.list()], [[], []]);
  assert.equal((await servo.connect({ kind: 'sim' })).connected, true);
  assert.deepEqual(await studio.connect('virtual'), { path: 'virtual', virtual: true });
});

test('takeTurns: one after another, a failed job does not stop the next, newer ones supersede', async () => {
  const inTurn = takeTurns();
  /** @type {string[]} */
  const order = [];
  const first = inTurn(async (superseded) => {
    order.push('first');
    await sleep(5);
    order.push(`superseded ${superseded()}`);
    throw new Error('no luck');
  });
  const second = inTurn(async () => { order.push('second'); return 2; });
  await assert.rejects(first);
  assert.equal(await second, 2);
  assert.deepEqual(order, ['first', 'superseded true', 'second']);
});
