// @ts-check
'use strict';
/**
 * Everything the services need from Electron, in one object. The services themselves never load
 * Electron, so they also run elsewhere: the browser preview (scripts/preview.js), the Android version
 * (src/android/host.js) and the tests bring a host of their own.
 *
 * @typedef {{ name: string, extensions: string[] }} FileFilter
 * @typedef {{
 *   kind: 'electron' | 'preview' | 'test' | 'android', version: string, packaged: boolean,
 *   paths: { userData: string, appData: string, documents: string, downloads: string, temp: string },
 *   openFiles: (options: { title?: string, filters?: FileFilter[], multi?: boolean, defaultPath?: string }) => Promise<string[]>,
 *   saveFile: (options: { title?: string, filters?: FileFilter[], defaultPath?: string }) => Promise<string | null>,
 *   pickFolder: (options: { title?: string }) => Promise<string | null>,
 *   openExternal: (url: string) => Promise<void>,
 *   updater?: () => any,
 * }} Host openFiles gives [] and the others null when the user cancels
 */

/** @param {() => any} getWindow the window dialogs belong to @returns {Host} */
function electronHost(getWindow) {
  const { app, dialog, shell } = require('electron');
  /** @param {any} options */
  const open = async (options) => {
    const r = await dialog.showOpenDialog(getWindow(), options);
    return r.canceled ? [] : r.filePaths;
  };
  return {
    kind: 'electron',
    version: app.getVersion(),
    packaged: app.isPackaged,
    // Looked up when asked: a Documents folder on a missing drive must not stop the app from starting.
    paths: {
      get userData() { return app.getPath('userData'); },
      get appData() { return app.getPath('appData'); },
      get documents() { return app.getPath('documents'); },
      get downloads() { return app.getPath('downloads'); },
      get temp() { return app.getPath('temp'); },
    },
    openFiles: ({ title, filters, multi, defaultPath }) => open({
      title, filters, defaultPath, properties: multi ? ['openFile', 'multiSelections'] : ['openFile'],
    }),
    async saveFile({ title, filters, defaultPath }) {
      const r = await dialog.showSaveDialog(getWindow(), { title, filters, defaultPath });
      return r.canceled || !r.filePath ? null : r.filePath;
    },
    pickFolder: async ({ title }) => (await open({ title, properties: ['openDirectory'] }))[0] ?? null,
    async openExternal(url) {
      // hovis.co.kr has no https
      if (!/^https:\/\//i.test(url) && !/^http:\/\/www\.hovis\.co\.kr(\/|$)/i.test(url)) throw Object.assign(new Error(`not a web page: ${url}`), { code: 'bad_link' });
      await shell.openExternal(url);
    },
  };
}

module.exports = { electronHost };
