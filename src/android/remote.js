// @ts-check
'use strict';
/**
 * window.phoneRemote: how the page (renderer/js/remote-tab.js) places the remote control's screens, which Android
 * draws (ui/RemotePanel.kt), and hears which robot they are connected to. Sizes go over in real pixels.
 */

/** @typedef {{ kind: 'bluetooth' | 'usb' | 'demo', name: string }} RemoteRobot */

/** @param {import('./native').NativeBridge} native */
function createRemote(native) {
  /** @type {RemoteRobot | null} */
  let state = null;
  /** @type {Set<() => void>} */
  const listeners = new Set();
  let last = '';
  native.on('remote', (robot) => {
    state = robot && robot.kind ? robot : null;
    for (const callback of listeners) callback();
  });
  /** Only news goes over: the page asks at every step of an animation. @param {any} place */
  const send = (place) => {
    const text = JSON.stringify(place);
    if (text === last) return;
    last = text;
    native.call('remotePlace', place).catch((err) => console.error(err));
  };
  return {
    get state() { return state; },
    /** @param {() => void} callback */
    onState(callback) { listeners.add(callback); },
    /** @param {{ x: number, y: number, width: number, height: number, scale: number, covered: boolean }} place */
    show({ x, y, width, height, scale, covered }) {
      const px = (/** @type {number} */ v) => Math.round(v * scale);
      send({ shown: true, covered, x: px(x), y: px(y), width: px(x + width) - px(x), height: px(y + height) - px(y) });
    },
    hide() { send({ shown: false }); },
    cut: () => native.call('remoteCut'),
    /** @param {'connect'} screen */
    open: (screen) => native.call('remoteOpen', { screen }),
    /** The first screen is there. */
    ready() { native.call('remoteReady').catch((err) => console.error(err)); },
    /** @param {string} code */
    language(code) { native.call('remoteLanguage', { code }).catch((err) => console.error(err)); },
  };
}

module.exports = { createRemote };
