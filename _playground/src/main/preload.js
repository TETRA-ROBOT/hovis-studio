// @ts-check
'use strict';
/** The only bridge between the page and Node: two invoke channels and a fixed set of events. */
const { contextBridge, ipcRenderer } = require('electron');

const EVENTS = ['states', 'scan-progress', 'motion-frame', 'motion-end', 'disconnected', 'trace', 'aging', 'packets'];

async function invoke(channel, method, args) {
  const result = await ipcRenderer.invoke(channel, method, args);
  if (result.ok) return result.value;
  const error = new Error(result.detail || result.code);
  // @ts-ignore attach the stable code the UI translates
  error.code = result.code;
  throw error;
}

contextBridge.exposeInMainWorld('playground', {
  call: (method, ...args) => invoke('servo', method, args),
  files: (method, ...args) => invoke('files', method, args),
  on(event, callback) {
    if (!EVENTS.includes(event)) return () => undefined;
    const handler = (_e, payload) => callback(payload);
    ipcRenderer.on(event, handler);
    return () => ipcRenderer.removeListener(event, handler);
  },
  platform: process.platform,
});
