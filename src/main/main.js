// @ts-check
'use strict';
/** The app window. Everything it can do lives in the services behind backend.js. */
const path = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { createBackend, CHANNELS } = require('./backend');
const { electronHost } = require('./host');

/** Dev only: take pictures into this folder and quit (scripts/shots.js). */
const SHOTS = process.env.STUDIO_SCREENSHOT_DIR;
/** No real serial port is opened: HOVIS_VIRTUAL_ONLY=1, or --virtual on the command line. */
const VIRTUAL_ONLY = !['', '0'].includes(process.env.HOVIS_VIRTUAL_ONLY ?? '') || process.argv.includes('--virtual');
/** How long closing may take: a robot that does not answer must not keep the app from quitting. */
const CLOSE_MS = 2000;

/** @type {BrowserWindow | null} */
let mainWindow = null;
/** @type {ReturnType<typeof createBackend> | null} */
let backend = null;

/** @param {string} event @param {any} payload */
function send(event, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(event, payload);
}

function start() {
  const host = electronHost(() => mainWindow);
  const services = createBackend({ host, send, virtualOnly: VIRTUAL_ONLY });
  backend = services;
  for (const channel of CHANNELS) {
    ipcMain.handle(channel, (_e, method, args) => services.handle(channel, method, args));
  }
  mainWindow = createWindow(host);
  if (SHOTS) require('./screenshot').run(mainWindow, SHOTS);
}

/** @param {import('./host').Host} host */
function createWindow(host) {
  const win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1100, minHeight: 700, backgroundColor: '#f3f5fa', title: 'HOVIS Studio',
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'), autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  // The window only ever shows the app itself; web pages open in the user's browser.
  const openOutside = (/** @type {string} */ url) => { host.openExternal(url).catch(() => undefined); };
  win.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (url === win.webContents.getURL()) return; // reloading is not leaving
    event.preventDefault();
    openOutside(url);
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'), { query: { shot: SHOTS ? '1' : '' } });
  return win;
}

/** Ports, robots and servers are let go before the app ends. */
function quitCleanly(/** @type {Electron.Event} */ event) {
  if (!backend) return;
  const closing = backend.close();
  backend = null;
  event.preventDefault();
  const limit = new Promise((r) => { setTimeout(r, CLOSE_MS); });
  // In a later turn: Electron ignores quit() until the present 'will-quit' is over.
  Promise.race([closing, limit]).finally(() => setImmediate(() => app.quit()));
}

if (SHOTS) {
  // Dev screenshots run beside a normal window (or each other): own profile, no single-instance lock.
  const profile = path.join(app.getPath('temp'), `hovis-studio-shot-${process.pid}`);
  app.setPath('appData', profile); // where the old playground app's settings would be looked for
  app.setPath('userData', profile);
  // keep painting while other windows cover this one, or captures hand back an old frame
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('disable-background-timer-throttling');
}
if (SHOTS || app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', quitCleanly);
  app.whenReady().then(start);
} else app.quit();
