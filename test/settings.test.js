// @ts-check
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SettingsStore } = require('../src/main/settings');

/** @param {import('node:test').TestContext} t */
function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hovis-settings-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const json = (/** @type {string} */ file) => JSON.parse(fs.readFileSync(file, 'utf8'));

test('settings: kept on disk at once, unknown keys stay, the folder is made when needed', (t) => {
  const file = path.join(folder(t), 'new', 'settings.json');
  const store = new SettingsStore(file);
  assert.equal(store.get('fleet'), undefined);
  assert.deepEqual(store.get('fleet', []), []);
  store.set('fleet', [{ id: 'r1' }]);
  assert.deepEqual(json(file), { fleet: [{ id: 'r1' }] });

  fs.writeFileSync(file, JSON.stringify({ ...json(file), fromTheFuture: { a: 1 } }));
  const next = new SettingsStore(file);
  next.set('update', { auto: false });
  next.set('fleet', undefined);
  assert.deepEqual(json(file), { fromTheFuture: { a: 1 }, update: { auto: false } });
  assert.deepEqual(next.all(), json(file));
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['settings.json'], 'no temporary file is left');
});

test('settings: what get and all give out is a copy', (t) => {
  const store = new SettingsStore(path.join(folder(t), 'settings.json'));
  const mine = { list: [1] };
  store.set('x', mine);
  mine.list.push(2);
  store.get('x').list.push(3);
  store.all().x.list.push(4);
  assert.deepEqual(store.get('x'), { list: [1] });
});

test('settings: a write that fails leaves the old file whole', (t) => {
  const file = path.join(folder(t), 'settings.json');
  const store = new SettingsStore(file);
  store.set('a', 1);
  fs.mkdirSync(`${file}.tmp`); // the temporary file cannot be written now
  assert.throws(() => store.set('a', 2));
  assert.deepEqual(json(file), { a: 1 });
});

test('settings: a damaged file does not stop the app and is set aside', (t) => {
  const file = path.join(folder(t), 'settings.json');
  for (const text of ['{"fleet": [', '[]', 'null', '']) {
    fs.writeFileSync(file, text);
    const store = new SettingsStore(file);
    assert.deepEqual(store.all(), {});
    store.set('ok', true);
    assert.equal(fs.readFileSync(`${file}.broken`, 'utf8'), text);
    assert.deepEqual(json(file), { ok: true });
  }
});

test('settings: the old playground app is imported once, only what is known and sound', (t) => {
  const dir = folder(t);
  const old = path.join(dir, 'old.json');
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(old, JSON.stringify({
    lang: 'en', sound: false, speedMs: 'fast', meta: { 1: { name: 'Bob', emoji: '🐸' } }, lastPort: '/dev/x', lastBaud: 57600, window: [1, 2],
  }));
  fs.writeFileSync(file, JSON.stringify({ fleet: [{ id: 'r1' }] }));
  const store = new SettingsStore(file);
  store.importPlayground(old);
  const prefs = { lang: 'en', sound: false, meta: { 1: { name: 'Bob', emoji: '🐸' } }, lastPort: '/dev/x', lastBaud: 57600 };
  assert.deepEqual(json(file), { fleet: [{ id: 'r1' }], prefs });

  store.set('prefs', { lang: 'ko' });
  new SettingsStore(file).importPlayground(old);
  assert.deepEqual(json(file).prefs, { lang: 'ko' }, 'never a second time');
});

test('settings: no old app, or a broken one: nothing is written', (t) => {
  const dir = folder(t);
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(path.join(dir, 'broken.json'), '{');
  const store = new SettingsStore(file);
  store.importPlayground(path.join(dir, 'nothing.json'));
  store.importPlayground(path.join(dir, 'broken.json'));
  assert.equal(fs.existsSync(file), false);
});
