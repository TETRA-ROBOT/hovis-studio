// @ts-check
'use strict';
/**
 * Shows the whole app in a normal browser: npm run preview [port]
 *
 * For working over VS Code Remote-SSH: an Electron window would open on the screen of the other
 * computer, but VS Code brings its localhost ports over. Virtual servos and robots only. There is no
 * switch for real devices on purpose: a web page is no place to drive a real robot from.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createPreviewServer } = require('./preview/server');

const ROOT = path.join(__dirname, '..');
const PORT = 4273;
const TRIES = 50;
/** Ports of other programs people here have running; not even tried. */
const NOT_OURS = [4173, 9090];
const STOP_LIMIT_MS = 3000;

/**
 * Settings and saved motions of the preview: one folder that is still there after a restart, and never
 * the folder of the real app. HOVIS_PREVIEW_DIR puts it somewhere else.
 */
function profileFolder() {
  if (process.env.HOVIS_PREVIEW_DIR) return path.resolve(process.env.HOVIS_PREVIEW_DIR);
  const uid = process.getuid?.();
  const dir = path.join(os.tmpdir(), uid === undefined ? 'hovis-studio-preview' : `hovis-studio-preview-${uid}`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(dir);
  // Everybody can write in /tmp: do not use a folder or link that somebody else put there.
  if (stat.isDirectory() && (uid === undefined || stat.uid === uid)) return dir;
  return fs.mkdtempSync(path.join(os.tmpdir(), 'hovis-studio-preview-'));
}

/** @param {string} profile @returns {import('../src/main/host').Host} */
function previewHost(profile) {
  const folder = (/** @type {string} */ name) => {
    const dir = path.join(profile, name);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };
  const appOnly = async () => {
    throw Object.assign(new Error('file windows only work in the app'), { code: 'preview_only' });
  };
  return {
    kind: 'preview', version: require('../package.json').version, packaged: false,
    paths: {
      userData: folder('settings'), appData: folder('appdata'), documents: folder('documents'),
      downloads: folder('downloads'), temp: folder('temp'),
    },
    openFiles: appOnly, saveFile: appOnly, pickFolder: appOnly, openExternal: appOnly,
  };
}

/**
 * virtualOnly keeps real ports closed, but a robot on the network has no port: its address is enough.
 * The preview promises virtual devices only, so calls that would reach such a robot are refused too.
 * @template {(channel: string, method: string, args: any[]) => Promise<any>} T
 * @param {T} handle @returns {T}
 */
function virtualRobotsOnly(handle) {
  const refused = { ok: false, code: 'preview_virtual', detail: '미리보기에서는 가상 로봇만 움직여요. 진짜 로봇은 앱에서 연결해 주세요.' };
  /** @param {string} id */
  const isPractice = async (id) => {
    const robots = await handle('studio', 'fleetList', []);
    return robots.value?.some((/** @type {any} */ r) => r.id === id && r.practice);
  };
  return /** @type {T} */ (async (channel, method, args) => {
    if (channel === 'robots' && method === 'connect' && args[0]?.kind !== 'virtual') return refused;
    if (channel === 'studio' && method === 'fleetAdd') return refused;
    if (channel === 'studio' && method === 'fleetConnect' && !(await isPractice(args[0]))) return refused;
    return handle(channel, method, args);
  });
}

/** @param {import('node:http').Server} server @param {number} port @returns {Promise<number>} */
const listen = (server, port) => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(port, '127.0.0.1', () => {
    server.off('error', reject);
    resolve(/** @type {import('node:net').AddressInfo} */ (server.address()).port);
  });
});

/** The asked port or the next free one. @param {import('node:http').Server} server @param {number} port 0 = any */
async function listenNear(server, port) {
  if (port === 0) return listen(server, 0);
  for (let p = port; p < port + TRIES && p <= 65535; p += 1) {
    if (NOT_OURS.includes(p)) continue;
    try { return await listen(server, p); } catch (e) {
      const { code } = /** @type {NodeJS.ErrnoException} */ (e);
      if (code !== 'EADDRINUSE' && code !== 'EACCES') throw e;
    }
  }
  throw new Error(`${port}번부터 비어 있는 포트를 찾지 못했어요. 다른 번호로 해 주세요. 예: npm run preview -- 5000`);
}

/** @param {{ port?: number, profile?: string }} [options] */
async function startPreview({ port = PORT, profile = profileFolder() } = {}) {
  const { createBackend } = require('../src/main/backend');
  /** @type {ReturnType<typeof createPreviewServer> | null} */
  let web = null;
  const backend = createBackend({
    host: previewHost(profile),
    send: (/** @type {string} */ event, /** @type {any} */ payload) => web?.send(event, payload),
    virtualOnly: true, // always, see above
  });
  web = createPreviewServer({ root: ROOT, handle: virtualRobotsOnly(backend.handle) });
  const close = async () => { await Promise.all([web?.close(), backend.close()]); };
  try {
    const actual = await listenNear(web.server, port);
    return { port: actual, url: `http://localhost:${actual}/`, profile, backend, close };
  } catch (e) {
    await close();
    throw e;
  }
}

/** @param {string[]} args "4300" or "port=4300" @returns {number} */
function askedPort(args) {
  if (!args.length) return PORT;
  const port = Number(/^(?:(?:--)?port=)?(\d{1,5})$/.exec(args[0])?.[1] ?? NaN);
  if (args.length > 1 || !(port >= 1 && port <= 65535)) {
    throw new Error('포트 번호는 1 ~ 65535 사이 숫자 하나로 적어 주세요. 예: npm run preview -- 4300');
  }
  return port;
}

async function main() {
  const port = askedPort(process.argv.slice(2));
  /** @type {Awaited<ReturnType<typeof startPreview>> | null} */
  let preview = null;
  let stopping = false;
  // npm and the terminal can both pass on the same Ctrl+C, so only the first one counts.
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    setTimeout(() => process.exit(0), STOP_LIMIT_MS).unref();
    await preview?.close().catch((e) => console.error(e));
    process.exit(0);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop);
  preview = await startPreview({ port });
  // As in the app, one mistake in a service is reported and does not take everything down.
  process.on('uncaughtException', (e) => console.error(e));
  process.on('unhandledRejection', (e) => console.error(e));
  const moved = preview.port === port ? '' : `${port}번 포트는 쓸 수 없어서 ${preview.port}번으로 열었어요. `;
  console.log(`🌐 미리보기: ${preview.url}  (${moved}가상 장치만 써요. 끄려면 Ctrl+C)`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`미리보기를 켜지 못했어요: ${e.message}`);
    process.exit(1);
  });
}

module.exports = { startPreview, previewHost, askedPort };
