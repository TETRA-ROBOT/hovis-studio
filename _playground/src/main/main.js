// @ts-check
'use strict';
const path = require('node:path');
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const { ServoService, METHODS } = require('./servo-service');
const files = require('./files');

/** @type {BrowserWindow | null} */
let mainWindow = null;

// Only one app may own the serial port at a time.
if (!app.requestSingleInstanceLock()) app.quit();

function send(event, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(event, payload);
}

const service = new ServoService(send);

/** Every renderer call returns { ok, value } or { ok: false, code } so error codes survive IPC. */
function registerIpc() {
  ipcMain.handle('servo', async (_event, method, args) => {
    if (!METHODS.includes(method)) return { ok: false, code: 'unknown_method' };
    try {
      return { ok: true, value: await service[method](...(Array.isArray(args) ? args : [])) };
    } catch (/** @type {any} */ err) {
      return { ok: false, code: err?.code || err?.message || 'unknown', detail: String(err?.message ?? err) };
    }
  });
  ipcMain.handle('files', async (_event, method, args) => {
    if (!files.METHODS.includes(method)) return { ok: false, code: 'unknown_method' };
    try {
      return { ok: true, value: await files[method](mainWindow, ...(Array.isArray(args) ? args : [])) };
    } catch (/** @type {any} */ err) {
      return { ok: false, code: err?.code || err?.message || 'unknown', detail: String(err?.message ?? err) };
    }
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 1000,
    minHeight: 680,
    backgroundColor: '#eaf6ff',
    title: 'HerkuleX Playground',
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'), {
    query: {
      sim: process.argv.includes('--sim') ? '1' : '',
      shot: process.env.PLAYGROUND_SCREENSHOT_DIR ? '1' : '',
    },
  });
  // The app never navigates; links open in the user's browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  return win;
}

app.whenReady().then(() => {
  registerIpc();
  mainWindow = createWindow();
  if (process.env.PLAYGROUND_SCREENSHOT_DIR) {
    require('./screenshot').run(mainWindow, process.env.PLAYGROUND_SCREENSHOT_DIR);
  }
});

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on('window-all-closed', async () => {
  await service.disconnect();
  app.quit();
});
