// @ts-check
'use strict';
/**
 * What StudioBridge.kt gives the page, over a real folder and real TCP connections, and a USB plug the test
 * can put things into. Runs the packed studio-android.js the way the WebView does.
 */
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const vm = require('node:vm');
const { bundle, dataFiles } = require('../../scripts/android-bundle');

const HAS_YAML = (() => { try { require.resolve('yaml'); return true; } catch { return false; } })();
const CODE = new vm.Script(bundle({ allowMissing: HAS_YAML ? [] : ['yaml'] }), { filename: 'studio-android.js' });
const FILES = new vm.Script(dataFiles(), { filename: 'studio-files.js' });

/**
 * @param {string} root an empty folder
 * @param {{ adapters?: Record<string, { info?: any, denied?: boolean, onWrite: (bytes: Buffer, say: (b: Buffer) => void) => void }> }} [options]
 */
function startPhone(root, { adapters = {} } = {}) {
  /** @type {any} */
  let window = null;
  const folder = (/** @type {string} */ n) => { const d = path.join(root, n); fs.mkdirSync(d, { recursive: true }); return d.replaceAll('\\', '/'); }; // a phone has /, wherever the test runs
  const folders = { userData: folder('settings'), appData: folder('appdata'), documents: folder('documents'), downloads: folder('downloads'), temp: folder('temp') };
  /** @type {Map<number, any>} */
  const streams = new Map();
  /** @type {Record<string, any>} what the next file window answers */
  const answers = { openFiles: [], saveFile: null, pickFolder: null, ask: true };
  /** @type {{ method: string, args: any }[]} */
  const asked = [];
  let next = 1;

  const later = (/** @type {() => void} */ job) => setTimeout(job, 0);
  const reply = (/** @type {number} */ token, /** @type {boolean} */ ok, /** @type {any} */ value) => later(() => window.HovisNativeHost.reply(token, ok, value));
  const event = (/** @type {string} */ name, /** @type {any} */ payload) => later(() => window.HovisNativeHost.event(name, payload));
  const say = (/** @type {number} */ id, /** @type {Buffer} */ b) => event('stream', { id, data: b.toString('base64') });
  /** @param {() => any} job */
  const guard = (job) => {
    try { return job() ?? ''; } catch (/** @type {any} */ e) { return `!${e.code ?? 'EIO'} ${e.message}`; }
  };
  const inside = (/** @type {string} */ p) => {
    if (!path.resolve(p).startsWith(root)) throw Object.assign(new Error(p), { code: 'EACCES' });
    return p;
  };

  /** @type {Record<string, (args: any, token: number) => any>} */
  const later_calls = {
    serialList: () => Object.entries(adapters).map(([key, a]) => ({ key, driver: 'FTDI', vendorId: '0403', productId: '6001', ...a.info })),
    serialOpen: ({ key }) => {
      const a = adapters[key];
      if (!a) throw Object.assign(new Error('File not found'), { code: 'not_found' });
      if (a.denied) throw Object.assign(new Error('Permission denied'), { code: 'permission' });
      const id = next++;
      streams.set(id, { start() {}, write: async (/** @type {Buffer} */ b) => a.onWrite(b, (r) => say(id, r)), close() {} });
      return { id };
    },
    tcpOpen: ({ host, port }) => new Promise((resolve, reject) => {
      const socket = net.connect(port, host);
      socket.once('error', (e) => reject(Object.assign(e, { code: 'unreachable' })));
      socket.once('connect', () => {
        const id = next++;
        streams.set(id, {
          start() {
            socket.on('data', (b) => say(id, b));
            socket.on('close', () => event('stream', { id, closed: 'closed' }));
          },
          write: (/** @type {Buffer} */ b) => new Promise((r) => { socket.write(b, () => r(undefined)); }),
          close: () => socket.destroy(),
        });
        resolve({ id });
      });
    }),
  };

  const HovisNative = {
    info: () => JSON.stringify({ version: '9.9.9', folders }),
    fsRead: (/** @type {string} */ p) => guard(() => fs.readFileSync(inside(p)).toString('base64')),
    fsWrite: (/** @type {string} */ p, /** @type {string} */ b) => guard(() => { fs.writeFileSync(inside(p), Buffer.from(b, 'base64')); }),
    fsStat: (/** @type {string} */ p) => guard(() => JSON.stringify({ dir: fs.statSync(inside(p)).isDirectory() })),
    fsList: (/** @type {string} */ p) => guard(() => JSON.stringify(fs.readdirSync(inside(p), { withFileTypes: true }).map((e) => ({ name: e.name, dir: e.isDirectory() })))),
    fsMkdir: (/** @type {string} */ p) => guard(() => { fs.mkdirSync(inside(p), { recursive: true }); }),
    fsRename: (/** @type {string} */ a, /** @type {string} */ b) => guard(() => fs.renameSync(inside(a), inside(b))),
    fsRemove: (/** @type {string} */ p) => guard(() => fs.rmSync(inside(p))),
    fsRealpath: (/** @type {string} */ p) => guard(() => fs.realpathSync(inside(p))),
    streamStart: (/** @type {number} */ id) => streams.get(id)?.start(),
    streamClose: (/** @type {number} */ id) => { streams.get(id)?.close(); streams.delete(id); },
    streamWrite: (/** @type {number} */ id, /** @type {string} */ b, /** @type {number} */ token) => {
      const s = streams.get(id);
      if (!s) reply(token, false, { code: 'closed', message: 'closed' });
      else s.write(Buffer.from(b, 'base64')).then(() => reply(token, true, null), (/** @type {any} */ e) => reply(token, false, { code: 'io', message: e.message }));
    },
    call: (/** @type {number} */ token, /** @type {string} */ method, /** @type {string} */ json) => {
      const args = JSON.parse(json);
      asked.push({ method, args });
      Promise.resolve().then(() => (later_calls[method] ? later_calls[method](args, token) : answers[method]))
        .then((v) => reply(token, true, v ?? null), (e) => reply(token, false, { code: e.code, message: e.message }));
    },
  };

  const heard = /** @type {Record<string, any[]>} */ ({});
  const target = new EventTarget();
  const classes = new Set();
  const page = {
    HovisNative, console, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, structuredClone, performance,
    URL, TextEncoder, TextDecoder, atob, btoa, crypto: globalThis.crypto, reportError: (/** @type {any} */ e) => { throw e; }, Event,
    addEventListener: target.addEventListener.bind(target), dispatchEvent: target.dispatchEvent.bind(target),
    document: { documentElement: { classList: { add: (/** @type {string} */ c) => classes.add(c) }, lang: 'ko' }, querySelector: () => null, dispatchEvent: () => true },
  };
  window = vm.createContext(page);
  vm.runInContext('globalThis.window = globalThis;', window);
  FILES.runInContext(window);
  CODE.runInContext(window);
  const listen = (/** @type {any} */ bridge, /** @type {string[]} */ names) => {
    for (const n of names) bridge.on(n, (/** @type {any} */ p) => (heard[n] ??= []).push(p));
  };
  listen(window.studio, ['connection', 'download', 'fleet']);
  listen(window.playground, ['states', 'disconnected', 'scan-progress']);
  return {
    window, asked, answers, heard, folders, classes, event,
    unplug: (/** @type {string} */ key) => {
      delete adapters[key];
      for (const id of streams.keys()) event('stream', { id, closed: 'unplugged' });
      streams.clear();
    },
  };
}

module.exports = { startPhone, HAS_YAML };
