'use strict';
// The browser preview: the real page over HTTP, closed to other web pages, without any way to a real port.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { startPreview, previewHost, askedPort } = require('../scripts/preview');
const { createPreviewServer } = require('../scripts/preview/server');
const wire = require('../scripts/preview/wire');

const ROOT = path.join(__dirname, '..');
const PAGE = '/src/renderer/index.html';
const CALL = { 'content-type': 'application/json', 'x-hovis-preview': '1' };

/** Not fetch(): it tidies up addresses and does not let us lie about the Host. */
function request(port, target, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: target, method, agent: false, headers: { host: `localhost:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

async function call(port, channel, method, ...args) {
  const r = await request(port, `/api/${channel}`, { method: 'POST', headers: CALL, body: wire.encode({ method, args }) });
  assert.equal(r.status, 200, r.text);
  return wire.decode(r.text);
}

/** As much of EventSource as bridge.js uses. */
function eventSourceFor(port) {
  return class {
    constructor(address) {
      this.listeners = {};
      this.req = http.get({ host: '127.0.0.1', port, path: address, agent: false, headers: { host: 'localhost:1' } }, (res) => {
        let rest = '';
        res.setEncoding('utf8');
        res.on('data', (text) => {
          const parts = (rest + text).split('\n\n');
          rest = parts.pop();
          for (const part of parts) {
            const [, type, data] = /^event: (\w+)\ndata: (.*)$/.exec(part);
            for (const cb of this.listeners[type] ?? []) cb({ data });
          }
        });
        res.on('close', () => this.onerror?.());
      });
      this.req.on('error', () => this.onerror?.());
    }

    addEventListener(type, cb) { (this.listeners[type] ??= []).push(cb); }

    close() { this.onerror = null; this.req.destroy(); }
  };
}

const until = async (ready, what, ms = 4000) => {
  const end = Date.now() + ms;
  while (!ready()) {
    assert.ok(Date.now() < end, `in time: ${what}`);
    await new Promise((r) => { setTimeout(r, 10); });
  }
};

/** A browser tab without a browser: runs the served bridge script, with just enough of a page around it. */
async function openTab(t, port) {
  const { text } = await request(port, '/preview/bridge.js');
  const timers = new Set();
  const notices = [];
  const element = () => ({
    style: {}, dataset: {}, children: [], setAttribute() {}, addEventListener() {}, remove() { notices.length = 0; },
    append(...c) { this.children.push(...c); },
  });
  const sources = [];
  const Base = eventSourceFor(port);
  const page = {
    console, URLSearchParams, Date, setTimeout, clearTimeout, atob, btoa,
    setInterval: (...a) => { const id = setInterval(...a); timers.add(id); return id; },
    EventSource: class extends Base { constructor(a) { super(a); sources.push(this); } },
    document: { documentElement: { lang: 'ko', append: (box) => notices.push(box) }, createElement: element },
    addEventListener() {}, location: { reload() {} },
    fetch: (address, options) => fetch(`http://127.0.0.1:${port}${address}`, options),
  };
  page.window = page;
  page.globalThis = page;
  vm.runInContext(text, vm.createContext(page));
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    timers.forEach(clearInterval);
    page.EventSource = class { addEventListener() {} close() {} };
    sources.forEach((s) => s.close());
  };
  t.after(close);
  return { window: page, notices, close };
}

/** The whole preview with the app's real services, on any free port and in a folder of its own. */
async function preview(t) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hovis-preview-test-'));
  const p = await startPreview({ port: 0, profile });
  t.after(async () => { await p.close(); fs.rmSync(profile, { recursive: true, force: true }); });
  return p;
}

/** Only the web server, with a pretend backend. */
async function webOnly(t, handle = async () => ({ ok: true, value: null })) {
  const web = createPreviewServer({ root: ROOT, handle });
  await new Promise((resolve) => { web.server.listen(0, '127.0.0.1', resolve); });
  t.after(() => web.close());
  return { ...web, port: web.server.address().port };
}

test('the page comes with the bridge in front and the rules of the app', async (t) => {
  const { port } = await webOnly(t);
  const start = await request(port, '/');
  assert.equal(start.status, 302);
  assert.equal(new URL(start.headers.location, 'http://localhost/').pathname, PAGE);
  assert.equal(new URL(start.headers.location, 'http://localhost/proxy/4273/').pathname, `/proxy/4273${PAGE}`, 'also below a folder');
  const page = await request(port, PAGE);
  assert.equal(page.status, 200);
  assert.match(page.headers['content-type'], /^text\/html/);
  assert.equal(page.headers['x-content-type-options'], 'nosniff');
  assert.equal(page.headers['x-frame-options'], undefined, "VS Code's Simple Browser shows it in a frame");
  const policy = /content="(default-src[^"]+)"/.exec(fs.readFileSync(path.join(ROOT, PAGE), 'utf8'))[1];
  assert.equal(page.headers['content-security-policy'], policy.replace(/\s+/g, ' '));
  const bridge = /<script src="([^"]*)">/.exec(page.text)[1]; // first script of all
  assert.equal(new URL(bridge, `http://localhost${PAGE}`).pathname, '/preview/bridge.js');
  assert.equal(new URL(bridge, `http://localhost/proxy/4273${PAGE}`).pathname, '/proxy/4273/preview/bridge.js');
  assert.equal((await request(port, PAGE, { headers: { 'if-none-match': page.headers.etag } })).status, 304);
  assert.equal((await request(port, PAGE, { method: 'HEAD' })).text, '');
});

test('everything the page loads is served with the right type', async (t) => {
  const { port } = await webOnly(t);
  const types = { js: /^text\/javascript/, css: /^text\/css/, svg: /^image\/svg/, png: /^image\/png/ };
  const seen = new Set();
  const todo = [PAGE];
  while (todo.length) {
    const address = todo.pop();
    if (seen.has(address)) continue;
    seen.add(address);
    const r = await request(port, address);
    assert.equal(r.status, 200, `${address} is served`);
    const kind = address.split('.').pop();
    if (types[kind]) assert.match(r.headers['content-type'], types[kind], address);
    let links = [];
    if (kind === 'html') links = [...r.text.matchAll(/<(?:script|link|img)[^>]*\s(?:src|href)="([^"]+)"/g)];
    // Only our own files and three.js are modules; the big Blockly files import nothing.
    const code = r.text.replace(/\/\*[\s\S]*?\*\//g, ''); // types in comments also say import()
    if (kind === 'js' && !address.includes('/blockly/')) links = [...code.matchAll(/(?:^|[;\n}])\s*(?:import|export)\b[^;'"]*?(?:from\s*)?['"](\.\.?\/[^'"]+)['"]|\bimport\(\s*['"](\.\.?\/[^'"]+)['"]/g)];
    if (kind === 'css') links = [...r.text.matchAll(/url\(\s*['"]?(?!data:|#)([^'")]+)/g)];
    for (const m of links) todo.push(new URL(m[1] ?? m[2], `http://x${address}`).pathname);
  }
  for (const must of ['/node_modules/three/build/three.core.js', '/src/renderer/js/playground/screens/teach.js', '/src/core/design.js', '/src/renderer/css/studio.css']) {
    assert.ok(seen.has(must), `${must} was followed`);
  }
  assert.ok(seen.size > 45, `${seen.size} files`);
  for (const file of fs.readdirSync(path.join(ROOT, 'node_modules/blockly/media'))) {
    assert.equal((await request(port, `/node_modules/blockly/media/${file}`)).status, 200, file);
  }
});

test('nothing else of the computer can be read', async (t) => {
  const { port } = await webOnly(t);
  for (const target of [
    '/package.json', '/src/main/main.js', '/scripts/preview.js', '/.git/config', '/node_modules/yaml/package.json',
    '/src/renderer/../../package.json', '/src/renderer/%2e%2e/%2e%2e/package.json', '/src/renderer/..%2f..%2fpackage.json',
    '/src/renderer/..%5c..%5cpackage.json', '/src/renderer/js', '/src/renderer/', '/src/renderer//index.html', '//etc/passwd',
    '/src/renderer/index.html%00.js', '/src/renderer/C:%5cx.js', '/src/renderer/%', 'http://localhost/package.json', '/src/renderer/nothing.js',
  ]) {
    const r = await request(port, target);
    assert.ok(r.status === 404 || r.status === 400, `${target}: ${r.status}`);
    assert.doesNotMatch(r.text, /"dependencies"|root:/, target);
  }
});

test('a link inside the page folder does not lead out of it', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hovis-preview-link-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'src/renderer'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, PAGE), path.join(root, PAGE));
  fs.writeFileSync(path.join(root, 'secret.js'), 'secret');
  try { fs.symlinkSync(path.join(root, 'secret.js'), path.join(root, 'src/renderer/link.js')); } catch { return t.skip('no links here'); }
  const web = createPreviewServer({ root, handle: async () => ({ ok: true }) });
  await new Promise((resolve) => { web.server.listen(0, '127.0.0.1', resolve); });
  t.after(() => web.close());
  const { port } = web.server.address();
  assert.equal((await request(port, PAGE)).status, 200);
  assert.equal((await request(port, '/src/renderer/link.js')).status, 404);
  return undefined;
});

test('other web pages cannot use it', async (t) => {
  let calls = 0;
  const { port } = await webOnly(t, async () => { calls += 1; return { ok: true, value: 1 }; });
  for (const host of ['evil.example', `evil.example:${port}`, 'localhost.evil.example', '127.0.0.1.evil.example', '192.168.0.5:4273']) {
    assert.equal((await request(port, PAGE, { headers: { host } })).status, 403, `Host ${host}`);
    assert.equal((await request(port, '/api/studio', { method: 'POST', headers: { ...CALL, host }, body: '{"method":"x","args":[]}' })).status, 403);
    assert.equal((await request(port, '/events', { headers: { host } })).status, 403);
  }
  // VS Code may forward the port to another number.
  for (const host of ['localhost', 'localhost:9999', '127.0.0.1:1', '[::1]:5000', 'LOCALHOST:80']) {
    assert.equal((await request(port, PAGE, { headers: { host } })).status, 200, `Host ${host}`);
  }
  const body = '{"method":"x","args":[]}';
  const post = (headers) => request(port, '/api/studio', { method: 'POST', headers, body });
  assert.equal((await post({ 'content-type': 'application/json' })).status, 403, 'without our header');
  assert.equal((await post({ 'content-type': 'text/plain', 'x-hovis-preview': '1' })).status, 403, 'as a form could send it');
  const asked = await request(port, '/api/studio', { method: 'OPTIONS', headers: { origin: 'http://evil.example', 'access-control-request-headers': 'x-hovis-preview' } });
  assert.equal(asked.status, 405);
  assert.equal(asked.headers['access-control-allow-origin'], undefined);
  assert.equal((await request(port, '/events', { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal(calls, 0);
  assert.equal((await post(CALL)).status, 200);
  assert.equal(calls, 1);
});

test('broken and huge requests are refused and the server goes on', async (t) => {
  const { port } = await webOnly(t, async (channel) => { if (channel === 'bad') throw new Error('oops'); return { ok: true, value: channel }; });
  for (const body of ['', '{', 'null', '[]', '{"method":1,"args":[]}', '{"method":"x"}', '{"method":"x","args":{"$":"toString","v":""}}']) {
    assert.equal((await request(port, '/api/studio', { method: 'POST', headers: CALL, body })).status, 400, body);
  }
  const huge = await request(port, '/api/studio', { method: 'POST', headers: CALL, body: Buffer.alloc(33 * 1024 * 1024, 32) }).catch((e) => e);
  assert.ok(huge.status === 413 || huge.code === 'ECONNRESET' || huge.code === 'EPIPE', String(huge.status ?? huge.code));
  assert.equal((await request(port, '/api/studio')).status, 405);
  assert.equal((await request(port, '/api/')).status, 404);
  const quiet = t.mock.method(console, 'error', () => undefined);
  assert.deepEqual(await call(port, 'bad', 'x'), { ok: false, code: 'error', detail: 'oops' });
  assert.equal(quiet.mock.callCount(), 1);
  assert.deepEqual(await call(port, 'studio', 'x'), { ok: true, value: 'studio' });
});

test('values arrive as they were sent', () => {
  const mesh = new Float32Array(300000).map((_, i) => i / 7);
  const value = {
    mesh, part: mesh.subarray(3, 5), bytes: Buffer.from([1, 2, 255]), f64: new Float64Array([0.1]), list: [1, undefined, null, NaN, -Infinity],
    map: new Map([['a', new Set([1])]]), date: new Date(5), odd: { $: 'f32', v: 'text' }, text: '한글 🤖\n\n',
  };
  const back = wire.decode(wire.encode(value));
  assert.ok(back.mesh instanceof Float32Array);
  assert.deepEqual(back, { ...value, bytes: new Uint8Array([1, 2, 255]) });
  assert.equal(wire.decode(wire.encode(undefined)), undefined);
  assert.throws(() => wire.encode({ f() {} }), TypeError);
  assert.equal(wire.decode('{"__proto__":{"x":1}}').x, undefined);
});

test('no real port can be reached, whatever the page asks', async (t) => {
  const { port, backend } = await preview(t);
  const info = await call(port, 'ports', 'info');
  assert.equal(info.value.virtualOnly, true);
  assert.equal(info.value.kind, 'preview');
  for (const real of ['/dev/hovis-no-such-port', 'COM77']) {
    assert.equal((await call(port, 'studio', 'connect', real, 115200)).code, 'virtual_only', `studio ${real}`);
    assert.equal((await call(port, 'servo', 'connect', real, 115200)).code, 'virtual_only', `servo ${real}`);
  }
  assert.deepEqual((await call(port, 'servo', 'listPorts')).value.filter((p) => !p.virtual), []);
  assert.deepEqual(backend.services.ports.list(), []);
});

test('no robot on the network can be reached either, but the virtual ones can', async (t) => {
  const { port, backend } = await preview(t);
  let visits = 0;
  const robot = http.createServer().on('connection', (s) => { visits += 1; s.destroy(); });
  await new Promise((resolve) => { robot.listen(0, '127.0.0.1', resolve); });
  t.after(() => robot.close());
  const address = `127.0.0.1:${robot.address().port}`;
  assert.equal((await call(port, 'robots', 'connect', { id: 'arm_s', kind: 'ros', address })).code, 'virtual_only');
  assert.equal((await call(port, 'studio', 'fleetAdd', { name: 'x', model: 'lite', address })).code, 'virtual_only');
  const saved = backend.services.studio.fleet.add({ name: 'x', model: 'lite', address }); // from an older settings file
  assert.equal((await call(port, 'studio', 'fleetConnect', saved.id)).code, 'virtual_only');
  assert.equal(visits, 0);

  const linked = await call(port, 'robots', 'connect', { id: 'arm_s', kind: 'virtual' });
  assert.equal(linked.value?.kind, 'virtual', linked.detail);
  const practice = await call(port, 'studio', 'fleetPractice', 'lite');
  assert.equal(practice.ok, true, practice.detail);
  assert.equal((await call(port, 'studio', 'fleetConnect', practice.value.id)).ok, true);
});

test('file windows are for the app; the preview writes in its own folder only', async (t) => {
  const { port, profile } = await preview(t);
  assert.equal((await call(port, 'studio', 'openMotion')).code, 'preview_only');
  assert.equal((await call(port, 'files', 'saveSettings', { lang: 'en' })).ok, true);
  assert.equal((await call(port, 'files', 'loadSettings')).value.lang, 'en');
  assert.match(fs.readFileSync(path.join(profile, 'settings', 'settings.json'), 'utf8'), /"lang"/);
  for (const dir of Object.values(previewHost(profile).paths)) assert.ok(dir.startsWith(profile + path.sep), dir);
});

test('the bridge gives the page the four objects of the app', async (t) => {
  const { port } = await preview(t);
  const { window } = await openTab(t, port);
  assert.ok(['studio', 'playground', 'robots', 'ports'].every((name) => typeof window[name].call === 'function' && typeof window[name].on === 'function'));
  assert.equal(window.playground.platform, process.platform);
  assert.equal((await window.ports.call('info')).kind, 'preview');
  await assert.rejects(window.playground.call('connect', '/dev/hovis-no-such-port', 115200), (e) => e.code === 'virtual_only');
  await assert.rejects(window.studio.call('constructor'), (e) => e.code === 'unknown_method');
});

test('events and typed arrays reach every open tab, before the reply that follows them', async (t) => {
  const web = await webOnly(t, async (_channel, method) => {
    if (method === 'work') for (let i = 1; i <= 50; i += 1) web.send('robot', { i, mesh: new Float32Array([i, 0.5]) });
    return { ok: true, value: { mesh: new Float32Array(200000).fill(0.25), none: undefined } };
  });
  const tabs = [await openTab(t, web.port), await openTab(t, web.port)];
  const got = tabs.map(() => []);
  const offs = tabs.map((tab, i) => tab.window.robots.on('robot', (p) => got[i].push(p)));
  await Promise.all(tabs.map((tab) => tab.window.ports.call('info'))); // both listen now
  const { mesh } = await tabs[0].window.robots.call('work');
  assert.equal(mesh.constructor.name, 'Float32Array');
  assert.equal(mesh.length, 200000);
  assert.equal(got[0].length, 50, 'all of them before the reply');
  await until(() => got[1].length === 50, 'the other tab');
  assert.deepEqual(got[1].map((p) => p.i), Array.from({ length: 50 }, (_, i) => i + 1));
  assert.equal(got[1][1].mesh[0], 2);
  offs[0]();
  await tabs[0].window.robots.call('work');
  assert.equal(got[0].length, 50, 'nothing after unsubscribing');
});

test('a stopped server is told to the user, and a new one is found again', async (t) => {
  const web = await webOnly(t);
  const tab = await openTab(t, web.port);
  await tab.window.ports.call('info');
  assert.equal(tab.notices.length, 0);
  const { port } = web;
  await web.close();
  await until(() => tab.notices[0]?.dataset.kind === 'gone', 'the notice');
  assert.match(tab.notices[0].children[0].textContent, /npm run preview/);
  await assert.rejects(tab.window.studio.call('listRobots'), (e) => e.code === 'preview_gone' && /미리보기 서버/.test(e.message));

  const next = createPreviewServer({ root: ROOT, handle: async () => ({ ok: true, value: 'new' }) });
  await new Promise((resolve, reject) => { next.server.on('error', reject); next.server.listen(port, '127.0.0.1', resolve); });
  t.after(() => next.close());
  await until(() => tab.notices[0]?.dataset.kind === 'restarted', 'the notice of the new server');
  assert.equal(await tab.window.studio.call('x'), 'new');
});

test('one browser cannot use up all its connections with tabs', async (t) => {
  const { port } = await webOnly(t);
  const Source = eventSourceFor(port);
  const open = () => new Promise((resolve) => {
    const s = new Source('/events?browser=me');
    s.addEventListener('hello', () => resolve({ s, kind: 'hello' }));
    s.addEventListener('full', () => resolve({ s, kind: 'full' }));
  });
  const tabs = [];
  for (let i = 0; i < 6; i += 1) tabs.push(await open());
  t.after(() => tabs.forEach(({ s }) => s.close()));
  assert.deepEqual(tabs.map((x) => x.kind), ['hello', 'hello', 'hello', 'hello', 'hello', 'full']);
  tabs[0].s.close();
  await new Promise((r) => { setTimeout(r, 50); });
  const again = await open();
  tabs.push(again);
  assert.equal(again.kind, 'hello', 'a closed tab makes room');
});

test('takes the next port when one is in use, and closes twice without trouble', async (t) => {
  const first = await preview(t);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hovis-preview-test-'));
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }));
  const second = await startPreview({ port: first.port, profile });
  assert.ok(second.port > first.port);
  assert.equal(second.url, `http://localhost:${second.port}/`);
  await Promise.all([second.close(), second.close()]);
  // The port is free: somebody else can have it. (Asking it for a page is no proof on Windows, where the
  // question may leave from this very port and then answers itself.)
  const next = http.createServer();
  await new Promise((resolve, reject) => { next.once('error', reject).listen(second.port, '127.0.0.1', () => resolve(undefined)); });
  await new Promise((resolve) => { next.close(resolve); });
});

test('the port on the command line', () => {
  assert.equal(askedPort([]), 4273);
  assert.equal(askedPort(['4300']), 4300);
  assert.equal(askedPort(['port=4300']), 4300);
  assert.equal(askedPort(['--port=4300']), 4300);
  for (const bad of [['x'], ['0'], ['70000'], ['--real'], ['1', '2']]) assert.throws(() => askedPort(bad), /포트 번호/);
});
