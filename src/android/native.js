// @ts-check
'use strict';
/**
 * The phone behind the page: window.HovisNative, made by StudioBridge.kt. Its methods take and give texts only.
 *
 * At once (files):   info, fsRead, fsWrite, fsStat, fsList, fsMkdir, fsRename, fsRemove, fsRealpath.
 *                    A failure comes back as "!CODE what happened"; bytes travel as base64.
 * Later (all else):  call(token, method, json) answers with HovisNativeHost.reply(token, ok, json).
 * Byte streams:      a USB port or a TCP connection has an id; streamWrite(id, base64, token) is answered the
 *                    same way once the bytes are out, and what comes in arrives as event('stream', {...}).
 */

/** @param {string} code @param {string} message */
const nativeError = (code, message) => Object.assign(new Error(message || code), { code });

class NativeBridge {
  /** @param {any} api window.HovisNative */
  constructor(api) {
    this.api = api;
    this.nextToken = 1;
    /** @type {Map<number, { resolve: (v: any) => void, reject: (e: any) => void }>} */
    this.waiting = new Map();
    /** @type {Map<number, { onData: (b64: string) => void, onClose: (reason: string) => void }>} */
    this.streams = new Map();
    /** @type {Map<string, Set<(payload: any) => void>>} */
    this.listeners = new Map();
    this.info = JSON.parse(String(api.info()));
  }

  /** A call that answers at once. @param {string} method @param {string[]} args @returns {string} */
  now(method, ...args) {
    const text = String(this.api[method](...args) ?? '');
    if (!text.startsWith('!')) return text;
    const [, code, message] = /^!(\w+) ?([\s\S]*)$/.exec(text) ?? ['', 'EIO', text];
    throw nativeError(code, `${code}: ${message}`);
  }

  /** @param {(token: number) => void} start @returns {Promise<any>} */
  answer(start) {
    return new Promise((resolve, reject) => {
      const token = this.nextToken;
      this.nextToken += 1;
      this.waiting.set(token, { resolve, reject });
      try {
        start(token);
      } catch (err) {
        this.waiting.delete(token);
        reject(err);
      }
    });
  }

  /** @param {string} method @param {any} [args] */
  call(method, args = {}) {
    return this.answer((token) => this.api.call(token, method, JSON.stringify(args)));
  }

  /** @param {number} id @param {string} b64 resolves when the bytes are out */
  write(id, b64) {
    return this.answer((token) => this.api.streamWrite(id, b64, token));
  }

  /** @param {string} event @param {(payload: any) => void} callback */
  on(event, callback) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)?.add(callback);
  }

  /** What the phone calls. */
  get host() {
    return Object.freeze({
      reply: (/** @type {number} */ token, /** @type {boolean} */ ok, /** @type {any} */ value) => {
        const w = this.waiting.get(token);
        this.waiting.delete(token);
        if (ok) w?.resolve(value);
        else w?.reject(nativeError(String(value?.code ?? 'error'), String(value?.message ?? '')));
      },
      event: (/** @type {string} */ name, /** @type {any} */ payload) => {
        if (name === 'stream') this.streamEvent(payload);
        for (const callback of [...(this.listeners.get(name) ?? [])]) callback(payload);
      },
    });
  }

  /** @param {{ id: number, data?: string, closed?: string }} e */
  streamEvent({ id, data, closed }) {
    const stream = this.streams.get(id);
    if (!stream) return;
    if (data !== undefined) stream.onData(data);
    if (closed !== undefined) {
      this.streams.delete(id);
      stream.onClose(closed);
    }
  }

  /**
   * Opens a stream. The phone sends nothing for it before this page asks with streamStart, so no byte is lost.
   * @param {'serialOpen' | 'tcpOpen'} method @param {any} args
   * @param {{ onData: (b64: string) => void, onClose: (reason: string) => void }} handlers
   * @returns {Promise<{ id: number, write: (b64: string) => Promise<void>, close: () => void }>}
   */
  async open(method, args, handlers) {
    const { id } = await this.call(method, args);
    this.streams.set(id, handlers);
    this.api.streamStart(id);
    return {
      id,
      write: (b64) => this.write(id, b64),
      close: () => {
        this.streams.delete(id);
        this.api.streamClose(id);
      },
    };
  }
}

module.exports = { NativeBridge, nativeError };
