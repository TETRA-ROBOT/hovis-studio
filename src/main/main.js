// @ts-check
'use strict';
const path = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { StudioService, METHODS } = require('./studio-service');

/** @type {BrowserWindow | null} */
let mainWindow = null;
if (process.env.STUDIO_SCREENSHOT_DIR) {
  // Dev screenshots run beside a normal window (or each other): own profile, no single-instance lock.
  app.setPath('userData', path.join(app.getPath('temp'), `hovis-studio-shot-${process.pid}`));
  // keep painting while other windows cover this one, or captures hand back an old frame
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('disable-background-timer-throttling');
} else if (!app.requestSingleInstanceLock()) app.quit();

const service = new StudioService((event, payload) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(event, payload);
}, () => mainWindow);

ipcMain.handle('studio', async (_e, method, args) => {
  if (!METHODS.includes(method)) return { ok: false, code: 'unknown_method' };
  try {
    return { ok: true, value: await service[method](...(Array.isArray(args) ? args : [])) };
  } catch (/** @type {any} */ err) {
    return { ok: false, code: err?.code || 'error', detail: String(err?.message ?? err) };
  }
});

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1100, minHeight: 700, backgroundColor: '#f3f5fa', title: 'HOVIS Studio',
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'), autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'), {
    query: { shot: process.env.STUDIO_SCREENSHOT_DIR ? '1' : '' },
  });
  if (process.env.STUDIO_SCREENSHOT_DIR) require('./screenshot').run(mainWindow, process.env.STUDIO_SCREENSHOT_DIR);
}

app.whenReady().then(createWindow);
app.on('window-all-closed', async () => {
  service.fleet.disconnectAll();
  await service.disconnect().catch(() => undefined);
  app.quit();
});
