// @ts-check
'use strict';
/**
 * The robot area's service (로봇 → 관절 조절): which robots there are, what they look like, and moving their
 * joints. Everything about a robot comes from its folder (robot.yaml, shape.json, meshes/*.stl); no
 * robot is known by name here.
 *
 * Virtual or real, a robot is always reached the same way: over rosbridge, with the names of
 * core/robot-ros.js. For a virtual one the service starts sim/virtual-robot.js in this process.
 *
 * Event `robot`: { type: 'connection', connection | null, reason? }, { type: 'joints', deg },
 * { type: 'status', status }. After a connection the first joints come before the first status, so the
 * page knows where the robot is before it says what it is.
 */
const fs = require('node:fs');
const path = require('node:path');
const {
  RobotDefError, parseRobot, checkShape, stickShape, unverified, checkTargets, jointByName, summary,
} = require('../core/robot-def');
const ros = require('../core/robot-ros');
const { RosbridgeClient, normalizeUrl } = require('../core/rosbridge');
const { startVirtualRobot } = require('../sim/virtual-robot');

const METHODS = [
  'list', 'folders', 'addFolder', 'removeFolder', 'load',
  'connect', 'disconnect', 'connection', 'move', 'torque', 'stop',
];

const DEF_FILE = 'robot.yaml';
const SHAPE_FILE = 'shape.json';
const BUNDLED = path.join(__dirname, '..', 'robots');
const JOINTS_EVERY_MS = 50; // 20 a second is all the page needs
const STATUS_WAIT_MS = 4000; // a robot says who it is 5 times a second
const QUIET_MS = 5000; // nothing for this long: the robot is gone, even if its computer still holds the line
const MAX_SECONDS = 60;

/**
 * @typedef {import('../core/robot-def').RobotDef} RobotDef
 * @typedef {{ id: string, dir: string, source: 'app' | 'folder', def: RobotDef | null, error: any }} Robot
 * @typedef {Robot & { folder: string }} Found folder: the one it was found in, as the user added it
 * @typedef {{ id: string, kind: 'virtual' | 'ros', address: string }} Connection
 * @typedef {{ public: Connection, def: RobotDef, client: RosbridgeClient | null, virtual: ReturnType<typeof startVirtualRobot> | null,
 *   live: boolean, other: string | null, deg: Record<string, number>, timer: any, quiet: any, waiting: { status: any, hello: () => void, giveUp: (err: Error) => void } | null }} Link
 *   live: the page was told; other: the name of the robot that answered although another one was chosen;
 *   deg: joint angles the page has not heard yet; quiet: runs out when a real robot says nothing any more
 */

/** @param {string} code @param {string} message @param {any} [info] */
const problem = (code, message, info) => Object.assign(new Error(message), { code, info });

class RobotService {
  /**
   * @param {{ send: (event: string, payload: any) => void, host: import('./host').Host,
   *   settings: import('./settings').SettingsStore, bundledDir?: string, WebSocket?: any, statusWaitMs?: number, quietMs?: number }} parts
   */
  constructor({ send, host, settings, bundledDir = BUNDLED, WebSocket, statusWaitMs = STATUS_WAIT_MS, quietMs = QUIET_MS }) {
    this.send = send;
    this.host = host;
    this.settings = settings;
    this.bundledDir = bundledDir;
    this.WebSocket = WebSocket;
    this.statusWaitMs = statusWaitMs;
    this.quietMs = quietMs;
    /** @type {Link | null} the robot in use, also while it is still connecting */
    this.link = null;
    /** @type {Promise<any>} everything that is still being closed */
    this.closing = Promise.resolve();
  }

  // ─── robots and their files ──────────────────────────────────────

  /** Broken files are in the list too, by the name of their folder and with an `error` that says what to fix. A robot of the user says which folder to remove to be rid of it. */
  list() {
    return this.scan().map(({ id, source, folder, def, error }) => ({
      ...(def ? summary(def) : { id, name: { ko: path.basename(id), en: path.basename(id) }, summary: { ko: '', en: '' }, icon: '🤖', error: error.message }),
      source, ...(source === 'folder' && { folder }),
    }));
  }

  /** @returns {{ path: string, robots: string[] }[]} */
  folders() {
    return this.folderPaths().map((dir) => ({ path: dir, robots: robotsIn(dir, 'folder').map((r) => r.id) }));
  }

  /** The user picks one robot's folder or a folder full of them. null = cancelled; a folder without any robot is not kept. */
  async addFolder() {
    const dir = await this.host.pickFolder({ title: '로봇 정의 파일(robot.yaml)이 든 폴더를 골라 주세요' });
    if (!dir) return null;
    const robots = robotsIn(dir, 'folder').map((r) => r.id);
    const known = this.folderPaths();
    if (robots.length && !known.includes(dir)) this.settings.set('robotFolders', [...known, dir]);
    return { path: dir, robots };
  }

  /** Forgets a folder; its files stay. @param {string} dir */
  removeFolder(dir) {
    this.settings.set('robotFolders', this.folderPaths().filter((d) => d !== dir));
    return this.folders();
  }

  /** @returns {string[]} */
  folderPaths() {
    const saved = this.settings.get('robotFolders', []);
    return Array.isArray(saved) ? saved.filter((d) => typeof d === 'string' && d) : [];
  }

  /**
   * Robots of the app, then the user's. A user's robot takes the place of an earlier one with the same id;
   * a broken one takes nobody's place, it is only reported.
   * @returns {Found[]}
   */
  scan() {
    /** @type {Map<string, Found>} */
    const good = new Map();
    /** @type {Found[]} */
    const broken = [];
    const all = [...robotsIn(this.bundledDir, 'app'), ...this.folderPaths().flatMap((dir) => robotsIn(dir, 'folder'))];
    for (const robot of all) {
      if (robot.def) good.set(robot.id, robot);
      else broken.push(robot);
    }
    const taken = new Set(good.keys());
    for (const robot of broken) {
      if (taken.has(robot.id)) robot.id = robot.dir; // one id, one card
      taken.add(robot.id);
    }
    return [...good.values(), ...broken];
  }

  /** @param {any} id @returns {Found & { def: RobotDef }} */
  find(id) {
    const robot = this.scan().find((r) => r.id === id);
    if (!robot) throw problem('unknown_robot', `로봇 "${id}"을(를) 찾을 수 없어요.`);
    if (!robot.def) throw robot.error;
    return { ...robot, def: robot.def };
  }

  /** Everything the page needs to draw a robot. @param {string} id */
  load(id) {
    const { def, dir, source } = this.find(id);
    const shape = readShape(dir, def);
    /** @type {Record<string, { positions: Float32Array, normals: Float32Array }>} */
    const meshes = {};
    for (const file of meshFiles(shape)) {
      try {
        meshes[file] = parseStl(fs.readFileSync(insideFile(dir, file)));
      } catch (/** @type {any} */ err) {
        throw problem('bad_robot', `${file}: STL 파일을 읽을 수 없어요. (${err.message})`, [{ where: file, message: err.message }]);
      }
    }
    return { def, shape, meshes, unverified: unverified(def), source };
  }

  // ─── connection ──────────────────────────────────────────────────

  /**
   * The page is told by the events; the answer is null when the user called it off (disconnect, or
   * another connect) before the robot answered.
   * @param {{ id: string, kind: 'virtual' | 'ros', address?: string }} wanted address: only what the user typed, there is no default
   * @returns {Promise<Connection | null>}
   */
  async connect({ id, kind, address = '' } = /** @type {any} */ ({})) {
    if (kind !== 'virtual' && kind !== 'ros') throw problem('bad_connection', '가상 로봇인지 진짜 로봇인지 알 수 없어요.');
    const url = kind === 'ros' ? normalizeUrl(address) : '';
    const { def } = this.find(id);
    const old = this.link;
    /** @type {Link} */
    const link = {
      public: { id: def.id, kind, address: url.replace(/^ws:\/\//, '') }, def,
      client: null, virtual: null, live: false, other: null, deg: {}, timer: null, quiet: null, waiting: null,
    };
    this.link = link; // at once: whoever connects later wins
    const current = () => this.link === link;
    try {
      await this.drop(old, 'disconnected');
      if (!current()) return null;
      if (kind === 'virtual') link.virtual = startVirtualRobot(def);
      const virtual = await link.virtual;
      if (!current()) return null;
      const client = new RosbridgeClient(virtual?.url ?? url, { WebSocket: this.WebSocket });
      link.client = client;
      await client.connect();
      if (!current()) return null;
      client.onclose = () => this.lost(link);
      await this.meet(link, client);
      return current() ? { ...link.public } : null;
    } catch (err) {
      if (!current()) return null;
      this.link = null;
      await this.drop(link);
      throw err;
    }
  }

  /** Listens to the robot; resolves when it has said who it is and the page knows it. @param {Link} link @param {RosbridgeClient} client */
  async meet(link, client) {
    const status = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(problem('ros_timeout', '로봇이 상태를 알려 주지 않아요.')), this.statusWaitMs);
      link.waiting = {
        status: null,
        hello: () => { clearTimeout(timer); resolve(link.waiting?.status); },
        giveUp: (err) => { clearTimeout(timer); reject(err); },
      };
      client.subscribe(ros.TOPICS.jointStates.name, ros.TOPICS.jointStates.type, (msg) => this.onJoints(link, msg), { throttleMs: JOINTS_EVERY_MS });
      client.subscribe(ros.TOPICS.status.name, ros.TOPICS.status.type, (msg) => this.onStatus(link, msg), { throttleMs: 100 });
    });
    link.waiting = null;
    link.live = true;
    this.emit({ type: 'connection', connection: { ...link.public } });
    // Nothing on /joint_states yet: the servos tell the angles as well.
    if (!Object.keys(link.deg).length) {
      for (const s of status.servos) if (jointByName(link.def, s?.joint) && Number.isFinite(s.angle)) link.deg[s.joint] ??= s.angle;
    }
    this.sendJoints(link);
    this.onStatus(link, status);
  }

  /** Several nodes may each tell some of the joints. @param {Link} link @param {any} msg */
  onJoints(link, msg) {
    if (this.link !== link || link.other) return;
    Object.assign(link.deg, ros.jointDegrees(msg, link.def.joints.map((j) => j.name)));
    if (link.live && !link.timer) this.sendJoints(link);
  }

  /** What came in since the last time; then the next one has to wait a little. @param {Link} link */
  sendJoints(link) {
    link.timer = null;
    if (link.other || !Object.keys(link.deg).length) return;
    this.emit({ type: 'joints', deg: link.deg });
    link.deg = {};
    link.timer = setTimeout(() => this.sendJoints(link), JOINTS_EVERY_MS);
  }

  /** @param {Link} link @param {any} msg */
  onStatus(link, msg) {
    if (this.link !== link || !msg || typeof msg !== 'object') return;
    const status = { ...msg, robot: String(msg.robot ?? ''), name: String(msg.name ?? ''), servos: Array.isArray(msg.servos) ? msg.servos : [] };
    // The page compares the ids too and says it to the user; until it has hung up nothing may move.
    link.other = status.robot === link.def.id ? null : status.name || status.robot || '?';
    if (link.waiting) {
      link.waiting.status = status;
      link.waiting.hello();
    } else if (link.live) {
      this.heard(link);
      this.emit({ type: 'status', status });
    }
  }

  /** A real robot gave a sign; the wait for its next one starts anew. @param {Link} link */
  heard(link) {
    if (link.public.kind !== 'ros') return;
    clearTimeout(link.quiet);
    link.quiet = setTimeout(() => this.lost(link), this.quietMs);
  }

  /** The robot or its computer went away. @param {Link} link */
  lost(link) {
    if (this.link !== link) return;
    if (!link.live) { // still in connect(), which tells the user
      link.waiting?.giveUp(problem('ros_unreachable', '연결하는 중에 끊어졌어요.'));
      return;
    }
    this.link = null;
    this.drop(link, 'lost');
  }

  async disconnect() {
    const link = this.link;
    this.link = null;
    this.drop(link, 'disconnected');
    await this.closing;
  }

  /** @returns {Connection | null} */
  connection() {
    return this.link?.live ? { ...this.link.public } : null;
  }

  /** Closes everything that belongs to a connection; this.link must not be it any more. @param {Link | null} link @param {string} [reason] */
  drop(link, reason) {
    if (!link) return Promise.resolve();
    clearTimeout(link.timer);
    clearTimeout(link.quiet);
    link.client?.close();
    link.waiting?.giveUp(problem('ros_not_connected', '연결을 그만뒀어요.'));
    if (link.live) this.emit({ type: 'connection', connection: null, reason });
    link.live = false;
    const off = (async () => {
      const virtual = await link.virtual?.catch(() => null); // may still be starting
      await virtual?.close();
    })();
    this.closing = Promise.all([this.closing, off]);
    return off;
  }

  /** @param {any} payload */
  emit(payload) {
    this.send('robot', payload);
  }

  // ─── moving ──────────────────────────────────────────────────────

  /**
   * Limits are checked before anything is sent; the robot checks again.
   * @param {Record<string, number>} targets degrees by joint name @param {number} [seconds]
   * @returns {Promise<{ ok: boolean, message: string }>}
   */
  async move(targets, seconds = 1) {
    const link = this.ready();
    if (!targets || typeof targets !== 'object' || !Object.keys(targets).length) throw problem('no_joints', '움직일 관절을 골라 주세요.');
    const wrong = checkTargets(link.def, targets);
    if (wrong.length) throw problem(wrong[0].code, `${wrong[0].joint}: ${wrong[0].value} (${wrong[0].code})`, wrong);
    if (typeof seconds !== 'number' || !(seconds > 0 && seconds <= MAX_SECONDS)) {
      throw problem('bad_seconds', `움직이는 시간은 0초보다 길고 ${MAX_SECONDS}초를 넘지 않아야 해요.`);
    }
    return this.ask(link, ros.SERVICES.moveJoints, ros.moveRequest(targets, seconds));
  }

  /** @param {boolean} on @param {string[]} [names] none = every joint */
  async torque(on, names = []) {
    const link = this.ready();
    if (typeof on !== 'boolean') throw problem('bad_torque', '힘을 줄지 뺄지 알 수 없어요.');
    if (!Array.isArray(names)) throw problem('unknown_joint', '관절 이름을 목록으로 알려 주세요.');
    const unknown = names.filter((n) => !jointByName(link.def, n));
    if (unknown.length) throw problem('unknown_joint', `이 로봇에 없는 관절이에요: ${unknown.join(', ')}`);
    return this.ask(link, ros.SERVICES.torque, ros.torqueRequest(on, names));
  }

  /** Always goes out, also to a robot that is not the chosen one. */
  async stop() {
    return this.ask(this.connected(), ros.SERVICES.stop, {});
  }

  /** @returns {Link} */
  connected() {
    if (!this.link?.live) throw problem('ros_not_connected', '먼저 로봇을 연결해 주세요.');
    return this.link;
  }

  /** @returns {Link} the connection, when its robot is the one that was chosen */
  ready() {
    const link = this.connected();
    if (link.other) throw problem('wrong_robot', `연결된 로봇은 “${link.other}”이에요. 고른 로봇이 아니라서 명령을 보내지 않았어요.`, { name: link.other });
    return link;
  }

  /** @param {Link} link @param {{ name: string, type: string }} service @param {any} args */
  async ask(link, service, args) {
    return ros.answer(await /** @type {RosbridgeClient} */ (link.client).callService(service.name, service.type, args));
  }
}

// ─── robot folders ───────────────────────────────────────────────

/** The robots of a folder: itself, or the folders in it. A folder that is gone (an unplugged USB stick) has none. @param {string} folder @param {'app' | 'folder'} source @returns {Found[]} */
function robotsIn(folder, source) {
  const isRobot = (/** @type {string} */ dir) => fs.existsSync(path.join(dir, DEF_FILE));
  let dirs = [folder];
  if (!isRobot(folder)) {
    try {
      dirs = fs.readdirSync(folder).sort().map((n) => path.join(folder, n)).filter(isRobot);
    } catch {
      return [];
    }
  }
  return dirs.map((dir) => ({ ...readRobot(dir, source), folder }));
}

/** Never throws: a broken file must not hide the other robots. @param {string} dir @param {'app' | 'folder'} source @returns {Robot} */
function readRobot(dir, source) {
  try {
    const def = parseRobot(fs.readFileSync(path.join(dir, DEF_FILE), 'utf8'));
    readShape(dir, def);
    return { id: def.id, dir, source, def, error: null };
  } catch (/** @type {any} */ err) {
    const error = err.code === 'bad_robot' ? err : problem('bad_robot', `파일을 읽을 수 없어요. (${err.message})`, [{ where: DEF_FILE, message: err.message }]);
    return { id: path.basename(dir), dir, source, def: null, error };
  }
}

/** What the robot looks like; without a shape.json a stick figure. @param {string} dir @param {RobotDef} def */
function readShape(dir, def) {
  const file = path.join(dir, SHAPE_FILE);
  if (!fs.existsSync(file)) return stickShape(def);
  let shape;
  try {
    shape = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (/** @type {any} */ err) {
    throw problem('bad_robot', `${SHAPE_FILE}을 읽을 수 없어요. (${err.message})`, [{ where: SHAPE_FILE, message: err.message }]);
  }
  const problems = checkShape(def, shape, meshFiles(shape).filter((f) => insideFile(dir, f)));
  if (problems.length) throw new RobotDefError(problems, SHAPE_FILE);
  return shape;
}

/** Mesh files a shape.json names, checked or not. @param {any} shape @returns {string[]} */
function meshFiles(shape) {
  const shapes = Object.values(shape?.links ?? {}).flat();
  return [...new Set(shapes.filter((/** @type {any} */ s) => s?.type === 'mesh' && typeof s.file === 'string').map((/** @type {any} */ s) => s.file))];
}

/** Full path of a file of the robot, or '' when it does not exist or is really somewhere else (../, links). @param {string} dir @param {string} file */
function insideFile(dir, file) {
  try {
    const real = fs.realpathSync(path.join(dir, file));
    return real.startsWith(fs.realpathSync(dir) + path.sep) && fs.statSync(real).isFile() ? real : '';
  } catch {
    return '';
  }
}

// ─── STL ─────────────────────────────────────────────────────────

/**
 * Triangles of a binary or ASCII STL, three corners each, with a normal for every corner.
 * @param {Buffer} buf @returns {{ positions: Float32Array, normals: Float32Array }}
 */
function parseStl(buf) {
  // Some programs start a binary file with "solid" as well, so the size decides.
  const count = buf.length >= 84 ? buf.readUInt32LE(80) : -1;
  if (count >= 0 && buf.length === 84 + 50 * count) return binaryStl(buf, count);
  if (/^\s*solid\b[^]*\bfacet\b/i.test(buf.toString('latin1', 0, 1000))) return asciiStl(buf.toString('latin1'));
  if (count >= 0 && buf.length > 84 + 50 * count) return binaryStl(buf, count); // something after the triangles
  throw new Error('파일이 중간에 끊겼거나 STL이 아니에요');
}

/** @param {Buffer} buf @param {number} count */
function binaryStl(buf, count) {
  const positions = new Float32Array(count * 9);
  for (let t = 0; t < count; t += 1) {
    for (let k = 0; k < 9; k += 1) positions[t * 9 + k] = buf.readFloatLE(84 + t * 50 + 12 + k * 4);
  }
  return withNormals(positions);
}

/** @param {string} text */
function asciiStl(text) {
  const numbers = [...text.matchAll(/^\s*vertex\s+(\S+)\s+(\S+)\s+(\S+)/gim)].flatMap((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
  if (numbers.length % 9) throw new Error('삼각형이 온전하지 않아요');
  return withNormals(Float32Array.from(numbers));
}

/** Normals worked out from the corners: many programs leave the ones in the file at zero. @param {Float32Array} positions */
function withNormals(positions) {
  if (!positions.length) throw new Error('삼각형이 하나도 없어요');
  if (!positions.every(Number.isFinite)) throw new Error('숫자가 아닌 값이 있어요');
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = positions.subarray(i, i + 9);
    const [ux, uy, uz, vx, vy, vz] = [bx - ax, by - ay, bz - az, cx - ax, cy - ay, cz - az];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const length = Math.hypot(n[0], n[1], n[2]) || 1;
    for (let k = 0; k < 9; k += 1) normals[i + k] = n[k % 3] / length;
  }
  return { positions, normals };
}

module.exports = { RobotService, METHODS, parseStl };
