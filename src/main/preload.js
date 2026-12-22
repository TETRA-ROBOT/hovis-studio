// @ts-check
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const EVENTS = ['connection', 'download', 'fleet', 'update'];

contextBridge.exposeInMainWorld('studio', {
  async call(method, ...args) {
    const r = await ipcRenderer.invoke('studio', method, args);
    if (r.ok) return r.value;
    throw Object.assign(new Error(r.detail || r.code), { code: r.code });
  },
  on(event, callback) {
    if (!EVENTS.includes(event)) return () => undefined;
    const handler = (_e, payload) => callback(payload);
    ipcRenderer.on(event, handler);
    return () => ipcRenderer.removeListener(event, handler);
  },
});
