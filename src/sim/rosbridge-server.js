// @ts-check
'use strict';
/**
 * Dev and test only: a tiny rosbridge v2 server over a hand-rolled WebSocket (RFC 6455 text
 * frames), so the 관제 tab and src/core/rosbridge.js can be exercised without ROS.
 *
 *   const server = await startFakeRosbridge({ port: 0 });
 *   server.publish('/hovis/status', {...});
 *   server.services.set('/hovis/stop', (args) => ({ success: true, message: 'ok' }));
 */
const http = require('node:http');
const crypto = require('node:crypto');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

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

/**
 * @param {{ port?: number, host?: string }} [opts]
 */
function startFakeRosbridge(opts = {}) {
  /** @type {Set<{ socket: import('node:net').Socket, subs: Map<string, string> }>} */
  const clients = new Set();
  /** @type {Map<string, (args: any) => any>} */
  const services = new Map();
  /** @type {{ topic: string, msg: any }[]} */
  const published = [];
  /** @type {any[]} every op a client sent */
  const received = [];
  /** @type {Map<string, (msg: any) => void>} */
  const topicHandlers = new Map();

  const server = http.createServer((_req, res) => {
    res.writeHead(426);
    res.end('websocket only');
  });

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    if (!key) {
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
    received.push(msg);
    if (msg.op === 'subscribe') client.subs.set(msg.id, msg.topic);
    else if (msg.op === 'unsubscribe') client.subs.delete(msg.id);
    else if (msg.op === 'publish') {
      published.push({ topic: msg.topic, msg: msg.msg });
      topicHandlers.get(msg.topic)?.(msg.msg);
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

  return new Promise((resolve) => {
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
          for (const c of clients) c.socket.destroy();
          server.close(() => r(undefined));
        }),
      });
    });
  });
}

module.exports = { startFakeRosbridge, frame, readFrames };
