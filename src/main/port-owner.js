// @ts-check
'use strict';
/**
 * One owner per serial port. The playground (HerkuleX servos on a USB cable) and the Studio (a
 * DRC-005T on a USB cable) live in one app now and must never open the same port. Whoever opens a real
 * port claims it here first and releases it when it is closed, was pulled out or did not open.
 * Virtual servos and robots never come here.
 *
 * serialport itself is only reachable through this class too, so `virtualOnly` cannot be forgotten
 * somewhere: in that mode no code gets hold of anything that opens a port.
 */
const { EventEmitter } = require('node:events');
const fs = require('node:fs');

/** @typedef {'playground' | 'studio'} Owner */

/** @param {string} code @param {string} message shown when the page has no text for the code @param {any} [info] */
function portError(code, message, info) {
  return Object.assign(new Error(message), { code, info });
}

/** '/dev/serial/by-id/usb-...' and '/dev/ttyUSB0' are one port, and so are COM3 and com3. @param {string} path */
function portKey(path) {
  const com = /^(?:\\\\[.?]\\)?(com\d+)$/i.exec(path);
  if (com) return com[1].toUpperCase();
  try {
    return fs.realpathSync(path);
  } catch {
    return path; // pulled out, or never there
  }
}

/**
 * Connecting, closing and port searches of one owner take turns, so a port never has two users inside
 * the playground or the Studio either. A newer request ends a running search: a job asks
 * `superseded()` between its steps.
 * @returns {<T>(job: (superseded: () => boolean) => Promise<T>) => Promise<T>}
 */
function takeTurns() {
  /** @type {Promise<any>} */
  let queue = Promise.resolve();
  /** @type {any} */
  let latest = null;
  return (job) => {
    const me = {};
    latest = me;
    const run = queue.then(() => job(() => latest !== me));
    queue = run.catch(() => undefined);
    return run;
  };
}

class PortOwner extends EventEmitter {
  /** @param {{ virtualOnly?: boolean, SerialPort?: any }} [options] SerialPort: a pretend class, for tests */
  constructor({ virtualOnly = false, SerialPort } = {}) {
    super();
    this.virtualOnly = virtualOnly;
    this.pretendSerialPort = SerialPort;
    /** @type {{ key: string, path: string, owner: string }[]} path = the name it was claimed by */
    this.claims = [];
    /** @type {Map<string, () => Promise<any>>} */
    this.releasers = new Map();
  }

  /** serialport's class. Loaded only when a real port is wanted. */
  get SerialPort() {
    this.requireReal();
    return this.pretendSerialPort ?? require('serialport').SerialPort;
  }

  /** @param {string} [path] */
  requireReal(path) {
    if (this.virtualOnly) throw portError('virtual_only', '가상 전용이라 진짜 포트는 열지 않아요.', { path });
  }

  /** @param {string} owner @param {() => Promise<any>} release closes that owner's port; may refuse by throwing (code 'busy') */
  register(owner, release) {
    this.releasers.set(owner, release);
  }

  /** @param {string} path @param {string} [owner] look only at this owner's ports */
  find(path, owner) {
    const claims = this.claims.filter((c) => !owner || c.owner === owner);
    const key = portKey(path);
    // Once the cable is out its device file and by-id link are gone: then the name it was claimed by has to do.
    return claims.find((c) => c.key === key) ?? claims.find((c) => c.path === path);
  }

  /** @param {string} path @param {string} owner */
  claim(path, owner) {
    this.requireReal(path);
    const claim = this.find(path);
    if (!claim) {
      this.claims.push({ key: portKey(path), path, owner });
      this.emit('change');
    } else if (claim.owner === owner) {
      Object.assign(claim, { key: portKey(path), path });
    } else {
      throw portError('port_in_use', `${path} 은(는) 앱의 다른 화면이 쓰고 있어요.`, { path, owner: claim.owner });
    }
  }

  /** Nothing happens when `owner` does not have it (any more). @param {string} path @param {string} owner */
  release(path, owner) {
    const claim = this.find(path, owner);
    if (!claim) return;
    this.claims.splice(this.claims.indexOf(claim), 1);
    this.emit('change');
  }

  /** @param {string} path @returns {string | null} */
  ownerOf(path) {
    return this.find(path)?.owner ?? null;
  }

  /** @returns {{ path: string, owner: string }[]} */
  list() {
    return this.claims.map(({ path, owner }) => ({ path, owner }));
  }

  /** Asks the present owner to disconnect; the port is free when this resolves. @param {string} path */
  async free(path) {
    const claim = this.find(path);
    if (!claim) return;
    await this.releasers.get(claim.owner)?.();
    if (this.claims.includes(claim)) this.release(claim.path, claim.owner);
  }
}

module.exports = { PortOwner, portError, portKey, takeTurns };
