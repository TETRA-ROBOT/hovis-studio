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
const { frame, readFrames } = require('../core/ws-frames');
const { createHub } = require('./rosbridge-hub');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MESSAGE_MAX = 1024 * 1024; // bytes; what the app sends to a robot does not come near this

/**
 * Rejects when the port cannot be used, e.g. with code 'EADDRINUSE'.
 * @param {{ port?: number, host?: string }} [opts]
 */
function startFakeRosbridge(opts = {}) {
  const hub = createHub();
  /** @type {Set<import('node:net').Socket>} every open connection, also those that never became a client */
  const sockets = new Set();
  /** @type {WeakMap<object, import('node:net').Socket>} */
  const clientSockets = new WeakMap();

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
    const client = hub.join((text) => { if (!socket.destroyed) socket.write(frame(text)); });
    clientSockets.set(client, socket);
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
        if (f.op === 1) hub.handle(client, f.data.toString('utf8'));
      }
    });
    socket.on('close', () => hub.leave(client));
    socket.on('error', () => hub.leave(client));
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(opts.port ?? 0, opts.host ?? '127.0.0.1', () => {
      const address = /** @type {import('node:net').AddressInfo} */ (server.address());
      resolve({
        port: address.port,
        url: `ws://127.0.0.1:${address.port}`,
        services: hub.services,
        published: hub.published,
        received: hub.received,
        topicHandlers: hub.topicHandlers,
        subscribed: hub.subscribed,
        publish: hub.publish,
        dropClients() {
          for (const c of hub.clients) clientSockets.get(c)?.destroy();
          hub.clients.clear();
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
