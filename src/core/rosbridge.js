// @ts-check
'use strict';
/**
 * A small rosbridge v2 client (the JSON-over-WebSocket protocol roslibjs speaks), for talking to a
 * HOVIS robot running herkulex_buddy's hovis.launch.py. No dependencies: the WebSocket class is
 * passed in (Node 22 and Electron have one built in), so tests can hand it a fake.
 */

const DEFAULT_PORT = 9090;

/**
 * "192.168.0.7", "robot.local:9091" or "ws://..." -> a ws:// URL.
 * @param {string} address @returns {string}
 */
function normalizeUrl(address) {
  const text = String(address || '').trim();
  if (!text) throw Object.assign(new Error('empty address'), { code: 'bad_address' });
  const withScheme = /^wss?:\/\//i.test(text) ? text : `ws://${text}`;
  let url;
  try {
    url = new URL(withScheme);
  } catch {
    throw Object.assign(new Error(`bad address: ${text}`), { code: 'bad_address' });
  }
  if (!url.hostname) throw Object.assign(new Error(`bad address: ${text}`), { code: 'bad_address' });
  if (!url.port) url.port = String(DEFAULT_PORT);
  return url.toString().replace(/\/$/, '');
}

class RosbridgeClient {
  /**
   * @param {string} url
   * @param {{ WebSocket?: any, connectTimeoutMs?: number, serviceTimeoutMs?: number }} [opts]
   */
  constructor(url, opts = {}) {
    this.url = url;
    this.WebSocket = opts.WebSocket || globalThis.WebSocket;
    this.connectTimeoutMs = opts.connectTimeoutMs ?? 5000;
    this.serviceTimeoutMs = opts.serviceTimeoutMs ?? 8000;
    /** @type {any} */
    this.ws = null;
    this.nextId = 1;
    /** @type {Map<string, { topic: string, callback: (msg: any) => void }>} */
    this.subs = new Map();
    /** @type {Map<string, { resolve: (v: any) => void, reject: (e: Error) => void, timer: any }>} */
    this.calls = new Map();
    /** @type {Set<string>} */
    this.advertised = new Set();
    /** @type {(reason: string) => void} */
    this.onclose = () => undefined;
  }

  get open() {
    return !!this.ws && this.ws.readyState === 1;
  }

  /** @returns {Promise<void>} */
  connect() {
    return new Promise((resolve, reject) => {
      if (!this.WebSocket) {
        reject(Object.assign(new Error('no WebSocket'), { code: 'no_websocket' }));
        return;
      }
      let settled = false;
      const ws = new this.WebSocket(this.url);
      this.ws = ws;
      const fail = (/** @type {string} */ why) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { ws.close(); } catch { /* already closed */ }
        reject(Object.assign(new Error(why), { code: 'ros_unreachable' }));
      };
      const timer = setTimeout(() => fail('timeout'), this.connectTimeoutMs);
      ws.onopen = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      ws.onerror = () => fail('error');
      ws.onmessage = (/** @type {{ data: any }} */ e) => this.receive(e.data);
      ws.onclose = () => {
        if (!settled) {
          fail('closed');
          return;
        }
        this.dropCalls('closed');
        if (this.ws === ws) this.onclose('closed');
      };
    });
  }

  /** @param {any} msg */
  send(msg) {
    if (!this.open) throw Object.assign(new Error('not connected'), { code: 'ros_not_connected' });
    this.ws.send(JSON.stringify(msg));
  }

  /** @param {string} prefix */
  id(prefix) {
    const n = this.nextId;
    this.nextId += 1;
    return `${prefix}:${n}`;
  }

  /** @param {any} raw */
  receive(raw) {
    let msg;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : String(raw));
    } catch {
      return;
    }
    if (msg.op === 'publish') {
      for (const s of this.subs.values()) if (s.topic === msg.topic) s.callback(msg.msg);
    } else if (msg.op === 'service_response') {
      const call = this.calls.get(msg.id);
      if (!call) return;
      this.calls.delete(msg.id);
      clearTimeout(call.timer);
      if (msg.result === false) {
        const detail = typeof msg.values === 'string' ? msg.values : JSON.stringify(msg.values ?? '');
        call.reject(Object.assign(new Error(detail || 'service failed'), { code: 'ros_service_failed' }));
      } else {
        call.resolve(msg.values ?? {});
      }
    }
  }

  /**
   * @param {string} topic @param {string} type @param {(msg: any) => void} callback
   * @param {{ throttleMs?: number, queueLength?: number }} [opts]
   * @returns {string} subscription id, for unsubscribe
   */
  subscribe(topic, type, callback, opts = {}) {
    const id = this.id(`subscribe:${topic}`);
    this.subs.set(id, { topic, callback });
    this.send({
      op: 'subscribe', id, topic, type,
      throttle_rate: opts.throttleMs ?? 0, queue_length: opts.queueLength ?? 1,
    });
    return id;
  }

  /** @param {string} id */
  unsubscribe(id) {
    const sub = this.subs.get(id);
    if (!sub) return;
    this.subs.delete(id);
    if (this.open) this.send({ op: 'unsubscribe', id, topic: sub.topic });
  }

  /** @param {string} topic @param {string} type @param {any} msg */
  publish(topic, type, msg) {
    if (!this.advertised.has(topic)) {
      this.send({ op: 'advertise', id: this.id(`advertise:${topic}`), topic, type });
      this.advertised.add(topic);
    }
    this.send({ op: 'publish', topic, msg });
  }

  /**
   * @param {string} service @param {string} type @param {any} [args] @param {number} [timeoutMs]
   * @returns {Promise<any>} the response values
   */
  callService(service, type, args = {}, timeoutMs = this.serviceTimeoutMs) {
    return new Promise((resolve, reject) => {
      const id = this.id(`call_service:${service}`);
      const timer = setTimeout(() => {
        this.calls.delete(id);
        reject(Object.assign(new Error(`${service} did not answer`), { code: 'ros_timeout' }));
      }, timeoutMs);
      this.calls.set(id, { resolve, reject, timer });
      try {
        this.send({ op: 'call_service', id, service, type, args });
      } catch (err) {
        clearTimeout(timer);
        this.calls.delete(id);
        reject(err);
      }
    });
  }

  /** @param {string} why */
  dropCalls(why) {
    for (const [id, call] of this.calls) {
      clearTimeout(call.timer);
      call.reject(Object.assign(new Error(why), { code: 'ros_not_connected' }));
      this.calls.delete(id);
    }
  }

  close() {
    const ws = this.ws;
    this.ws = null;
    this.subs.clear();
    this.advertised.clear();
    this.dropCalls('closed');
    if (ws) {
      try { ws.close(); } catch { /* already closed */ }
    }
  }
}

module.exports = { RosbridgeClient, normalizeUrl, DEFAULT_PORT };
