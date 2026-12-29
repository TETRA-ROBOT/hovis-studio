// @ts-check
'use strict';
/**
 * The only bridge between the page and the services: four objects on `window`, a fixed set of channels
 * and a fixed set of events per object.
 *
 * They are made in the page's own world (executeInMainWorld) because exposeInMainWorld copies what it
 * passes on, and an Error arrives there without its `code` and `info`. So only plain replies cross over
 * and the Error is made in the page.
 *
 * scripts/preview reuses the text of this file in a browser, with a stand-in for require('electron').
 * It therefore uses nothing but executeInMainWorld, ipcRenderer.invoke, ipcRenderer.on and process.platform.
 */
const { contextBridge, ipcRenderer } = require('electron');

/** calls: method of the window object → channel in backend.js */
const BRIDGES = {
  studio: { calls: { call: 'studio' }, events: ['connection', 'download', 'fleet', 'update'] },
  playground: {
    calls: { call: 'servo', files: 'files' },
    events: ['states', 'scan-progress', 'motion-frame', 'motion-end', 'disconnected', 'trace', 'aging', 'packets'],
    platform: process.platform,
  },
  robots: { calls: { call: 'robots' }, events: ['robot'] },
  ports: { calls: { call: 'ports' }, events: ['ports'] },
};

/** Never rejects: a rejection would lose its code on the way to the page. @param {string} channel @param {string} method @param {any[]} args */
async function invoke(channel, method, args) {
  try {
    return await ipcRenderer.invoke(channel, method, args);
  } catch (/** @type {any} */ err) {
    return { ok: false, code: err?.code || 'error', detail: String(err?.message ?? err) };
  }
}

/** @param {string} event @param {(payload: any) => void} deliver */
function listen(event, deliver) {
  ipcRenderer.on(event, (/** @type {any} */ _e, /** @type {any} */ payload) => deliver(payload));
}

/**
 * Runs in the page, so it can use nothing from this file but what it is given.
 * @param {typeof BRIDGES} bridges @param {typeof invoke} send @param {typeof listen} hear
 */
function defineBridges(bridges, send, hear) {
  /** @param {string} channel */
  const caller = (channel) => async (/** @type {string} */ method, /** @type {any[]} */ ...args) => {
    const r = await send(channel, method, args);
    if (r?.ok) return r.value;
    throw Object.assign(new Error(r?.detail || r?.code || 'no reply'), { code: r?.code || 'error', info: r?.info });
  };

  /** @param {string[]} events */
  const subscriber = (events) => {
    /** @type {Map<string, Set<{ callback: (payload: any) => void }>>} */
    const listeners = new Map();
    for (const event of events) {
      const set = new Set();
      listeners.set(event, set);
      hear(event, (payload) => {
        for (const entry of [...set]) {
          try {
            entry.callback(payload);
          } catch (err) {
            reportError(err); // one broken listener must not keep the others from hearing it
          }
        }
      });
    }
    /** @returns {() => void} unsubscribes */
    return (/** @type {string} */ event, /** @type {(payload: any) => void} */ callback) => {
      const set = listeners.get(event);
      if (!set || typeof callback !== 'function') return () => undefined;
      const entry = { callback };
      set.add(entry);
      return () => { set.delete(entry); };
    };
  };

  for (const [name, { calls, events, ...facts }] of Object.entries(bridges)) {
    /** @type {Record<string, any>} */
    const bridge = { ...facts, on: subscriber(events) };
    for (const [method, channel] of Object.entries(calls)) bridge[method] = caller(channel);
    Object.defineProperty(window, name, { value: Object.freeze(bridge), enumerable: true });
  }
}

contextBridge.executeInMainWorld({ func: defineBridges, args: [BRIDGES, invoke, listen] });
