// @ts-check
'use strict';
/**
 * A tiny rosbridge v2 server over a hand-rolled WebSocket (RFC 6455 text frames). The virtual robots
 * (virtual-hovis.js, virtual-robot.js) and the tests stand behind it, so the app talks to them in
 * exactly the same way as to a real robot's computer, without ROS.
 *
 *   const server = await startFakeRosbridge({ port: 0 });
 *   server.publish('/hovis/status', {...});
 *   server.services.set('/hovis/stop', (args) => ({ success: true, message: 'ok' }));
 *   await server.close();
 *
 * It also runs inside the app, so nothing a client sends may throw out of here, and nobody but programs
 * on this computer may connect: every web page the user has open can reach localhost, too.
 */
const http = require('node:http');
const crypto = require('node:crypto');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const LOG_MAX = 1000; // entries kept in `published` and `received`: plenty for a test, and practice may run for hours
const LOG_ENTRY_MAX = 4096; // letters; a longer message is handled but not kept
const MESSAGE_MAX = 1024 * 1024; // bytes; what the app sends to a robot does not come near this

/** @param {string} text @returns {Buffer} */
function frame(text) {
  const payload = Buffer.from(text, 'utf8');
  const n = payload.length;
  let head;
  if (n < 126) head = Buffer.from([0x81, n]);
  else if (n < 65536) {
    head = Buffer.alloc(4);
    head[0] = 0x81; head[1] = 126; head.writeUInt16BE(n, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2);
  }
  return Buffer.concat([head, payload]);
}

/**
 * Pulls whole frames off the front of buf.
 * @param {Buffer} buf @returns {{ frames: { op: number, data: Buffer }[], rest: Buffer }}
 */
function readFrames(buf) {
  const frames = [];
  let off = 0;
  for (;;) {
    if (buf.length - off < 2) break;
    const op = buf[off] & 0x0f;
    const masked = (buf[off + 1] & 0x80) !== 0;
    let len = buf[off + 1] & 0x7f;
    let p = off + 2;
    if (len === 126) {
      if (buf.length - p < 2) break;
      len = buf.readUInt16BE(p); p += 2;
    } else if (len === 127) {
      if (buf.length - p < 8) break;
      len = Number(buf.readBigUInt64BE(p)); p += 8;
    }
    const maskLen = masked ? 4 : 0;
    if (buf.length - p < maskLen + len) break;
    const mask = masked ? buf.subarray(p, p + 4) : null;
    p += maskLen;
    const data = Buffer.from(buf.subarray(p, p + len));
    if (mask) for (let i = 0; i < data.length; i += 1) data[i] ^= mask[i % 4];
    frames.push({ op, data });
    off = p + len;
  }
  return { frames, rest: buf.subarray(off) };
}

/** @param {any[]} log @param {any} entry @param {number} length of its text */
function remember(log, entry, length) {
  if (length > LOG_ENTRY_MAX) return;
  log.push(entry);
  if (log.length > LOG_MAX) log.shift();
}

/**
 * Rejects when the port cannot be used, e.g. with code 'EADDRINUSE'.
 * @param {{ port?: number, host?: string }} [opts]
 */
function startFakeRosbridge(opts = {}) {
  /** @type {Set<{ socket: import('node:net').Socket, subs: Map<string, string> }>} */
  const clients = new Set();
  /** @type {Set<import('node:net').Socket>} every open connection, also those that never became a client */
  const sockets = new Set();
  /** @type {Map<string, (args: any) => any>} */
  const services = new Map();
  /** @type {{ topic: string, msg: any }[]} the newest messages clients published */
  const published = [];
  /** @type {any[]} the newest ops clients sent */
  const received = [];
  /** @type {Map<string, (msg: any) => void>} */
  const topicHandlers = new Map();

  const server = http.createServer((_req, res) => {
    res.writeHead(426);
    res.end('websocket only');
  });

  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    // Browsers always say which page a connection comes from, and a page cannot hide it. The app does not send this.
    if (!key || req.headers.origin !== undefined) {
      socket.destroy();
      return;
    }
    const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
      + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const client = { socket, subs: new Map() };
    clients.add(client);
    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const { frames, rest } = readFrames(buf);
      buf = Buffer.from(rest);
      if (buf.length > MESSAGE_MAX) socket.destroy();
      for (const f of frames) {
        if (f.op === 8) {
          socket.end(Buffer.from([0x88, 0]));
          return;
        }
        if (f.op === 9) socket.write(Buffer.concat([Buffer.from([0x8a, f.data.length]), f.data]));
        if (f.op === 1) handle(client, f.data.toString('utf8'));
      }
    });
    socket.on('close', () => clients.delete(client));
    socket.on('error', () => clients.delete(client));
  });

  /** @param {{ socket: any, subs: Map<string, string> }} client @param {string} text */
  function handle(client, text) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    remember(received, msg, text.length);
    const sub = msg.id ?? `topic ${msg.topic}`; // the id is optional; without one every topic counts by itself
    if (msg.op === 'subscribe') client.subs.set(sub, msg.topic);
    else if (msg.op === 'unsubscribe') client.subs.delete(sub);
    else if (msg.op === 'publish') {
      remember(published, { topic: msg.topic, msg: msg.msg }, text.length);
      try {
        topicHandlers.get(msg.topic)?.(msg.msg);
      } catch {
        // a message that does not fit its type: real rosbridge drops it too
      }
    } else if (msg.op === 'call_service') {
      const fn = services.get(msg.service);
      Promise.resolve()
        .then(() => {
          if (!fn) throw new Error(`Service ${msg.service} does not exist`);
          return fn(msg.args || {});
        })
        .then((values) => send(client, { op: 'service_response', id: msg.id, service: msg.service, values, result: true }),
          (err) => send(client, { op: 'service_response', id: msg.id, service: msg.service, values: String(err.message), result: false }));
    }
  }

  /** @param {{ socket: any }} client @param {any} msg */
  function send(client, msg) {
    if (!client.socket.destroyed) client.socket.write(frame(JSON.stringify(msg)));
  }

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(opts.port ?? 0, opts.host ?? '127.0.0.1', () => {
      const address = /** @type {import('node:net').AddressInfo} */ (server.address());
      resolve({
        port: address.port,
        url: `ws://127.0.0.1:${address.port}`,
        services,
        published,
        received,
        topicHandlers,
        /** @param {string} topic */
        subscribed: (topic) => [...clients].some((c) => [...c.subs.values()].includes(topic)),
        /** @param {string} topic @param {any} msg */
        publish(topic, msg) {
          for (const c of clients) if ([...c.subs.values()].includes(topic)) send(c, { op: 'publish', topic, msg });
        },
        dropClients() {
          for (const c of clients) c.socket.destroy();
          clients.clear();
        },
        close: () => new Promise((r) => {
          for (const s of sockets) s.destroy(); // a half-open connection would keep the server waiting
          server.close(() => r(undefined));
        }),
      });
    });
  });
}

module.exports = { startFakeRosbridge, frame, readFrames };
