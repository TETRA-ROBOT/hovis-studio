// @ts-check
'use strict';
/** The app window. Everything it can do lives in the services behind backend.js. */
const path = require('node:path');
const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const { createBackend, CHANNELS } = require('./backend');
const { electronHost } = require('./host');

/** Dev only: take pictures into this folder and quit (scripts/shots.js). */
const SHOTS = process.env.STUDIO_SCREENSHOT_DIR;
/** No real serial port is opened: HOVIS_VIRTUAL_ONLY=1, or --virtual on the command line. */
const VIRTUAL_ONLY = !['', '0'].includes(process.env.HOVIS_VIRTUAL_ONLY ?? '') || process.argv.includes('--virtual');
/** Begins in the playground with its virtual servos connected: --sim, as in the old playground app. */
const SIM_FIRST = process.argv.includes('--sim');
/** How long closing may take: a robot that does not answer must not keep the app from quitting. */
const CLOSE_MS = 2000;
/** Asked before the window closes; the first button stays. Half a download leaves the robot's motions broken. */
const CLOSE_WORDS = {
  busy: {
    ko: { message: '로봇과 일하는 중이에요.', detail: '지금 끄면 로봇 안의 모션이나 설정이 깨질 수 있어요. 끝날 때까지 기다려 주세요.', buttons: ['기다릴게요', '그래도 끌래요'] },
    en: { message: 'The app is working on the robot.', detail: 'Closing now can break the motions or settings inside the robot. Please wait until it is done.', buttons: ["I'll wait", 'Close anyway'] },
  },
  unsaved: {
    ko: { message: '저장하지 않은 모션이 있어요.', detail: '지금 나가면 만든 모션이 사라져요. 스튜디오의 모션 화면에서 저장할 수 있어요.', buttons: ['돌아갈게요', '저장 안 하고 나갈래요'] },
    en: { message: 'There are motions you have not saved.', detail: 'If you leave now, they are gone. You can save them in the Motion screen of the Studio.', buttons: ['Go back', 'Leave without saving'] },
  },
};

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
  // Pictures of the fleet screen are taken with a pretend robot at this address (scripts/fake-hovis.js).
  const pretendRobots = SHOTS && process.env.STUDIO_FLEET ? [process.env.STUDIO_FLEET] : [];
  const services = createBackend({ host, send, virtualOnly: VIRTUAL_ONLY, pretendRobots });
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
  askBeforeLeaving(win);
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'), { query: { shot: SHOTS ? '1' : '', sim: SIM_FIRST ? '1' : '' } });
  return win;
}

/**
 * Closing the window in the middle of a job on the robot, or with motions that are not saved (the page
 * says so with its beforeunload), needs a yes. @param {BrowserWindow} win
 */
function askBeforeLeaving(win) {
  /** What the user said yes to. */
  const agreed = { busy: false, unsaved: false };
  let asking = false;
  let closing = false; // or only reloading
  /** @param {'busy' | 'unsaved'} why @param {() => void} go tries again */
  const ask = async (why, go) => {
    if (asking) return;
    asking = true;
    const words = CLOSE_WORDS[why][backend?.services.settings.get('prefs', {})?.lang === 'en' ? 'en' : 'ko'];
    // Not the kind of question that stops everything: what the robot does goes on while it is open.
    const { response } = await dialog.showMessageBox(win, { type: 'warning', title: 'HOVIS Studio', ...words, defaultId: 0, cancelId: 0, noLink: true });
    asking = false;
    if (win.isDestroyed()) return;
    agreed[why] = response === 1;
    if (agreed[why]) {
      go();
      return;
    }
    Object.assign(agreed, { busy: false, unsaved: false });
    backend?.services.studio.updater?.stay();
  };
  win.on('close', (event) => {
    closing = agreed.busy || !backend?.services.studio.busy;
    if (closing) return;
    event.preventDefault();
    ask('busy', () => win.close());
  });
  win.webContents.on('will-prevent-unload', (event) => {
    const go = closing ? () => win.close() : () => win.webContents.reload();
    closing = false;
    if (agreed.unsaved || SHOTS) event.preventDefault(); // here that means: leave after all
    else ask('unsaved', go);
  });
  win.webContents.on('did-finish-load', () => Object.assign(agreed, { busy: false, unsaved: false }));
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
