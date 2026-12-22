// @ts-check
'use strict';
/**
 * Everything the page may ask the main process for. Each method is listed in METHODS; the IPC
 * handler refuses anything else.
 */
const fs = require('node:fs');
const path = require('node:path');
const { app, dialog } = require('electron');
const library = require('./library');
const { DrcLink, VirtualDrc } = require('./drc-link');
const dmt = require('../core/dmt');
const drc = require('../core/drc');
const boot = require('../core/bootloader');

const METHODS = [
  'getSettings', 'addDrsimFolder', 'removeDrsimFolder', 'listRobots', 'loadRobot',
  'openMotion', 'saveMotion', 'openProgram', 'saveProgram',
  'listPorts', 'findRobot', 'connect', 'disconnect', 'connection',
  'livePose', 'readPose', 'playMotion', 'stopMotion', 'buzz', 'torque', 'playTask',
  'robotMotions', 'download',
];

class StudioService {
  /** @param {(event: string, payload: any) => void} send @param {() => any} window */
  constructor(send, window) {
    this.send = send;
    this.window = window;
    /** @type {DrcLink | VirtualDrc | null} */
    this.link = null;
    this.busy = false;
    this.settingsPath = path.join(app.getPath('userData'), 'settings.json');
    this.settings = this.readSettings();
  }

  readSettings() {
    try {
      return { drsimFolders: [], ...JSON.parse(fs.readFileSync(this.settingsPath, 'utf8')) };
    } catch {
      const found = library.candidateFolders().filter(library.isDrsimFolder);
      if (process.env.HOVIS_DRSIM_DIR) found.push(...library.findDrsimFolders(process.env.HOVIS_DRSIM_DIR));
      return { drsimFolders: found };
    }
  }

  writeSettings() {
    fs.mkdirSync(path.dirname(this.settingsPath), { recursive: true });
    fs.writeFileSync(this.settingsPath, JSON.stringify(this.settings, null, 2));
  }

  getSettings() {
    return this.settings;
  }

  async addDrsimFolder() {
    const r = await dialog.showOpenDialog(this.window(), {
      title: 'DR-SIM 폴더 고르기 (설치한 곳 또는 압축을 푼 곳)', properties: ['openDirectory'],
    });
    if (r.canceled || !r.filePaths[0]) return { added: 0 };
    const found = library.findDrsimFolders(r.filePaths[0]).filter((f) => !this.settings.drsimFolders.includes(f));
    this.settings.drsimFolders.push(...found);
    this.writeSettings();
    return { added: found.length };
  }

  /** @param {string} folder */
  removeDrsimFolder(folder) {
    this.settings.drsimFolders = this.settings.drsimFolders.filter((f) => f !== folder);
    this.writeSettings();
  }

  listRobots() {
    return library.listRobots(this.settings.drsimFolders);
  }

  /** @param {string} id */
  loadRobot(id) {
    if (!this.listRobots().some((r) => r.id === id && !r.missing)) throw new Error('unknown robot');
    return library.loadRobot(id);
  }

  async openMotion() {
    const r = await dialog.showOpenDialog(this.window(), {
      title: '모션 열기', filters: [{ name: 'DR-SIM 모션', extensions: ['dmt'] }], properties: ['openFile', 'multiSelections'],
    });
    if (r.canceled) return [];
    return r.filePaths.map((file) => {
      const m = dmt.parseDmt(fs.readFileSync(file), path.basename(file, path.extname(file)));
      return { file, motion: toPlain(m) };
    });
  }

  /** @param {any} motion @param {string} [file] */
  async saveMotion(motion, file) {
    let target = file;
    if (!target) {
      const r = await dialog.showSaveDialog(this.window(), {
        title: '모션 저장', defaultPath: `${motion.name || 'motion'}.dmt`, filters: [{ name: 'DR-SIM 모션', extensions: ['dmt'] }],
      });
      if (r.canceled || !r.filePath) return null;
      target = r.filePath;
    }
    fs.writeFileSync(target, dmt.writeDmt(fromPlain(motion)));
    return { file: target, name: path.basename(target, path.extname(target)) };
  }

  async openProgram() {
    const r = await dialog.showOpenDialog(this.window(), {
      title: '블록 프로그램 열기', filters: [{ name: 'HOVIS Studio 프로그램', extensions: ['hvs'] }], properties: ['openFile'],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    return { file: r.filePaths[0], program: JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')) };
  }

  /** @param {any} program @param {string} [file] */
  async saveProgram(program, file) {
    let target = file;
    if (!target) {
      const r = await dialog.showSaveDialog(this.window(), {
        title: '블록 프로그램 저장', defaultPath: 'program.hvs', filters: [{ name: 'HOVIS Studio 프로그램', extensions: ['hvs'] }],
      });
      if (r.canceled || !r.filePath) return null;
      target = r.filePath;
    }
    fs.writeFileSync(target, JSON.stringify(program, null, 2));
    return { file: target };
  }

  async listPorts() {
    return DrcLink.list();
  }

  /**
   * Finds the port a DRC-005T answers on (its STAT reply; nothing moves) and connects to it.
   * 115200 is the controller's speed out of the box; the others only if someone changed it.
   * @returns {Promise<{ path: string, baud: number } | null>}
   */
  async findRobot() {
    await this.disconnect();
    const ports = await DrcLink.list();
    for (const baud of [115200, 57600, 200000, 250000, 400000, 500000, 666666]) {
      for (const p of ports) {
        const link = new DrcLink(p.path, baud);
        let found = false;
        try {
          await link.open();
          found = (await link.probe()) || (await link.probe());
        } catch {
          // in use by another program, or gone
        }
        await link.close().catch(() => undefined);
        if (found) {
          await this.connect(p.path, baud);
          return { path: p.path, baud };
        }
      }
    }
    return null;
  }

  /** @param {string} portPath 'virtual' for the virtual robot @param {number} baud */
  async connect(portPath, baud = 115200) {
    await this.disconnect();
    const link = portPath === 'virtual' ? new VirtualDrc() : new DrcLink(portPath, baud);
    await link.open();
    link.on('close', () => {
      if (this.link === link && !this.busy) {
        this.link = null;
        this.send('connection', null);
      }
    });
    this.link = link;
    this.send('connection', this.connection());
    return this.connection();
  }

  async disconnect() {
    const link = this.link;
    this.link = null;
    await link?.close();
    this.send('connection', null);
  }

  connection() {
    return this.link ? { path: this.link.path, virtual: this.link instanceof VirtualDrc } : null;
  }

  requireLink() {
    if (!this.link) throw Object.assign(new Error('not connected'), { code: 'not_connected' });
    if (this.busy) throw Object.assign(new Error('busy'), { code: 'busy' });
    return this.link;
  }

  /** @param {{ id: number, position: number }[]} targets @param {number} ms */
  async livePose(targets, ms) {
    await this.requireLink().write(drc.moveServos(targets, ms));
  }

  /**
   * The servos' present positions, for teaching by hand (torque off, move the robot, read it).
   * @param {number[]} ids servo IDs @returns {Promise<(number | null)[]>} null for a servo that did not answer
   */
  async readPose(ids) {
    const link = this.requireLink();
    this.busy = true;
    try {
      return await link.readPositions(ids.map((id) => id | 0));
    } finally {
      this.busy = false;
    }
  }

  /** @param {number} no @param {boolean} ready */
  async playMotion(no, ready) {
    await this.requireLink().write(drc.playMotion(no, ready));
  }

  async stopMotion() {
    await this.requireLink().write(drc.stopMotion());
  }

  /** @param {number} no */
  async buzz(no) {
    await this.requireLink().write(drc.playBuzz(no));
  }

  /** @param {boolean} on */
  async torque(on) {
    await this.requireLink().write(drc.torqueAll(on));
  }

  /** @param {number} instruction */
  async playTask(instruction) {
    await this.requireLink().write(drc.playTask(instruction));
  }

  /** Lists the motions stored in the controller (enters and leaves the bootloader). */
  async robotMotions() {
    const link = this.requireLink();
    this.busy = true;
    try {
      const flash = await link.enterBootloader();
      try {
        return await boot.listMotions(flash);
      } finally {
        await link.quitBootloader(flash);
      }
    } finally {
      this.busy = false;
    }
  }

  /** @param {{ name: string, motion: any }[]} items written to slots 0.. in this order */
  async download(items) {
    const link = this.requireLink();
    this.busy = true;
    try {
      this.send('download', { step: 'enter', done: 0, total: items.length });
      const flash = await link.enterBootloader();
      try {
        await boot.downloadAll(flash, items.map((it) => ({ motion: fromPlain(it.motion), name: asciiName(it.name) })),
          (step, done, total) => this.send('download', { step, done, total }));
        return await boot.listMotions(flash);
      } finally {
        this.send('download', { step: 'quit', done: items.length, total: items.length });
        await link.quitBootloader(flash);
      }
    } finally {
      this.busy = false;
    }
  }
}

/** DR-SIM's motion list shows names as single-byte text. @param {string} name */
function asciiName(name) {
  const plain = (name || '').replace(/[^\x20-\x7e]+/g, ' ').replace(/\s+/g, ' ').trim();
  return (/[A-Za-z]/.test(plain) ? plain : 'motion ' + plain).trim().slice(0, 20);
}

/** Buffers do not survive IPC as Buffers; send plain arrays. @param {dmt.Motion} m */
function toPlain(m) {
  return {
    name: m.name, axes: m.axes, kind: m.kind, header: [...m.header], trailer: [...m.trailer], sourceFrames: m.sourceFrames,
    frames: m.frames.map((f) => ({ flag: f.flag, positions: f.positions, time: f.time, delay: f.delay, extra: [...f.extra] })),
  };
}

/** @returns {dmt.Motion} */
function fromPlain(p) {
  return {
    name: String(p.name || ''), axes: p.axes | 0, kind: p.kind | 0, header: Buffer.from(p.header || []),
    trailer: Buffer.from(p.trailer || []), sourceFrames: p.sourceFrames | 0,
    frames: p.frames.map((f) => ({
      flag: f.flag | 0, positions: f.positions.map(Number), time: Number(f.time), delay: Number(f.delay),
      extra: Buffer.from(f.extra || new Array(30).fill(0)),
    })),
  };
}

module.exports = { StudioService, METHODS, toPlain, fromPlain };
