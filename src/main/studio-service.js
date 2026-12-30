// @ts-check
'use strict';
/**
 * The Studio's services: robot models, motion files, a DRC-005T on a USB port, the fleet, updates.
 * The page may call what is listed in METHODS; backend.js refuses anything else.
 */
const fs = require('node:fs');
const path = require('node:path');
const library = require('./library');
const { DrcLink, VirtualDrc } = require('./drc-link');
const { portError, takeTurns } = require('./port-owner');
const dmt = require('../core/dmt');
const drc = require('../core/drc');
const boot = require('../core/bootloader');
const { Glide } = require('../core/glide');
const match = require('../core/robot-match');
const { Fleet } = require('./fleet');
const cal = require('../core/calibration');

const METHODS = [
  'getSettings', 'addDrsimFolder', 'removeDrsimFolder', 'listRobots', 'loadRobot',
  'openMotion', 'saveMotion', 'openProgram', 'saveProgram',
  'listPorts', 'findRobot', 'connect', 'disconnect', 'connection',
  'livePose', 'readPose', 'checkRobot', 'playMotion', 'stopMotion', 'buzz', 'torque', 'playTask',
  'robotMotions', 'download',
  'fleetList', 'fleetAdd', 'fleetRemove', 'fleetConnect', 'fleetDisconnect', 'fleetWatch', 'fleetDrive',
  'fleetStop', 'fleetMotion', 'fleetTorque', 'fleetMapping', 'fleetSaveMap', 'fleetResetPose', 'saveMapImage',
  'fleetNavigation', 'fleetGoto', 'fleetCancelGoal', 'fleetSetPose', 'fleetWalkSteps', 'fleetSetWalk', 'fleetPractice',
  'calibrationRead', 'calibrationApply', 'calibrationClear',
  'appVersion', 'updateCheck', 'updateInstall', 'updateSkip', 'updateSetAuto',
];

/** This part's name at the port owner. */
const OWNER = 'studio';
/** 115200 is the controller's speed out of the box; the others only if someone changed it. */
const BAUDS = [115200, 57600, 200000, 250000, 400000, 500000, 666666];

const MOTION_FILES = [{ name: 'DR-SIM 모션', extensions: ['dmt'] }];
const PROGRAM_FILES = [{ name: 'HOVIS Studio 프로그램', extensions: ['hvs'] }];

class StudioService {
  /**
   * @param {{ send: (event: string, payload: any) => void, host: import('./host').Host,
   *   settings: import('./settings').SettingsStore, ports: import('./port-owner').PortOwner,
   *   updater?: any, fleet?: any }} parts updater: only the installed app has one
   */
  constructor({ send, host, settings, ports, updater = null, fleet }) {
    this.send = send;
    this.host = host;
    this.settings = settings;
    this.ports = ports;
    this.updater = updater;
    this.fleet = fleet ?? new Fleet(send, {
      load: () => settings.get('fleet', []),
      save: (robots) => settings.set('fleet', robots),
    });
    /** @type {DrcLink | VirtualDrc | null} */
    this.link = null;
    this.busy = false;
    this.glide = new Glide();
    /** @type {Promise<void> | null} the robot's place is being read before it follows */
    this.locating = null;
    /** @type {object | null} the newest pose that waits for that */
    this.waitingPose = null;
    this.inTurn = takeTurns();
    ports.register(OWNER, () => this.giveUpPort());
    /** @type {Set<string>} files picked in a dialog since the start: only these are written without asking */
    this.picked = new Set();
    this.drsimFound = settings.get('drsimFolders') ? [] : findDrsim();
  }

  /** The folders the user chose; until then the ones found by themselves. @returns {string[]} */
  drsimFolders() {
    return this.settings.get('drsimFolders', this.drsimFound);
  }

  getSettings() {
    return { ...this.settings.all(), drsimFolders: this.drsimFolders() };
  }

  appVersion() {
    return this.host.version;
  }

  /**
   * @param {boolean} auto the check at start-up: skipped when turned off, in screenshots, or for a
   *   version the user chose to skip (then `newer` stays true but `skipped` says so)
   */
  async updateCheck(auto = false) {
    const prefs = { auto: true, skipped: '', ...this.settings.get('update', {}) };
    const quiet = !prefs.auto || (process.env.STUDIO_SCREENSHOT_DIR && !process.env.STUDIO_UPDATE_URL);
    if (!this.updater || (auto && quiet)) {
      return { current: this.host.version, newer: false, off: true, auto: prefs.auto };
    }
    const r = await this.updater.check();
    return { ...r, skipped: r.latest === prefs.skipped, auto: prefs.auto };
  }

  async updateInstall() {
    if (this.busy) throw Object.assign(new Error('busy'), { code: 'busy' });
    if (!this.updater) throw Object.assign(new Error('업데이트는 설치한 앱에서 할 수 있어요.'), { code: 'preview_only' });
    return this.updater.install();
  }

  /** @param {string} version */
  updateSkip(version) {
    this.settings.set('update', { auto: true, ...this.settings.get('update', {}), skipped: String(version || '') });
  }

  /** @param {boolean} on */
  updateSetAuto(on) {
    this.settings.set('update', { skipped: '', ...this.settings.get('update', {}), auto: !!on });
  }

  async addDrsimFolder() {
    const folder = await this.host.pickFolder({ title: 'DR-SIM 폴더 고르기 (설치한 곳 또는 압축을 푼 곳)' });
    if (!folder) return { added: 0 };
    const known = this.drsimFolders();
    const found = library.findDrsimFolders(folder).filter((f) => !known.includes(f));
    this.settings.set('drsimFolders', [...known, ...found]);
    return { added: found.length };
  }

  /** @param {string} folder */
  removeDrsimFolder(folder) {
    this.settings.set('drsimFolders', this.drsimFolders().filter((f) => f !== folder));
  }

  listRobots() {
    return library.listRobots(this.drsimFolders());
  }

  /** @param {string} id */
  loadRobot(id) {
    if (!this.listRobots().some((r) => r.id === id && !r.missing)) throw new Error('unknown robot');
    return library.loadRobot(id);
  }

  async openMotion() {
    const files = await this.host.openFiles({ title: '모션 열기', filters: MOTION_FILES, multi: true });
    return files.map((file) => {
      this.picked.add(file);
      const m = dmt.parseDmt(fs.readFileSync(file), path.basename(file, path.extname(file)));
      return { file, motion: toPlain(m) };
    });
  }

  /** @param {any} motion @param {string} [file] */
  async saveMotion(motion, file) {
    const target = await this.saveTarget(file, { title: '모션 저장', defaultPath: `${motion.name || 'motion'}.dmt`, filters: MOTION_FILES });
    if (!target) return null;
    fs.writeFileSync(target, dmt.writeDmt(fromPlain(motion)));
    return { file: target, name: path.basename(target, path.extname(target)) };
  }

  async openProgram() {
    const [file] = await this.host.openFiles({ title: '블록 프로그램 열기', filters: PROGRAM_FILES });
    if (!file) return null;
    this.picked.add(file);
    return { file, program: JSON.parse(fs.readFileSync(file, 'utf8')) };
  }

  /** @param {any} program @param {string} [file] */
  async saveProgram(program, file) {
    const target = await this.saveTarget(file, { title: '블록 프로그램 저장', defaultPath: 'program.hvs', filters: PROGRAM_FILES });
    if (!target) return null;
    fs.writeFileSync(target, JSON.stringify(program, null, 2));
    return { file: target };
  }

  /**
   * Where to save: `file` again when the user picked it before, else they are asked. The page cannot
   * have any other file overwritten just by naming it.
   * @param {string | undefined} file @param {Parameters<import('./host').Host['saveFile']>[0]} question
   */
  async saveTarget(file, question) {
    if (file && this.picked.has(file)) return file;
    const target = await this.host.saveFile(file ? { ...question, defaultPath: file } : question);
    if (target) this.picked.add(target);
    return target;
  }

  /* ---------- the DRC-005T on a USB port ---------- */

  async listPorts() {
    if (this.ports.virtualOnly) return [];
    const list = await DrcLink.list(this.ports.SerialPort);
    return list.map((p) => ({ ...p, owner: this.ports.ownerOf(p.path) }));
  }

  /**
   * Finds the port a DRC-005T answers on (its STAT reply; nothing moves) and connects to it. A port the
   * playground uses is left alone and named in `skipped`. When nothing answers and a port could not even
   * be opened (no right to, or another program has it), that is the error: "check the cable" would not help.
   * @returns {Promise<{ path: string, baud: number, skipped: string[] } | { path: null, skipped: string[] } | null>}
   */
  async findRobot() {
    this.ports.requireReal();
    this.requireIdle();
    return this.inTurn(async (superseded) => {
      await this.closeLink();
      const ports = await this.listPorts();
      /** @type {Set<string>} */
      const skipped = new Set();
      /** @type {any[]} */
      const shut = [];
      for (const baud of BAUDS) {
        for (const { path: port } of ports) {
          if (superseded()) return null; // the user connects somewhere else meanwhile
          if (!(await this.answers(port, baud, skipped, shut))) continue;
          await this.openLink(port, baud);
          return { path: port, baud, skipped: [...skipped] };
        }
      }
      if (skipped.size) return { path: null, skipped: [...skipped] };
      if (shut.length) throw shut[0];
      return null;
    });
  }

  /**
   * Whether a DRC-005T answers here. @param {string} port @param {number} baud
   * @param {Set<string>} skipped gets ports of the playground @param {any[]} shut gets why a port could not be opened
   */
  async answers(port, baud, skipped, shut) {
    try {
      const link = await this.openPort(port, baud);
      try {
        return (await link.probe()) || (await link.probe());
      } finally {
        await this.closePort(link);
      }
    } catch (/** @type {any} */ err) {
      if (err?.code === 'port_in_use') skipped.add(port);
      if (err?.code === 'permission' || err?.code === 'port_busy') shut.push(err);
      return false; // in use here or by another program, or gone
    }
  }

  /** @param {string} portPath 'virtual' for the virtual robot @param {number} [baud] */
  async connect(portPath, baud = 115200) {
    this.requireIdle();
    return this.inTurn(async () => {
      await this.closeLink();
      await this.openLink(portPath, baud);
      return this.connection();
    });
  }

  async disconnect() {
    this.requireIdle();
    await this.hangUp();
  }

  /** The playground wants the port. */
  async giveUpPort() {
    await this.disconnect();
  }

  /** Nobody cuts a job on the robot: half a motion table is worse than waiting. */
  requireIdle() {
    if (this.busy) throw portError('busy', '스튜디오가 로봇과 일하는 중이에요. 끝나면 다시 해 주세요.', { owner: OWNER });
  }

  /** Lets go of the robot whatever is going on. */
  hangUp() {
    return this.inTurn(() => this.closeLink());
  }

  /** @param {string} portPath @param {number} baud */
  async openLink(portPath, baud) {
    const link = portPath === 'virtual' ? new VirtualDrc() : await this.openPort(portPath, baud);
    link.on('close', () => { if (!this.busy) this.lost(link); }); // while busy: looked at when the job ends
    this.link = link;
    this.glide.forget();
    this.send('connection', this.connection());
  }

  /** Closes the link and tells the page. */
  async closeLink() {
    const link = this.link;
    this.link = null;
    if (link) await this.closePort(link);
    this.send('connection', null);
  }

  /** The cable was pulled out, or the port broke. @param {DrcLink | VirtualDrc} link */
  lost(link) {
    return this.inTurn(async () => {
      if (this.link === link) await this.closeLink();
    });
  }

  /** Claims a real port, then opens it. A port that does not open is given back. @param {string} port @param {number} baud */
  async openPort(port, baud) {
    this.ports.claim(port, OWNER);
    const link = new DrcLink(port, baud, this.ports.SerialPort);
    try {
      await link.open();
      return link;
    } catch (err) {
      this.ports.release(port, OWNER);
      throw err;
    }
  }

  /** @param {DrcLink | VirtualDrc} link */
  async closePort(link) {
    await link.close();
    if (link instanceof DrcLink) this.ports.release(link.path, OWNER);
  }

  /** For closing the app. */
  async close() {
    await Promise.allSettled([this.fleet.disconnectAll(), this.hangUp()]);
  }

  connection() {
    return this.link ? { path: this.link.path, virtual: this.link instanceof VirtualDrc } : null;
  }

  requireLink() {
    if (!this.link) throw Object.assign(new Error('not connected'), { code: 'not_connected' });
    if (this.busy) throw Object.assign(new Error('busy'), { code: 'busy' });
    return this.link;
  }

  /**
   * Runs a job that has the robot to itself. The port may close and open again on the way (bootloader),
   * so a cable pulled out meanwhile is only noticed at the end. Then that is the error, whatever the job
   * stumbled over.
   * @template T @param {(link: DrcLink | VirtualDrc) => Promise<T>} job @returns {Promise<T>}
   */
  async withLink(job) {
    const link = this.requireLink();
    this.busy = true;
    try {
      return await job(link);
    } catch (err) {
      throw link.isOpen ? err : portError('unplugged', String(/** @type {any} */ (err)?.message ?? err), { path: link.path });
    } finally {
      this.busy = false;
      if (!link.isOpen) this.lost(link);
    }
  }

  /**
   * A job on the controller's memory. The controller always goes back to normal afterwards; when that
   * fails, too, the job's own error is the one worth knowing.
   * @template T @param {DrcLink | VirtualDrc} link @param {(flash: any) => Promise<T>} job
   * @param {() => void} [leaving] called before the controller goes back to normal @returns {Promise<T>}
   */
  async withFlash(link, job, leaving = () => undefined) {
    this.glide.forget();
    const flash = await link.enterBootloader();
    let value;
    try {
      value = await job(flash);
    } catch (err) {
      leaving();
      await link.quitBootloader(flash).catch(() => undefined);
      throw err;
    }
    leaving();
    await link.quitBootloader(flash);
    return value;
  }

  /**
   * The real robot follows the 3D robot. When nobody knows where it is, its servos are read first, and a pose
   * far away is taken slowly (see glide.js).
   * @param {{ id: number, position: number }[]} targets @param {number} ms
   * @param {boolean} [stop] the 3D robot was stopped: a robot still on its way to it stops where it is
   */
  async livePose(targets, ms, stop = false) {
    if (!this.locating) this.requireLink();
    if (stop && (this.locating || !this.glide.known)) {
      this.waitingPose = null; // it has not started yet
      return;
    }
    if (this.locating || !this.glide.known) {
      const mine = {};
      this.waitingPose = mine;
      this.locating ??= this.locate(targets.map((t) => t.id)).finally(() => { this.locating = null; });
      await this.locating;
      if (this.waitingPose !== mine) return; // a newer pose goes instead
      this.waitingPose = null;
    }
    const link = this.requireLink();
    const here = stop ? this.glide.brake() : null;
    if (here) await link.write(drc.moveServos(here, 100));
    else await link.write(drc.moveServos(targets, this.glide.next(targets, ms)));
  }

  /** @param {number[]} ids */
  async locate(ids) {
    await this.withLink(async (link) => {
      const at = await this.readChosen(link, ids);
      // Servos of the virtual robot are nowhere until they are moved: they may start anywhere.
      if (link instanceof VirtualDrc && at.every((p) => p === null)) at.fill(512);
      this.glide.know(ids, at);
    });
  }

  /**
   * The servos' present positions, for teaching by hand (torque off, move the robot, read it).
   * @param {number[]} ids servo IDs @returns {Promise<(number | null)[]>} null for a servo that did not answer
   */
  async readPose(ids) {
    const list = ids.map((id) => id | 0);
    return this.withLink(async (link) => {
      const at = await this.readChosen(link, list);
      if (at.some((p) => p !== null)) this.glide.know(list, at);
      return at;
    });
  }

  /**
   * Throws 'wrong_robot' when another robot than the chosen one is on the cable: before something goes to it
   * that was made for the chosen one. @param {number[]} ids all servo IDs of the chosen robot
   */
  async checkRobot(ids) {
    await this.withLink((link) => this.readChosen(link, ids.map((id) => id | 0)));
  }

  /**
   * Reads the chosen robot's servos, and asks for the ones only another robot has. Each time: the cable may
   * have moved to another robot while the port stayed open.
   * @param {DrcLink | VirtualDrc} link @param {number[]} ids @returns {Promise<(number | null)[]>}
   */
  async readChosen(link, ids) {
    const at = await link.readPositions(ids);
    if (link instanceof VirtualDrc) return at; // it is whatever robot was chosen
    const others = match.ALL.filter((id) => !ids.includes(id));
    const there = await link.readEach(others, 50); // they answer in about 16 ms
    const present = [...ids.filter((_, k) => at[k] !== null), ...others.filter((_, k) => there[k] !== null)];
    const info = match.otherRobot(ids, present);
    if (info) {
      this.glide.forget();
      throw Object.assign(new Error('wrong_robot'), { code: 'wrong_robot', info });
    }
    return at;
  }

  /** @param {number} no @param {boolean} ready */
  async playMotion(no, ready) {
    this.glide.forget();
    await this.requireLink().write(drc.playMotion(no, ready));
  }

  async stopMotion() {
    this.glide.forget();
    await this.requireLink().write(drc.stopMotion());
  }

  /** @param {number} no */
  async buzz(no) {
    await this.requireLink().write(drc.playBuzz(no));
  }

  /** @param {boolean} on */
  async torque(on) {
    this.glide.forget(); // without torque it is moved by hand
    await this.requireLink().write(drc.torqueAll(on));
  }

  /** @param {number} instruction */
  async playTask(instruction) {
    this.glide.forget();
    await this.requireLink().write(drc.playTask(instruction));
  }

  /** Lists the motions stored in the controller (enters and leaves the bootloader). */
  async robotMotions() {
    return this.withLink((link) => this.withFlash(link, (flash) => boot.listMotions(flash)));
  }

  /** @param {{ name: string, motion: any }[]} items written to slots 0.. in this order */
  async download(items) {
    return this.withLink(async (link) => {
      this.send('download', { step: 'enter', done: 0, total: items.length });
      return this.withFlash(link, async (flash) => {
        await boot.downloadAll(flash, items.map((it) => ({ motion: fromPlain(it.motion), name: asciiName(it.name) })),
          (step, done, total) => this.send('download', { step, done, total }));
        return boot.listMotions(flash);
      }, () => this.send('download', { step: 'quit', done: items.length, total: items.length }));
    });
  }

  /* ---------- 관제: HOVIS robots running herkulex_buddy's hovis.launch.py (see fleet.js) ---------- */

  fleetList() { return this.fleet.list(); }

  /** @param {{ name?: string, model?: string, address: string }} input */
  fleetAdd(input) { return this.fleet.add(input); }

  /** @param {string} id */
  fleetRemove(id) { return this.fleet.remove(id); }

  /** @param {string} id */
  fleetConnect(id) { return this.fleet.connect(id); }

  /** @param {string} id */
  fleetDisconnect(id) { this.fleet.disconnect(id); }

  /** @param {string | null} id */
  fleetWatch(id) { this.fleet.watch(id); }

  /** @param {string} id @param {number} vx @param {number} vy @param {number} wz */
  fleetDrive(id, vx, vy, wz) { this.fleet.drive(id, vx, vy, wz); }

  /** @param {string} id */
  fleetStop(id) { return this.fleet.stop(id); }

  /** @param {string} id @param {number} no @param {boolean} ready */
  fleetMotion(id, no, ready) { return this.fleet.motion(id, no, ready); }

  /** @param {string} id @param {boolean} on */
  fleetTorque(id, on) { return this.fleet.torque(id, on); }

  /** @param {string} id @param {boolean} on */
  fleetMapping(id, on) { return this.fleet.mapping(id, on); }

  /** @param {string} id @param {string} name */
  fleetSaveMap(id, name) { return this.fleet.saveMap(id, name); }

  /** @param {string} id */
  fleetResetPose(id) { return this.fleet.resetPose(id); }

  /** @param {string} id @param {string} mapName '' turns navigation off */
  fleetNavigation(id, mapName) { return this.fleet.navigation(id, mapName); }

  /** @param {string} id @param {number} x @param {number} y @param {number} yaw */
  fleetGoto(id, x, y, yaw) { return this.fleet.goto(id, x, y, yaw); }

  /** @param {string} id */
  fleetCancelGoal(id) { return this.fleet.cancelGoal(id); }

  /** @param {string} id @param {number} x @param {number} y @param {number} yaw */
  fleetSetPose(id, x, y, yaw) { return this.fleet.setPose(id, x, y, yaw); }

  /** @param {string} id @param {string} walk @param {number} count */
  fleetWalkSteps(id, walk, count) { return this.fleet.walkSteps(id, walk, count); }

  /** @param {string} id @param {any} setting */
  fleetSetWalk(id, setting) { return this.fleet.setWalk(id, setting); }

  /** A virtual HOVIS in a virtual room. @param {string} model */
  fleetPractice(model) { return this.fleet.practice(model); }

  /* ---------- servo zero calibration: 'usb' (the DRC on this computer's port) or a 관제 robot id ---------- */

  /** @param {string} source @param {number[]} ids @param {number[]} [targets] where a hand-posed robot stands, for the virtual robot */
  async calibrationRead(source, ids, targets = []) {
    if (source !== 'usb') return this.fleet.calibrateServos(source, { ids, targets: [], apply: false, clear: false });
    if (this.link instanceof VirtualDrc && targets.length === ids.length) this.link.seat(ids, targets);
    return this.withLink(async (link) => {
      const servos = await cal.readAll(servoIo(link), ids.map((i) => i | 0));
      const answered = servos.filter((x) => x.position >= 0).length;
      return { ok: true, message: `서보 ${answered}/${ids.length}개를 읽었어요.`, servos };
    });
  }

  /** @param {string} source @param {number[]} ids @param {number[]} targets */
  async calibrationApply(source, ids, targets) {
    if (source !== 'usb') return this.fleet.calibrateServos(source, { ids, targets, apply: true, clear: false });
    return this.usbCalibrate(ids, (io, id, k) => cal.calibrate(io, id, targets[k]), '영점을 맞췄어요');
  }

  /** @param {string} source @param {number[]} ids */
  async calibrationClear(source, ids) {
    if (source !== 'usb') return this.fleet.calibrateServos(source, { ids, targets: [], apply: false, clear: true });
    return this.usbCalibrate(ids, (io, id) => cal.clear(io, id), '영점 보정을 지웠어요');
  }

  /** @param {number[]} ids @param {(io: cal.ServoIo, id: number, k: number) => Promise<any>} fn @param {string} done */
  async usbCalibrate(ids, fn, done) {
    this.glide.forget(); // the same place has another number afterwards
    return this.withLink(async (link) => {
      const io = servoIo(link);
      /** @type {{ id: number, error: string }[]} */
      const results = [];
      for (const [k, id] of ids.entries()) {
        try {
          await fn(io, id | 0, k);
          results.push({ id, error: '' });
        } catch (/** @type {any} */ err) {
          results.push({ id, error: String(err.message || err) });
        }
      }
      const servos = await cal.readAll(io, ids.map((i) => i | 0));
      servos.forEach((x, k) => Object.assign(x, { done: !results[k].error, error: results[k].error }));
      const ok = results.filter((r) => !r.error).length;
      return { ok: ok === ids.length, message: `🎯 서보 ${ok}개의 ${done}.${ok < ids.length ? ` ${ids.length - ok}개는 못 했어요.` : ''}`, servos };
    });
  }

  /** Saves the map picture drawn in the page. @param {string} dataUrl PNG data URL @param {string} name */
  async saveMapImage(dataUrl, name) {
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl));
    if (!m) throw Object.assign(new Error('not a PNG'), { code: 'bad_image' });
    const file = await this.host.saveFile({
      title: '지도 그림 저장', defaultPath: `${String(name || 'map').replace(/[\\/:*?"<>|]+/g, '_')}.png`,
      filters: [{ name: 'PNG 그림', extensions: ['png'] }],
    });
    if (!file) return null;
    fs.writeFileSync(file, Buffer.from(m[1], 'base64'));
    return { file };
  }
}

/** DR-SIM where its installer puts it, or in HOVIS_DRSIM_DIR. */
function findDrsim() {
  const found = library.candidateFolders().filter(library.isDrsimFolder);
  if (process.env.HOVIS_DRSIM_DIR) found.push(...library.findDrsimFolders(process.env.HOVIS_DRSIM_DIR));
  return found;
}

/** @param {DrcLink | VirtualDrc} link @returns {cal.ServoIo} */
function servoIo(link) {
  return { request: (packet, id, cmd) => link.request(packet, id, cmd), write: (packet) => link.write(packet) };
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
