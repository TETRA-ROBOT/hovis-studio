// @ts-check
'use strict';
/**
 * The WebSocket of the Android version, as far as core/rosbridge.js uses one.
 *
 * A practice robot lives in this page, so its address is only a name (rosbridge-local.js). A real robot is
 * reached over a TCP connection of the phone: the WebView's own WebSocket would be a page asking for a
 * computer at home without encryption, which browsers allow less and less.
 */
const { frame, readFrames } = require('../core/ws-frames');

const CONNECTING = 0;
const OPEN = 1;
const CLOSED = 3;
const HEADER_MAX = 16 * 1024;

/** @param {number} n */
const randomBytes = (n) => Buffer.from(crypto.getRandomValues(new Uint8Array(n)));

/** @param {import('./native').NativeBridge} native @param {(url: string) => ((client: any) => any) | undefined} localServer */
function createWebSocket(native, localServer) {
  return class PhoneWebSocket {
    /** @param {string} url */
    constructor(url) {
      this.url = url;
      this.readyState = CONNECTING;
      /** @type {any} */ this.onopen = null;
      /** @type {any} */ this.onmessage = null;
      /** @type {any} */ this.onclose = null;
      /** @type {any} */ this.onerror = null;
      /** @type {{ send: (text: string) => void, close: () => void } | null} */
      this.line = null;
      const local = localServer(url);
      // Later, as with every WebSocket: whoever makes it sets the callbacks after the constructor.
      Promise.resolve().then(() => (local ? this.openLocal(local) : this.openTcp())).catch(() => this.fail());
    }

    /** @param {(client: any) => any} join */
    openLocal(join) {
      this.line = join({ message: (/** @type {string} */ text) => this.hear(text), gone: () => this.ended() });
      this.opened();
    }

    async openTcp() {
      const { hostname, port, pathname, search, host, protocol } = new URL(this.url);
      if (protocol !== 'ws:') throw new Error('only ws:// addresses');
      let rest = Buffer.alloc(0);
      let greeted = false;
      /** @type {Buffer[]} pieces of one long message */
      let parts = [];
      const stream = await native.open('tcpOpen', { host: hostname.replace(/^\[|\]$/g, ''), port: Number(port || 80) }, {
        onClose: () => this.ended(),
        onData: (b64) => {
          rest = Buffer.concat([rest, Buffer.from(b64, 'base64')]);
          if (!greeted) {
            const end = rest.indexOf('\r\n\r\n');
            if (end < 0) {
              if (rest.length > HEADER_MAX) stop();
              return;
            }
            if (!/^HTTP\/1\.[01] 101\b/.test(rest.subarray(0, end).toString('latin1'))) {
              stop();
              return;
            }
            rest = Buffer.from(rest.subarray(end + 4));
            greeted = true;
            this.opened();
          }
          const got = readFrames(rest);
          rest = Buffer.from(got.rest);
          for (const f of got.frames) {
            if (f.op === 8) { stop(); return; }
            if (f.op === 9) write(Buffer.concat([Buffer.from([0x8a, 0x80 | f.data.length, 0, 0, 0, 0]), f.data])); // pong, masked with zeros
            if (f.op <= 2) {
              parts.push(f.data);
              if (f.fin) {
                const text = Buffer.concat(parts).toString('utf8');
                parts = [];
                this.hear(text);
              }
            }
          }
        },
      });
      const write = (/** @type {Buffer} */ bytes) => { stream.write(bytes.toString('base64')).catch(() => stop()); };
      const stop = () => { stream.close(); this.ended(); };
      if (this.readyState === CLOSED) { stream.close(); return; } // given up meanwhile
      this.line = { send: (text) => write(frame(text, randomBytes(4))), close: () => stream.close() };
      write(Buffer.from(`GET ${pathname}${search} HTTP/1.1\r\nHost: ${host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n`
        + `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`, 'latin1'));
    }

    opened() {
      if (this.readyState !== CONNECTING) return;
      this.readyState = OPEN;
      this.onopen?.({});
    }

    /** @param {string} data */
    hear(data) {
      if (this.readyState === OPEN) this.onmessage?.({ data });
    }

    fail() {
      if (this.readyState === CLOSED) return;
      this.onerror?.({});
      this.ended();
    }

    ended() {
      if (this.readyState === CLOSED) return;
      this.readyState = CLOSED;
      this.line = null;
      this.onclose?.({});
    }

    /** @param {string} text */
    send(text) {
      if (this.readyState !== OPEN) throw new Error('not open');
      this.line?.send(String(text));
    }

    close() {
      const line = this.line;
      line?.close();
      Promise.resolve().then(() => this.ended());
      if (this.readyState === CONNECTING) this.readyState = CLOSED;
    }
  };
}

module.exports = { createWebSocket };
