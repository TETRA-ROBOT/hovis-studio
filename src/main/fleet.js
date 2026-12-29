// @ts-check
'use strict';
/**
 * 관제 (fleet control): several HOVIS Lite / Fighter robots, each running herkulex_buddy's
 * hovis.launch.py with rosbridge. Status comes from every connected robot; the map and laser scan
 * only from the robot on screen, so a slow Wi-Fi link is not flooded.
 *
 * Without a robot, practice() switches on a virtual HOVIS inside the app. Everything else goes the
 * same way as with a real robot. Nothing connects by itself: only connect() and practice() do.
 *
 * Events to the page ('fleet'): { id, kind: 'robots' | 'conn' | 'status' | 'map' | 'scan' | 'reply', data }
 */
const { RosbridgeClient, normalizeUrl } = require('../core/rosbridge');
const { startVirtualHovis } = require('../sim/virtual-hovis');

const TYPES = Object.freeze({
  status: 'herkulex_buddy_interfaces/msg/HovisStatus',
  reply: 'std_msgs/msg/String',
  map: 'nav_msgs/msg/OccupancyGrid',
  scan: 'sensor_msgs/msg/LaserScan',
  twist: 'geometry_msgs/msg/Twist',
  motion: 'herkulex_buddy_interfaces/srv/HovisMotion',
  saveMap: 'herkulex_buddy_interfaces/srv/SaveMap',
  setBool: 'std_srvs/srv/SetBool',
  trigger: 'std_srvs/srv/Trigger',
  path: 'nav_msgs/msg/Path',
  mapPose: 'herkulex_buddy_interfaces/srv/MapPose',
  openMap: 'herkulex_buddy_interfaces/srv/OpenMap',
  walkSteps: 'herkulex_buddy_interfaces/srv/WalkSteps',
  setWalk: 'herkulex_buddy_interfaces/srv/SetWalk',
  calibrate: 'herkulex_buddy_interfaces/srv/CalibrateServos',
});
const WALKS = ['forward', 'backward', 'turn_left', 'turn_right', 'side_left', 'side_right'];
const MODELS = ['lite', 'fighter'];
const RETRY_MS = 3000;
const MAX_SPEED = { linear: 0.3, angular: 1.5 };

/**
 * @typedef {{ id: string, name: string, model: string, address: string, practice?: boolean }} FleetRobot
 *   practice: a virtual HOVIS in this process, listed like the others but never saved
 * @typedef {{ robot: FleetRobot, client: RosbridgeClient | null, state: 'off' | 'connecting' | 'on' | 'retry',
 *   want: boolean, retry: any, watchSubs: string[], error: string, opening: Promise<void> | null,
 *   hovis: ReturnType<typeof startVirtualHovis> | null }} Entry
 *   opening: the present try to connect; hovis: the virtual robot of a practice entry while it is switched on
 */

class Fleet {
  /**
   * @param {(event: string, payload: any) => void} send
   * @param {{ load: () => FleetRobot[], save: (robots: FleetRobot[]) => void }} store
   * @param {{ WebSocket?: any, startHovis?: typeof startVirtualHovis }} [opts] stand-ins for tests
   */
  constructor(send, store, opts = {}) {
    this.send = send;
    this.store = store;
    this.opts = opts;
    this.startHovis = opts.startHovis || startVirtualHovis;
    /** @type {Map<string, Entry>} */
    this.entries = new Map();
    /** @type {string | null} */
    this.watched = null;
    for (const r of store.load() || []) {
      if (r && r.id && r.address) this.entries.set(r.id, this.entry(r));
    }
  }

  /** @param {FleetRobot} robot @returns {Entry} */
  entry(robot) {
    return { robot, client: null, state: 'off', want: false, retry: null, watchSubs: [], error: '', opening: null, hovis: null };
  }

  /** @param {string} id @param {string} kind @param {any} [data] */
  emit(id, kind, data) {
    this.send('fleet', { id, kind, data });
  }

  /** The robots the user added; practice robots come and go with the app. */
  realRobots() {
    return [...this.entries.values()].map((e) => e.robot).filter((r) => !r.practice);
  }

  persist() {
    this.store.save(this.realRobots());
  }

  list() {
    return [...this.entries.values()].map((e) => ({ ...e.robot, state: e.state, error: e.error }));
  }

  /** @param {string} id @returns {Entry} */
  get(id) {
    const e = this.entries.get(id);
    if (!e) throw Object.assign(new Error(`unknown robot ${id}`), { code: 'unknown_robot' });
    return e;
  }

  /** @param {{ name?: string, model?: string, address: string }} input */
  add(input) {
    const address = normalizeUrl(input.address);
    const model = MODELS.includes(String(input.model)) ? String(input.model) : 'lite';
    const name = String(input.name || '').trim().slice(0, 40)
      || `${model === 'fighter' ? 'Fighter' : 'Lite'} ${this.realRobots().length + 1}호`;
    const id = `r${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
    const robot = { id, name, model, address };
    this.entries.set(id, this.entry(robot));
    this.persist();
    this.emit(id, 'robots', this.list());
    return robot;
  }

  /**
   * 관제 without a robot and without ROS: a virtual HOVIS that walks around a virtual room. Asking
   * again gives the one that is already there.
   * @param {string} [model] 'lite' or 'fighter' @returns {Promise<FleetRobot>}
   */
  async practice(model = 'lite') {
    const kind = model === 'fighter' ? 'fighter' : 'lite';
    const id = `practice-${kind}`;
    let e = this.entries.get(id);
    if (!e) {
      const name = `연습용 HOVIS ${kind === 'fighter' ? 'Fighter' : 'Lite'}`;
      e = this.entry({ id, name, model: kind, address: '', practice: true });
      this.entries.set(id, e);
      this.emit(id, 'robots', this.list());
    }
    await this.connect(id);
    return e.robot;
  }

  /** @param {string} id @returns {Promise<void>} a practice robot has been switched off when it resolves */
  remove(id) {
    const e = this.entries.get(id);
    this.disconnect(id);
    this.entries.delete(id);
    if (this.watched === id) this.watched = null;
    if (!e?.robot.practice) this.persist();
    this.emit(id, 'robots', this.list());
    return e ? this.switchOff(e) : Promise.resolve();
  }

  /** Switches the virtual HOVIS of a practice robot on, if it is not yet. @param {Entry} e @returns {Promise<string>} its address */
  async switchOn(e) {
    const hovis = e.hovis || this.startHovis({ model: e.robot.model });
    e.hovis = hovis;
    try {
      const { url } = await hovis;
      if (e.hovis === hovis) e.robot.address = url;
      return url;
    } catch (err) {
      if (e.hovis === hovis) e.hovis = null; // the next try starts another one
      throw err;
    }
  }

  /** Works for one that is still starting, too. @param {Entry} e */
  async switchOff(e) {
    const starting = e.hovis;
    e.hovis = null; // connecting again from here on starts another one
    const hovis = await starting?.catch(() => null);
    await hovis?.close();
  }

  /** @param {Entry} e @param {Entry['state']} state @param {string} [error] */
  setState(e, state, error = '') {
    e.state = state;
    e.error = error;
    this.emit(e.robot.id, 'conn', { state, error });
  }

  /** @param {string} id */
  async connect(id) {
    const e = this.get(id);
    e.want = true;
    clearTimeout(e.retry);
    if (e.client?.open) return { state: 'on' };
    if (e.state !== 'connecting') this.open(e);
    await e.opening; // asked twice: both wait for the same try
    return { state: e.state, error: e.error };
  }

  /** @param {Entry} e */
  open(e) {
    e.opening = this.tryOpen(e);
  }

  /** One try to connect; it counts only while e.client is the client made here. @param {Entry} e */
  async tryOpen(e) {
    if (e.client) e.client.close();
    const client = new RosbridgeClient(e.robot.address, { WebSocket: this.opts.WebSocket });
    e.client = client;
    this.setState(e, 'connecting');
    try {
      if (e.robot.practice) client.url = await this.switchOn(e);
      if (e.client !== client) return;
      await client.connect();
    } catch (/** @type {any} */ err) {
      if (e.client !== client) return;
      e.client = null;
      if (e.want) this.scheduleRetry(e, err.message);
      else this.setState(e, 'off', err.message);
      return;
    }
    if (e.client !== client) {
      client.close();
      return;
    }
    client.onclose = () => {
      if (e.client !== client) return;
      e.client = null;
      e.watchSubs = [];
      if (e.want) this.scheduleRetry(e, 'closed');
      else this.setState(e, 'off');
    };
    const id = e.robot.id;
    client.subscribe('/hovis/status', TYPES.status, (msg) => this.emit(id, 'status', msg), { throttleMs: 200 });
    client.subscribe('/hovis/reply', TYPES.reply, (msg) => this.emit(id, 'reply', msg.data), { queueLength: 10 });
    this.setState(e, 'on');
    if (this.watched === id) this.watchOn(e);
  }

  /** @param {Entry} e @param {string} why */
  scheduleRetry(e, why) {
    this.setState(e, 'retry', why);
    clearTimeout(e.retry);
    e.retry = setTimeout(() => {
      if (e.want && this.entries.get(e.robot.id) === e) this.open(e);
    }, RETRY_MS);
  }

  /** @param {string} id */
  disconnect(id) {
    const e = this.entries.get(id);
    if (!e) return;
    e.want = false;
    clearTimeout(e.retry);
    const client = e.client;
    e.client = null;
    e.watchSubs = [];
    if (client) client.close();
    this.setState(e, 'off');
  }

  /** For closing the app. Practice robots are switched off when it resolves; connecting to one switches it on again. */
  async disconnectAll() {
    for (const id of this.entries.keys()) this.disconnect(id);
    await Promise.all([...this.entries.values()].map((e) => this.switchOff(e)));
  }

  /** The robot on screen: its map and laser scan start streaming. @param {string | null} id */
  watch(id) {
    if (this.watched === id) return;
    const old = this.watched ? this.entries.get(this.watched) : null;
    if (old?.client) for (const s of old.watchSubs) old.client.unsubscribe(s);
    if (old) old.watchSubs = [];
    this.watched = id && this.entries.has(id) ? id : null;
    const e = this.watched ? this.entries.get(this.watched) : null;
    if (e?.client?.open) this.watchOn(e);
  }

  /** @param {Entry} e */
  watchOn(e) {
    const id = e.robot.id;
    const c = /** @type {RosbridgeClient} */ (e.client);
    e.watchSubs = [
      c.subscribe('/map', TYPES.map, (msg) => this.emit(id, 'map', plainMap(msg)), { throttleMs: 1000 }),
      c.subscribe('/scan', TYPES.scan, (msg) => this.emit(id, 'scan', plainScan(msg)), { throttleMs: 250 }),
      c.subscribe('/plan', TYPES.path, (msg) => this.emit(id, 'plan', plainPath(msg)), { throttleMs: 1000 }),
    ];
  }

  /** @param {string} id @returns {RosbridgeClient} */
  client(id) {
    const c = this.get(id).client;
    if (!c?.open) throw Object.assign(new Error('not connected'), { code: 'ros_not_connected' });
    return c;
  }

  /**
   * Walking command; hovis_node turns it into walking motions. Speeds are clamped.
   * @param {string} id @param {number} vx m/s forward @param {number} vy m/s left @param {number} wz rad/s left
   */
  drive(id, vx, vy, wz) {
    const clamp = (/** @type {number} */ v, /** @type {number} */ m) => Math.max(-m, Math.min(m, Number(v) || 0));
    this.client(id).publish('/cmd_vel', TYPES.twist, {
      linear: { x: clamp(vx, MAX_SPEED.linear), y: clamp(vy, MAX_SPEED.linear), z: 0 },
      angular: { x: 0, y: 0, z: clamp(wz, MAX_SPEED.angular) },
    });
  }

  /** @param {string} id */
  async stop(id) {
    const c = this.client(id);
    c.publish('/cmd_vel', TYPES.twist, { linear: { x: 0, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0 } });
    return answer(await c.callService('/hovis/stop', TYPES.trigger));
  }

  /** @param {string} id @param {number} number -1 stops @param {boolean} [ready] */
  async motion(id, number, ready = false) {
    const n = Math.trunc(Number(number));
    if (!(n === -1 || (n >= 0 && n <= 127))) throw Object.assign(new Error('bad motion number'), { code: 'bad_motion' });
    return answer(await this.client(id).callService('/hovis/motion', TYPES.motion, { number: n, ready_only: !!ready }));
  }

  /** @param {string} id @param {boolean} on */
  async torque(id, on) {
    return answer(await this.client(id).callService('/hovis/torque', TYPES.setBool, { data: !!on }));
  }

  /** @param {string} id @param {boolean} on */
  async mapping(id, on) {
    return answer(await this.client(id).callService('/hovis/mapping', TYPES.setBool, { data: !!on }, 20000));
  }

  /** @param {string} id @param {string} name */
  async saveMap(id, name) {
    const v = await this.client(id).callService('/hovis/save_map', TYPES.saveMap, { name: String(name || '') }, 20000);
    return { ...answer(v), path: v.path || '', maps: v.maps || [] };
  }

  /** Navigation (nav2 + AMCL) on a saved map; '' turns it off. @param {string} id @param {string} mapName */
  async navigation(id, mapName) {
    return answer(await this.client(id).callService('/hovis/navigation', TYPES.openMap, { name: String(mapName || '') }, 20000));
  }

  /** @param {string} id @param {number} x @param {number} y @param {number} yaw map frame */
  async goto(id, x, y, yaw) {
    return answer(await this.client(id).callService('/hovis/goto', TYPES.mapPose, finitePose(x, y, yaw)));
  }

  /** @param {string} id */
  async cancelGoal(id) {
    return answer(await this.client(id).callService('/hovis/cancel_goal', TYPES.trigger));
  }

  /** Tells AMCL where the robot stands. @param {string} id @param {number} x @param {number} y @param {number} yaw */
  async setPose(id, x, y, yaw) {
    return answer(await this.client(id).callService('/hovis/set_pose', TYPES.mapPose, finitePose(x, y, yaw)));
  }

  /** Walk calibration: play one walking motion `count` times. @param {string} id @param {string} walk @param {number} count */
  async walkSteps(id, walk, count) {
    if (!WALKS.includes(walk)) throw Object.assign(new Error(`bad walk ${walk}`), { code: 'bad_walk' });
    const n = Math.trunc(Number(count));
    if (!(n >= 1 && n <= 50)) throw Object.assign(new Error('bad count'), { code: 'bad_count' });
    return answer(await this.client(id).callService('/hovis/walk_steps', TYPES.walkSteps, { walk, count: n }));
  }

  /**
   * @param {string} id
   * @param {{ walk: string, motion: number, dx: number, dy: number, turn: number, seconds: number }} s per motion: m, m, degrees, s
   */
  async setWalk(id, s) {
    if (!WALKS.includes(s?.walk)) throw Object.assign(new Error(`bad walk ${s?.walk}`), { code: 'bad_walk' });
    const num = (/** @type {any} */ v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    const setting = { walk: s.walk, motion: Math.trunc(num(s.motion)), dx: num(s.dx), dy: num(s.dy), turn: num(s.turn), seconds: num(s.seconds) };
    if (setting.motion < -1 || setting.motion > 127 || setting.seconds <= 0) throw Object.assign(new Error('bad setting'), { code: 'bad_walk' });
    return answer(await this.client(id).callService('/hovis/set_walk', TYPES.setWalk, { setting }));
  }

  /**
   * Servo zero calibration on the robot's own computer.
   * @param {string} id @param {{ ids: number[], targets: number[], apply: boolean, clear: boolean }} req
   */
  async calibrateServos(id, req) {
    const v = await this.client(id).callService('/hovis/calibrate_servos', TYPES.calibrate, {
      ids: req.ids.map((i) => i | 0), targets: req.targets.map((t) => Math.round(t)), apply: !!req.apply, clear: !!req.clear,
    }, 30000);
    const ids = v.ids || [];
    return {
      ...answer(v),
      servos: ids.map((sid, k) => ({
        id: sid, model: v.models?.[k] || '', position: v.positions?.[k] ?? -1, diff: v.differences?.[k] ?? 0,
        done: !!v.done?.[k], error: v.errors?.[k] || '',
      })),
    };
  }

  /** @param {string} id */
  async resetPose(id) {
    return answer(await this.client(id).callService('/hovis/reset_pose', TYPES.trigger));
  }
}

/** Trigger/SetBool answer `success`, ours answer `ok`. @param {any} v */
function answer(v) {
  const ok = v?.ok ?? v?.success ?? true;
  return { ok: !!ok, message: String(v?.message || '') };
}

/** @param {any} msg */
function plainMap(msg) {
  const info = msg.info || {};
  const o = info.origin || {};
  return {
    width: info.width | 0,
    height: info.height | 0,
    resolution: Number(info.resolution) || 0.05,
    origin: { x: o.position?.x || 0, y: o.position?.y || 0 },
    data: Array.isArray(msg.data) ? msg.data : Array.from(msg.data || []),
  };
}

/** @param {number} x @param {number} y @param {number} yaw */
function finitePose(x, y, yaw) {
  const v = [x, y, yaw].map(Number);
  if (!v.every(Number.isFinite)) throw Object.assign(new Error('bad pose'), { code: 'bad_pose' });
  return { x: v[0], y: v[1], yaw: v[2] };
}

/** nav2's planned path, thinned to at most ~300 points. @param {any} msg @returns {[number, number][]} */
function plainPath(msg) {
  const poses = msg.poses || [];
  const every = Math.max(1, Math.ceil(poses.length / 300));
  const out = [];
  for (let i = 0; i < poses.length; i += every) out.push([poses[i].pose.position.x, poses[i].pose.position.y]);
  if (poses.length && (poses.length - 1) % every) {
    const last = poses[poses.length - 1].pose.position;
    out.push([last.x, last.y]);
  }
  return out;
}

/** @param {any} msg */
function plainScan(msg) {
  return {
    frame: msg.header?.frame_id || '',
    angle_min: msg.angle_min, angle_increment: msg.angle_increment,
    range_min: msg.range_min, range_max: msg.range_max, ranges: msg.ranges || [],
  };
}

module.exports = { Fleet, TYPES, MAX_SPEED, WALKS, plainMap, plainScan, plainPath, answer };
