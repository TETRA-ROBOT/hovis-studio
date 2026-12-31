// @ts-check
'use strict';
/**
 * What main/preload.js asks Electron for. Page and services share one world here, so values are copied on
 * the way in and out as Electron would: nobody may change what somebody else holds.
 */

/** @type {Map<string, Set<(event: any, payload: any) => void>>} */
const listeners = new Map();
/** @type {(channel: string, method: string, args: any[]) => Promise<any>} */
let answer = async () => ({ ok: false, code: 'closed' });

/** Later but in order, so everything a call reports arrives before its answer. @param {string} event @param {any} payload */
function send(event, payload) {
  const copy = structuredClone(payload);
  queueMicrotask(() => {
    for (const callback of [...(listeners.get(event) ?? [])]) {
      try { callback({}, copy); } catch (err) { console.error(err); }
    }
  });
}

module.exports = {
  send,
  /** @param {typeof answer} handle backend.handle */
  connect(handle) { answer = handle; },
  contextBridge: {
    /** @param {{ func: (...args: any[]) => any, args?: any[] }} script */
    executeInMainWorld: ({ func, args = [] }) => func(...args),
  },
  ipcRenderer: {
    /** @param {string} channel @param {string} method @param {any[]} args */
    invoke: async (channel, method, args) => structuredClone(await answer(channel, method, structuredClone(args))),
    /** @param {string} event @param {(event: any, payload: any) => void} callback */
    on(event, callback) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)?.add(callback);
    },
  },
};
