// @ts-check
'use strict';
/**
 * The web server behind the browser preview: the real page, the bridge, POST /api/<channel> for
 * calls and /events (server-sent events) for what the app reports by itself.
 *
 * It listens on this computer only, but every web page the user has open can also send requests to
 * localhost. So: the Host must be localhost (another name pointing here is a trick), calls need a
 * header that other sites are not allowed to send, and only the folders the page needs are served.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const wire = require('./wire');

const PAGE = 'src/renderer/index.html';
const BRIDGE = 'preview/bridge.js';
/** Relative, like every address of the page itself: some editors in a browser serve a forwarded port below a folder of theirs. */
const BRIDGE_FROM_PAGE = `../../${BRIDGE}`;
/** Any port: VS Code may forward this one to another number on the user's PC. */
const HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;
const BODY_LIMIT = 32 * 1024 * 1024;
/** A tab that does not read (a sleeping PC) must not pile up events in memory. */
const QUEUE_LIMIT = 8 * 1024 * 1024;
const PING_MS = 10000;
/** A browser opens at most 6 connections to one server; each tab keeps one, and calls need one too. */
const TABS_PER_BROWSER = 5;

/** What the page loads, folder by folder. */
const SERVED = [
  { dir: 'src/renderer', files: /./ },
  { dir: 'src/core', files: /^[\w-]+(\/[\w-]+)*\.js$/ },
  { dir: 'src/robots', files: /./ },
  { dir: 'node_modules/blockly', files: /^(\w+_compressed\.js|msg\/[\w-]+\.js|media\/[\w.-]+)$/ },
  { dir: 'node_modules/three', files: /^build\/[\w.]+\.js$/ },
];
/** @type {Record<string, string>} */
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.cur': 'image/x-icon', '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav', '.woff2': 'font/woff2', '.stl': 'model/stl', '.yaml': 'text/plain; charset=utf-8',
};

/** @param {number} status @param {string} message */
const refusal = (status, message) => Object.assign(new Error(message), { status });
const notFound = () => refusal(404, '그런 파일은 없어요.');

/**
 * The file behind an address, or an error: only listed folders, no way out of them.
 * @param {string} root @param {string} pathname as sent by the browser, still %-encoded
 */
async function findFile(root, pathname) {
  let name;
  try { name = decodeURIComponent(pathname).slice(1); } catch { throw refusal(400, '주소를 읽을 수 없어요.'); }
  // ":" would reach other drives and hidden streams on Windows; names starting with a dot are never part of the page.
  if (/[\\\0:]/.test(name) || name.split('/').some((part) => part === '' || part.startsWith('.'))) throw notFound();
  const area = SERVED.find((s) => name.startsWith(`${s.dir}/`) && s.files.test(name.slice(s.dir.length + 1)));
  const type = TYPES[path.extname(name).toLowerCase()];
  if (!area || !type) throw notFound();
  try {
    const base = await fs.promises.realpath(path.join(root, area.dir));
    const file = await fs.promises.realpath(path.join(root, name));
    if (!file.startsWith(base + path.sep) || !(await fs.promises.stat(file)).isFile()) throw notFound();
    return { name, file, type };
  } catch { throw notFound(); }
}

/** The preview must live under the same rules as the app: the page's own policy, as a header. @param {string} html */
function pagePolicy(html) {
  const policy = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1];
  if (!policy) throw new Error('index.html has no Content-Security-Policy');
  return policy.replace(/\s+/g, ' ');
}

/** The bridge has to be there before any other script of the page. @param {string} html */
function withBridge(html) {
  const at = html.indexOf('<script');
  if (at < 0) throw new Error('index.html has no script');
  return `${html.slice(0, at)}<script src="${BRIDGE_FROM_PAGE}"></script>\n  ${html.slice(at)}`;
}

/** wire.js + bridge.js + the app's own preload.js, which gets the stand-in when it asks for Electron. @param {string} root */
function bridgeScript(root) {
  /** @param {string} file */
  const read = (file) => fs.readFileSync(file, 'utf8');
  return `(() => {
'use strict';
${read(path.join(__dirname, 'wire.js'))}
${read(path.join(__dirname, 'bridge.js'))}
const electron = createPreviewElectron(globalThis.HovisPreviewWire);
const process = { platform: ${JSON.stringify(process.platform)}, versions: {}, env: {} };
const require = (name) => {
  if (name === 'electron') return electron;
  throw new Error('the preview has no module ' + name);
};
(() => {
${read(path.join(root, 'src', 'main', 'preload.js'))}
})();
})();
`;
}

/** @param {http.IncomingMessage} req @returns {Promise<string>} */
async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > BODY_LIMIT) throw refusal(413, '너무 큰 요청이에요.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * @param {{ root: string, handle: (channel: string, method: string, args: any[]) => Promise<any> }} options
 *   root: the app folder; handle: createBackend(...).handle
 */
function createPreviewServer({ root, handle }) {
  const id = crypto.randomUUID(); // lets a page notice that the server was started again
  let count = 0;                  // events sent so far
  /** @type {Map<http.ServerResponse, string>} open tabs → browser */
  const tabs = new Map();
  const policy = pagePolicy(fs.readFileSync(path.join(root, PAGE), 'utf8'));

  /** @param {http.ServerResponse} res @param {string} type @param {any} data */
  const push = (res, type, data) => res.write(`event: ${type}\ndata: ${wire.encode(data)}\n\n`);

  /** To every open tab. @param {string} event @param {any} payload */
  function send(event, payload) {
    count += 1;
    if (!tabs.size) return;
    const text = `event: app\ndata: ${wire.encode({ n: count, event, payload })}\n\n`;
    for (const res of tabs.keys()) {
      if (res.writableLength > QUEUE_LIMIT) res.destroy(); // it comes back and hears that it missed something
      else res.write(text);
    }
  }

  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res @param {string} browser */
  function openStream(req, res, browser) {
    // A page of another site may load this address, but not use up the places of the real tabs.
    if (req.headers['sec-fetch-site'] === 'cross-site') throw refusal(403, '다른 사이트에서는 쓸 수 없어요.');
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' });
    req.socket.setNoDelay(true);
    if ([...tabs.values()].filter((b) => b === browser).length >= TABS_PER_BROWSER) {
      push(res, 'full', {});
      res.end();
      return;
    }
    tabs.set(res, browser);
    res.on('close', () => tabs.delete(res));
    push(res, 'hello', { server: id, n: count });
  }
  const pings = setInterval(() => { for (const res of tabs.keys()) push(res, 'ping', {}); }, PING_MS);
  pings.unref();

  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res @param {string} channel */
  async function answerCall(req, res, channel) {
    if (req.headers['x-hovis-preview'] !== '1' || !/^application\/json\b/i.test(req.headers['content-type'] ?? '')) {
      throw refusal(403, '미리보기 화면에서만 부를 수 있어요.');
    }
    const body = await readBody(req);
    let call;
    try { call = wire.decode(body); } catch { throw refusal(400, '요청을 읽을 수 없어요.'); }
    if (typeof call?.method !== 'string' || !Array.isArray(call.args)) throw refusal(400, '요청을 읽을 수 없어요.');
    let text;
    try {
      text = wire.encode(await handle(channel, call.method, call.args));
    } catch (e) { // handle() answers its own errors; this is something nobody expected
      console.error(e);
      text = wire.encode({ ok: false, code: 'error', detail: e instanceof Error ? e.message : String(e) });
    }
    res.writeHead(200, { 'content-type': TYPES['.json'], 'cache-control': 'no-store', 'x-hovis-events': String(count) });
    res.end(text);
  }

  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res @param {string} pathname */
  async function answerFile(req, res, pathname) {
    let type = TYPES['.js'];
    /** @type {string | Buffer} */
    let content;
    if (pathname === `/${BRIDGE}`) content = bridgeScript(root);
    else {
      const found = await findFile(root, pathname);
      type = found.type;
      content = await fs.promises.readFile(found.file);
      if (found.name === PAGE) content = withBridge(content.toString('utf8'));
    }
    // "no-cache" = ask every time, so an edited file shows up after a reload; unchanged ones cost nothing.
    const etag = `"${crypto.createHash('sha1').update(content).digest('base64url')}"`;
    const headers = { 'content-type': type, 'cache-control': 'no-cache', etag };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return; }
    res.writeHead(200, { ...headers, 'content-length': Buffer.byteLength(content) });
    res.end(req.method === 'HEAD' ? undefined : content);
  }

  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res */
  async function answer(req, res) {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('content-security-policy', policy);
    res.setHeader('referrer-policy', 'no-referrer');
    if (!HOST.test(req.headers.host ?? '')) throw refusal(403, '미리보기는 http://localhost 주소로만 열 수 있어요. VS Code 라면 PORTS(포트) 탭에 나온 localhost 주소로 열어 주세요.');
    const [pathname, query = ''] = (req.url ?? '').split('?', 2);
    const channel = /^\/api\/(\w+)$/.exec(pathname)?.[1];
    if (channel) {
      if (req.method !== 'POST') throw refusal(405, '이 주소는 화면이 쓰는 곳이에요.');
      return answerCall(req, res, channel);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw refusal(405, '여기서는 볼 수만 있어요.');
    if (pathname === '/events' && req.method === 'GET') return openStream(req, res, new URLSearchParams(query).get('browser') ?? '');
    if (pathname === '/' || pathname === '/index.html') { // the browser keeps what is behind the #
      res.writeHead(302, { location: PAGE, 'cache-control': 'no-store' });
      res.end();
      return undefined;
    }
    if (pathname === '/favicon.ico') { res.writeHead(204); res.end(); return undefined; }
    return answerFile(req, res, pathname);
  }

  const server = http.createServer((req, res) => {
    res.on('error', () => undefined); // the tab was closed while we were writing
    answer(req, res).catch((e) => {
      if (!e.status && !req.destroyed) console.error(e);
      if (res.headersSent || res.destroyed) { res.destroy(); return; }
      const status = e.status ?? 500;
      // What is left of a refused request is not read, so the line cannot be used again.
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', connection: 'close' });
      res.end(e.status ? e.message : '미리보기 서버에 문제가 생겼어요. 터미널을 봐 주세요.');
    });
  });

  let closed = false;
  return {
    server,
    send(/** @type {string} */ event, /** @type {any} */ payload) { if (!closed) send(event, payload); },
    /** Says goodbye to the open tabs, then closes everything. @returns {Promise<void>} */
    async close() {
      if (closed) return;
      closed = true;
      clearInterval(pings);
      for (const res of tabs.keys()) { push(res, 'bye', {}); res.end(); }
      if (!server.listening) return;
      const force = setTimeout(() => server.closeAllConnections(), 500);
      await new Promise((resolve) => { server.close(resolve); server.closeIdleConnections(); });
      clearTimeout(force);
    },
  };
}

module.exports = { createPreviewServer };
