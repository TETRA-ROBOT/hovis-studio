// @ts-check
'use strict';
/**
 * The Android version of main.js and preload.js in one: starts the services inside the page and puts the four
 * bridges on window before any other script of the page runs. scripts/android-bundle.js packs this file and
 * everything it needs into studio-android.js.
 */
const { NativeBridge } = require('./native');
const { createSerialPort } = require('./serial-port');
const { createWebSocket } = require('./web-socket');
const { localServer } = require('../sim/rosbridge-server'); // the bundle has rosbridge-local.js in that place
const { androidHost } = require('./host');
const { disk } = require('./node/fs');
const electron = require('./electron');
const { createRemote } = require('./remote');

const window = /** @type {any} */ (globalThis);
const native = new NativeBridge(window.HovisNative);
window.HovisNativeHost = native.host;
Object.assign(disk, { files: window.HovisBundleFiles ?? {}, native });
window.phoneRemote = createRemote(native);
window.WebSocket = createWebSocket(native, localServer);

const { createBackend } = require('../main/backend');
const backend = createBackend({ host: androidHost(native), send: electron.send, SerialPort: createSerialPort(native) });
electron.connect(backend.handle);
require('../main/preload');
require('./page').start({ native, backend });
