// @ts-check
'use strict';
/**
 * A virtual HOVIS Lite / Fighter. From the outside it looks like a robot computer running
 * `ros2 launch herkulex_buddy hovis.launch.py` (the same topics, services and answers over
 * rosbridge), but there is no ROS and no robot. Used by "🧪 가상 HOVIS 로 연습하기" in the 관제 tab,
 * by scripts/fake-hovis.js and by the tests.
 *
 *   const hovis = await startVirtualHovis({ model: 'lite' }); // any free port, only for this computer
 *   ... a RosbridgeClient talks to hovis.url ...
 *   await hovis.close();
 *
 * It walks around the same virtual room as herkulex_buddy's sim_world.py and sees it with a virtual
 * lidar. Two things are simpler than the real robot: there is no SLAM (the map is drawn from the
 * true pose), and "nav2" knows the whole room from the start, so it never has to change its mind on
 * the way. The real steps are a bit shorter than the robot thinks (TRUE_STEP), so 걸음 보정 has
 * something to fix.
 */
const { startFakeRosbridge } = require('./rosbridge-server');
const { getSpec, positionToAngle } = require('../core/servo/models');

/**
 * @typedef {{ x: number, y: number, yaw: number }} Pose m, m, radians
 * @typedef {{ motion: number, dx: number, dy: number, turn: number, seconds: number }} Walk
 *   one walking motion as in WalkSetting.msg: motion number, m, m, degrees, s
 * @typedef {{ ok: boolean, message: string }} Answer
 */

/**
 * The walking motions of a model, with the numbers of herkulex_buddy's hovis.py.
 * @param {number} step m @param {number} turn degrees @param {number} seconds @returns {Record<string, Walk>}
 */
const walksOf = (step, turn, seconds) => ({
  forward: { motion: 1, dx: step, dy: 0, turn: 0, seconds },
  backward: { motion: 2, dx: -step * 0.8, dy: 0, turn: 0, seconds },
  turn_left: { motion: 3, dx: 0, dy: 0, turn, seconds },
  turn_right: { motion: 4, dx: 0, dy: 0, turn: -turn, seconds },
  side_left: { motion: 5, dx: 0, dy: step * 0.6, turn: 0, seconds },
  side_right: { motion: 6, dx: 0, dy: -step * 0.6, turn: 0, seconds },
});
const MODELS = {
  lite: { name: 'HOVIS Lite', servos: 20, walks: walksOf(0.06, 15, 1.2) },
  fighter: { name: 'HOVIS Fighter', servos: 17, walks: walksOf(0.07, 20, 1.0) },
};
const WALK_NAMES = { forward: '앞으로', backward: '뒤로', turn_left: '왼쪽 돌기', turn_right: '오른쪽 돌기', side_left: '왼쪽 옆걸음', side_right: '오른쪽 옆걸음' };
const TRUE_STEP = 0.85; // a real step is 85% of what the robot thinks, until 걸음 보정 fixes the settings
const SERVO = getSpec('DRS-0101');

/* ---------- the room (m) ---------- */

const ROOM = { w: 6, h: 4.5 };
/** x, y, width, height: a desk, a box, the end of a sofa. */
const FURNITURE = [[1.2, 3.0, 1.0, 0.8], [4.2, 1.0, 0.5, 0.5], [4.8, 3.3, 0.7, 0.7]];
const box = (/** @type {number[]} */ [x, y, w, h]) => [[x, y, x + w, y], [x + w, y, x + w, y + h], [x + w, y + h, x, y + h], [x, y + h, x, y]];
/** Every wall as x1, y1, x2, y2: the outline, a partition with a doorway, the furniture, a low shelf. */
const WALLS = [
  ...box([0, 0, ROOM.w, ROOM.h]), [3, 0, 3, 2.2], [3, 3.2, 3, 4.5],
  ...FURNITURE.flatMap(box), [1.5, 1.4, 2.2, 1.4],
];
const START = Object.freeze({ x: 0.6, y: 0.6, yaw: 0 }); // the robot counts its pose from here
const BODY = 0.12; // the robot's middle gets no closer to a wall than this

/** Distance to the nearest wall. @param {number} x @param {number} y */
function clearance(x, y) {
  return Math.min(...WALLS.map(([x1, y1, x2, y2]) => {
    const ex = x2 - x1;
    const ey = y2 - y1;
    const t = Math.max(0, Math.min(1, ((x - x1) * ex + (y - y1) * ey) / (ex * ex + ey * ey)));
    return Math.hypot(x - (x1 + t * ex), y - (y1 + t * ey));
  }));
}

/** Is this floor: inside the room and not inside a piece of furniture? @param {number} x @param {number} y */
function isFloor(x, y) {
  const inside = (/** @type {number[]} */ [bx, by, w, h]) => x > bx && x < bx + w && y > by && y < by + h;
  return inside([0, 0, ROOM.w, ROOM.h]) && !FURNITURE.some(inside);
}

/* ---------- finding the way ---------- */

/** @typedef {{ x: number, y: number }} Point seen from START, like the robot's pose */

const WAY = 0.1; // a way goes over points this far apart
const NEAR = 0.25; // it begins and ends at one of the points this close
const WAY_COLS = Math.round(ROOM.w / WAY) + 1;
/** Near a wall a way costs more: it keeps off where it can and still goes through a door. Too near is no way at all. */
const WAY_POINTS = Array.from({ length: WAY_COLS * (Math.round(ROOM.h / WAY) + 1) }, (_, i) => {
  const x = (i % WAY_COLS) * WAY;
  const y = Math.floor(i / WAY_COLS) * WAY;
  const room = isFloor(x, y) ? clearance(x, y) : 0;
  return { x: x - START.x, y: y - START.y, price: room < BODY + 0.02 ? Infinity : 1 + 10 * Math.max(0, 0.4 - room) };
});
const gap = (/** @type {Point} */ a, /** @type {Point} */ b) => Math.hypot(a.x - b.x, a.y - b.y);

/** @param {number} k a way point @returns {number[]} the ones around it */
function around(k) {
  const col = k % WAY_COLS;
  const cols = [col - 1, col, col + 1].filter((c) => c >= 0 && c < WAY_COLS);
  return [-1, 0, 1].flatMap((row) => cols.map((c) => k + row * WAY_COLS + c - col)).filter((n) => n !== k && WAY_POINTS[n]);
}

/** Can it walk straight from a to b? No closer to a wall than is good for it, or than it stands already. @param {Point} a @param {Point} b */
function isOpen(a, b) {
  const room = (/** @type {number} */ part) => clearance(a.x + (b.x - a.x) * part + START.x, a.y + (b.y - a.y) * part + START.y);
  const least = Math.min(BODY + 0.03, room(0));
  const n = Math.ceil(gap(a, b) / 0.02);
  for (let i = 1; i <= n; i += 1) if (room(i / n) < least) return false;
  return true;
}

/** @param {number[]} points @param {(k: number) => number} cost @returns {number} -1 when there is none */
const cheapest = (points, cost) => points.reduce((a, b) => (a < 0 || cost(b) < cost(a) ? b : a), -1);

/** What the way to a goal costs from every way point, Infinity where there is none (Dijkstra). @param {Point} goal */
function costsTo(goal) {
  const costs = WAY_POINTS.map((p) => (p.price < Infinity && gap(p, goal) <= NEAR && isOpen(goal, p) ? gap(p, goal) : Infinity));
  const open = new Set(costs.flatMap((cost, k) => (cost < Infinity ? [k] : [])));
  while (open.size) {
    const at = cheapest([...open], (k) => costs[k]);
    open.delete(at);
    for (const k of around(at)) {
      const cost = costs[at] + gap(WAY_POINTS[at], WAY_POINTS[k]) * WAY_POINTS[k].price;
      if (cost < costs[k]) {
        costs[k] = cost;
        open.add(k);
      }
    }
  }
  return costs;
}

/**
 * From here to the goal, or to the last place in front of it where the robot can stand when it was set right at a wall.
 * @param {Point} here @param {Point} goal @param {number[]} costs costsTo(goal) @returns {Point[]} [] when there is no way
 */
function wayTo(here, goal, costs) {
  const near = WAY_POINTS.flatMap((p, k) => (costs[k] < Infinity && gap(here, p) <= NEAR && isOpen(here, p) ? [k] : []));
  const way = [here];
  let next = cheapest(near, (k) => costs[k] + 2 * gap(here, WAY_POINTS[k]));
  while (next >= 0) {
    const at = next;
    way.push(WAY_POINTS[at]);
    next = cheapest(around(at).filter((k) => costs[k] < costs[at]), (k) => costs[k] + gap(WAY_POINTS[at], WAY_POINTS[k]) * WAY_POINTS[at].price);
  }
  if (way.length > 1 && isOpen(way[way.length - 1], goal)) way.push(goal);
  return way.length > 1 ? rounded(way) : [];
}

/** The place next to it with the most room. @param {Point} here somewhere with a way out */
const roomiest = (here) => WAY_POINTS.filter((q) => gap(here, q) <= NEAR && isOpen(here, q)).reduce((a, b) => (b.price < a.price ? b : a));

/** Takes the corners off: every point goes to the middle of the ones around it, the ends stay. @param {Point[]} way @returns {Point[]} */
const rounded = (way) => way.map((_, i) => {
  const reach = Math.min(3, i, way.length - 1 - i);
  const part = way.slice(i - reach, i + reach + 1);
  const middle = (/** @type {'x' | 'y'} */ axis) => part.reduce((sum, p) => sum + p[axis], 0) / part.length;
  return { x: middle('x'), y: middle('y') };
});

/* ---------- lidar and map ---------- */

const LIDAR = { beams: 360, min: 0.12, max: 8 };
const CELL = 0.05;
/** The map's bottom-left corner in the room. Half a cell off, so walls run through the middle of cells. */
const GRID = { x: -1.025, y: -1.025, w: 160, h: 130 };

/** How far a beam from (x, y) toward angle a gets, Infinity when it meets no wall. @param {number} x @param {number} y @param {number} a */
function ray(x, y, a) {
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  let best = Infinity;
  for (const [x1, y1, x2, y2] of WALLS) {
    const ex = x2 - x1;
    const ey = y2 - y1;
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((x1 - x) * ey - (y1 - y) * ex) / den;
    const u = ((x1 - x) * dy - (y1 - y) * dx) / den;
    if (t > 0 && u >= 0 && u <= 1 && t <= LIDAR.max && t < best) best = t;
  }
  return best;
}

/** @param {number} x @param {number} y a place in the room @returns {number} index of its map cell, -1 outside */
function cellAt(x, y) {
  const col = Math.floor((x - GRID.x) / CELL);
  const row = Math.floor((y - GRID.y) / CELL);
  return col >= 0 && row >= 0 && col < GRID.w && row < GRID.h ? row * GRID.w + col : -1;
}

/**
 * One beam on the map: free along the way, a wall where it ended.
 * @param {Int8Array} score 0 = never seen, below 0 free, above 0 wall @param {Pose} from @param {number} a @param {number} r
 */
function mark(score, from, a, r) {
  const hit = Number.isFinite(r);
  const length = hit ? r : LIDAR.max;
  for (let d = 0; d < length - CELL; d += CELL / 2) {
    const k = cellAt(from.x + d * Math.cos(a), from.y + d * Math.sin(a));
    if (k >= 0) score[k] = Math.max(-5, score[k] - 1) || -1;
  }
  const k = hit ? cellAt(from.x + r * Math.cos(a), from.y + r * Math.sin(a)) : -1;
  if (k >= 0) score[k] = Math.min(10, Math.max(0, score[k]) + 3);
}

/* ---------- walking ---------- */

const wrap = (/** @type {number} */ a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Which walking motion a /cmd_vel speed means, like hovis.py's choose_walk. @param {number[]} cmd @returns {string | null} */
function choose([vx, vy, wz]) {
  const [turn, x, y] = [Math.abs(wz) * 0.3, Math.abs(vx), Math.abs(vy)];
  const size = Math.max(turn, x, y);
  if (size < 0.01) return null;
  if (size === turn) return wz > 0 ? 'turn_left' : 'turn_right';
  if (size === x) return vx > 0 ? 'forward' : 'backward';
  return vy > 0 ? 'side_left' : 'side_right';
}

const SLICE_MS = 50; // the longest piece of time walked in one go, so walls are not jumped over

/** The robot itself: no network and no timers, its time only passes in step(). */
class VirtualHovis {
  /** @param {{ model?: string, onSay?: (text: string) => void }} [opts] onSay hears every sentence of the robot */
  constructor({ model = 'lite', onSay = () => undefined } = {}) {
    /** @type {'lite' | 'fighter'} */
    this.model = model === 'fighter' ? 'fighter' : 'lite';
    this.onSay = onSay;
    this.body = MODELS[this.model];
    /** @type {Record<string, Walk>} what the robot believes about its walks */
    this.walks = { ...this.body.walks };
    this.time = 0; // ms since it was switched on
    /** @type {Pose} where it really stands in the room */
    this.truth = { ...START };
    this.cmd = [0, 0, 0];
    /** @type {{ name: string, left: number } | null} the step being walked and its ms to go */
    this.walk = null;
    this.steps = 0;
    /** @type {{ walk: string, left: number } | null} 걸음 보정 */
    this.job = null;
    this.measured = 0;
    this.playing = -1;
    this.playingUntil = 0;
    this.torque = true;
    this.mapping = false;
    /** @type {Int8Array | null} the map being drawn or used */
    this.score = null;
    /** @type {Map<string, Int8Array>} */
    this.maps = new Map();
    this.nav = false;
    this.navMap = '';
    /** @type {(Pose & { state: string, distance: number, costs: number[], best: number, tries: number }) | null} distance: still to walk; best: the least it ever was, `tries` choices ago */
    this.goal = null;
    /** @type {Map<number, { abs: number, diff: number }>} where a servo's horn sits, and its calibration difference */
    this.servos = new Map();
    this.message = '🎮 가상 HOVIS 준비 완료! 화살표 단추를 누르고 있으면 걸어요.';
  }

  /** @param {string} text @param {boolean} [ok] @returns {Answer} */
  say(text, ok = true) {
    this.message = text;
    this.onSay(text);
    return { ok, message: text };
  }

  /** @returns {Pose} seen from where it started, like the real robot's map and odom frames */
  pose() {
    return { x: this.truth.x - START.x, y: this.truth.y - START.y, yaw: this.truth.yaw };
  }

  /* ---------- time ---------- */

  /** Lets `ms` go by. @param {number} ms */
  step(ms) {
    for (let left = ms; left > 0; left -= SLICE_MS) this.slice(Math.min(SLICE_MS, left));
  }

  /** @param {number} ms */
  slice(ms) {
    this.time += ms;
    if (this.playing >= 0 && this.time >= this.playingUntil) this.playing = -1;
    if (this.walk) this.advance(this.walk, ms);
    if (!this.walk) this.nextWalk(); // right away, so that steps follow each other without a pause
  }

  /** @param {{ name: string, left: number }} walk @param {number} ms */
  advance(walk, ms) {
    const w = this.body.walks[walk.name];
    const part = (Math.min(ms, walk.left) / (w.seconds * 1000)) * TRUE_STEP;
    const turn = ((w.turn * Math.PI) / 180) * part;
    const heading = this.truth.yaw + turn / 2;
    const x = this.truth.x + (w.dx * Math.cos(heading) - w.dy * Math.sin(heading)) * part;
    const y = this.truth.y + (w.dx * Math.sin(heading) + w.dy * Math.cos(heading)) * part;
    const room = clearance(x, y);
    // closer to a wall is only allowed on the way out, or a robot put down at a wall could never leave
    if (room >= BODY || room > clearance(this.truth.x, this.truth.y)) Object.assign(this.truth, { x, y });
    this.truth.yaw = wrap(this.truth.yaw + turn);
    walk.left -= ms;
    if (walk.left <= 0) this.walk = null;
  }

  /** A step always ends before the next one is chosen: 걸음 보정 first, then the driver, then the goal. */
  nextWalk() {
    if (this.job) {
      if (!this.job.left) {
        this.job = null;
        this.say('📏 다 걸었어요! 움직인 거리를 재 주세요.');
        return;
      }
      this.job.left -= 1;
      this.measured = this.body.walks[this.job.walk].seconds * (1.05 + Math.random() * 0.04); // as the DRC really plays it
      this.startWalk(this.job.walk);
      return;
    }
    const driven = choose(this.cmd);
    if (driven) this.endGoal('canceled');
    const walk = driven || (this.goal?.state === 'moving' ? this.towardGoal(this.goal) : null);
    if (!walk) return;
    if (this.canWalk(walk)) this.startWalk(walk);
    else if (!driven) this.giveUpGoal();
  }

  /** @param {string} name */
  startWalk(name) {
    this.walk = { name, left: this.body.walks[name].seconds * 1000 };
    this.steps += 1;
  }

  /** Motion number -1 switches a walk off, as on the real robot. @param {string} walk */
  canWalk(walk) {
    return Object.hasOwn(this.walks, walk) && this.walks[walk].motion >= 0;
  }

  /** One choice of a very simple nav2: turn toward the way, walk along it, and at the goal turn to the wanted heading. @param {NonNullable<VirtualHovis['goal']>} goal */
  towardGoal(goal) {
    const p = this.pose();
    const way = wayTo(p, goal, goal.costs);
    goal.distance = way.slice(1).reduce((sum, to, i) => sum + gap(way[i], to), 0);
    if (goal.distance < goal.best - 0.03) Object.assign(goal, { best: goal.distance, tries: 0 });
    if (!way.length || goal.tries > 40) { // turning all the way round takes 28
      this.giveUpGoal();
      return null;
    }
    goal.tries += 1;
    const there = gap(p, way[way.length - 1]) <= 0.12;
    const atWall = clearance(this.truth.x, this.truth.y) < BODY + 0.02; // a step a little off the way could lead into it and is not made: first to where there is room
    const to = atWall ? roomiest(p) : way.slice(1, 6).findLast((q) => isOpen(p, q)) ?? way[1]; // a little ahead, or it would turn at every point
    const turn = wrap((there ? goal.yaw : Math.atan2(to.y - p.y, to.x - p.x)) - p.yaw);
    if (Math.abs(turn) > (there ? 0.35 : 0.2)) return turn > 0 ? 'turn_left' : 'turn_right';
    if (!there) return 'forward';
    Object.assign(goal, { state: 'reached', distance: 0 });
    this.say('🎯 목표점에 도착했어요!');
    return null;
  }

  giveUpGoal() {
    this.endGoal('failed');
    return this.say('😥 목표점에 가지 못했어요. 길이 막혔거나 지도 밖이에요.', false);
  }

  /** @param {string} state */
  endGoal(state) {
    if (this.goal?.state === 'moving') this.goal.state = state;
  }

  /* ---------- what hovis_node's topics and services do ---------- */

  /** /cmd_vel: walks this way until told otherwise. @param {number} vx @param {number} vy @param {number} wz */
  drive(vx, vy, wz) {
    this.cmd = [vx, vy, wz].map((v) => Number(v) || 0);
  }

  /** Ends the step, 걸음 보정 and the motion being played, and forgets /cmd_vel. */
  halt() {
    this.walk = null;
    this.job = null;
    this.playing = -1;
    this.cmd = [0, 0, 0];
  }

  stop() {
    this.halt();
    this.endGoal('canceled');
    return this.say('🧊 멈췄어요!');
  }

  /** @param {number} number -1 stops @param {boolean} [readyOnly] */
  motion(number, readyOnly = false) {
    const n = Math.trunc(Number(number));
    if (!(n >= -1 && n <= 127)) return this.say('😥 모션 번호는 0 ~ 127 이에요.', false);
    this.halt();
    if (n < 0) return this.say('⏹ 모션을 멈췄어요.');
    this.playing = n;
    this.playingUntil = this.time + 2000;
    return this.say(`🎬 ${n}번 ${readyOnly ? '준비 자세' : '모션'} 실행!`);
  }

  /** @param {boolean} on */
  setTorque(on) {
    this.torque = on;
    return this.say(on ? '💪 힘을 줬어요!' : '😴 힘을 뺐어요. 로봇을 손으로 받쳐 주세요!');
  }

  /** Puts it somewhere else. A goal stays, but how near it has been does not count any more. @param {Pose} truth */
  put(truth) {
    this.truth = truth;
    if (this.goal) Object.assign(this.goal, { best: Infinity, tries: 0 });
  }

  resetPose() {
    this.put({ ...START });
    this.steps = 0;
    return this.say('📍 지금 자리를 출발점(0, 0)으로 정했어요.');
  }

  /** @param {boolean} on */
  setMapping(on) {
    this.mapping = on;
    if (on) this.score = new Int8Array(GRID.w * GRID.h);
    this.endGoal('canceled');
    this.nav = on; // like nav_while_mapping: goals work while the map is drawn
    this.navMap = '';
    return this.say(on ? '🗺️ 지도 그리기를 시작했어요. 천천히 걸어서 방을 한 바퀴 돌아 보세요!'
      : '🛑 지도 그리기를 끝냈어요. 저장하지 않은 지도는 사라져요.');
  }

  /** Only remembered while the virtual robot runs; nothing is written to a disk. @param {string} name */
  saveMap(name) {
    if (!this.score) return { ...this.say('😥 아직 그린 지도가 없어요. 지도 그리기를 먼저 시작해 주세요.', false), path: '', maps: [...this.maps.keys()] };
    const as = String(name || '').trim().slice(0, 60) || `map_${this.maps.size + 1}`;
    this.maps.set(as, this.score.slice());
    const answer = this.say(`💾 "${as}" 지도를 저장했어요. (가상 로봇을 끄면 사라져요)`);
    return { ...answer, path: `~/hovis_maps/${as}.yaml`, maps: [...this.maps.keys()] };
  }

  /** Finding the way on a saved map; '' turns it off. @param {string} name */
  navigate(name) {
    const wanted = String(name || '').trim();
    this.endGoal('canceled');
    if (!wanted) {
      this.nav = false;
      this.navMap = '';
      return this.say('🛑 길찾기를 껐어요.');
    }
    const saved = this.maps.get(wanted);
    if (!saved) return this.say(`😥 "${wanted}" 지도가 없어요. 있는 지도: ${[...this.maps.keys()].join(', ') || '없음'}`, false);
    Object.assign(this, { mapping: false, score: saved.slice(), nav: true, navMap: wanted });
    return this.say(`🧭 "${wanted}" 지도로 길찾기를 켰어요. 먼저 지도에서 로봇이 있는 곳을 알려 주세요 (📍).`);
  }

  /** @param {Pose} to */
  goTo({ x, y, yaw }) {
    if (!this.nav) return this.say('😥 길찾기가 꺼져 있어요. 지도 그리기를 시작하거나 저장한 지도로 길찾기를 켜 주세요.', false);
    if (this.job) return this.say('😥 걸음 보정 중이에요. 끝나면 다시 해 주세요.', false);
    if (![x, y, yaw].every(Number.isFinite)) return this.say('😥 어디로 갈지 알 수 없어요. 지도를 다시 눌러 주세요.', false);
    this.goal = { x, y, yaw, state: 'moving', distance: gap(this.pose(), { x, y }), costs: costsTo({ x, y }), best: Infinity, tries: 0 };
    if (!wayTo(this.pose(), this.goal, this.goal.costs).length) return this.giveUpGoal();
    return this.say(`🚶 (${x.toFixed(2)}, ${y.toFixed(2)}) 로 걸어가요.`);
  }

  cancelGoal() {
    const moving = this.goal?.state === 'moving';
    this.endGoal('canceled');
    this.cmd = [0, 0, 0];
    return this.say(moving ? '✋ 이동을 취소했어요.' : '가고 있는 목표점이 없어요.');
  }

  /** "The robot is here" on the map. There is no real robot to look for, so the virtual one goes and stands there. @param {Pose} at */
  setPose({ x, y, yaw }) {
    if (!isFloor(x + START.x, y + START.y) || !Number.isFinite(yaw)) {
      return this.say('😥 거기에는 로봇이 서 있을 수 없어요. 벽과 가구가 없는 곳을 눌러 주세요.', false);
    }
    this.put({ x: x + START.x, y: y + START.y, yaw });
    return this.say(`📍 로봇이 (${x.toFixed(2)}, ${y.toFixed(2)}) 에 있다고 알려줬어요.`);
  }

  /** 걸음 보정: the same step `count` times. @param {string} walk @param {number} count */
  walkSteps(walk, count) {
    const n = Math.trunc(Number(count));
    if (!this.canWalk(walk)) return this.say(`😥 "${walk}" 걷기 모션이 정해져 있지 않아요.`, false);
    if (!(n >= 1 && n <= 50)) return this.say('😥 걸음 수는 1 ~ 50 이에요.', false);
    if (this.job) return this.say('😥 벌써 걸음 보정 중이에요.', false);
    this.endGoal('canceled');
    this.job = { walk, left: n };
    this.measured = 0;
    return this.say(`📏 ${WALK_NAMES[walk]} ${n}걸음을 걸어요. 다 걸으면 움직인 거리를 재 주세요.`);
  }

  /** @param {Walk & { walk: string }} s */
  setWalk(s) {
    const [motion, dx, dy, turn, seconds] = [s.motion, s.dx, s.dy, s.turn, s.seconds].map(Number);
    if (!Object.hasOwn(this.walks, s.walk)) return this.say(`😥 모르는 걷기예요: ${s.walk}`, false);
    if (!(seconds > 0 && motion >= -1 && motion <= 127)) return this.say('😥 모션 번호(-1 ~ 127)와 시간(0 보다 크게)을 확인해 주세요.', false);
    this.walks[s.walk] = { motion: Math.trunc(motion), dx, dy, turn, seconds };
    return this.say(`💾 ${WALK_NAMES[s.walk]} 설정을 저장했어요: 모션 ${motion}번, ${(dx * 100).toFixed(1)}cm / ${(dy * 100).toFixed(1)}cm / ${turn.toFixed(1)}°, ${seconds.toFixed(2)}초`);
  }

  /* ---------- servos ---------- */

  /** Number 7 of a Lite never answers, to show what a pulled cable looks like. @param {number} id */
  answers(id) {
    return id >= 0 && id < this.body.servos && !(id === 7 && this.model === 'lite');
  }

  /** @param {number} id */
  servo(id) {
    const s = this.servos.get(id) || { abs: SERVO.center + (((id * 37) % 23) - 11), diff: 0 }; // every horn a little off
    this.servos.set(id, s);
    return s;
  }

  /** What the servo says: its calibrated position. @param {number} id */
  position(id) {
    const s = this.servo(id);
    return s.abs - s.diff;
  }

  /** Makes the present position read as `target`. @param {number} id @param {number} target @returns {string} why not, '' when done */
  setZero(id, target) {
    const s = this.servo(id);
    if (!(Math.abs(s.abs - target) <= 127)) return `${id}번 관절이 너무 많이 틀어졌어요(${target - this.position(id)}). 혼을 다시 끼워 주세요.`;
    s.diff = s.abs - target;
    return '';
  }

  /** CalibrateServos.srv: reads, or with apply / clear also changes. @param {{ ids?: number[], targets?: number[], apply?: boolean, clear?: boolean }} req */
  calibrate(req) {
    const ids = (req.ids?.length ? req.ids : Array.from({ length: this.body.servos }, (_, i) => i)).map(Number);
    const targets = (req.targets || []).map(Number);
    const change = !!(req.apply || req.clear);
    if (req.apply && targets.length !== ids.length) return this.say('😥 서보마다 목표 위치가 있어야 해요.', false);
    if (change && (this.walk || this.job)) return this.say('😥 걷는 중에는 보정할 수 없어요.', false);
    const errors = ids.map((id, k) => {
      if (!change) return '';
      if (!this.answers(id)) return `${id}번 서보가 대답하지 않아요.`;
      if (req.apply) return this.setZero(id, targets[k]);
      this.servo(id).diff = 0;
      return '';
    });
    const there = ids.map((id) => this.answers(id));
    const done = errors.map((e) => change && !e);
    const n = done.filter(Boolean).length;
    if (req.apply) this.say(`🎯 서보 ${n}개의 영점을 맞췄어요.${n < ids.length ? ` ${ids.length - n}개는 못 했어요.` : ''}`);
    else if (req.clear) this.say(`↺ 서보 ${n}개의 영점 보정을 지웠어요.`);
    return {
      ok: !errors.some(Boolean),
      message: change ? this.message : `서보 ${there.filter(Boolean).length}/${ids.length}개를 읽었어요.`,
      ids,
      models: ids.map((_, k) => (there[k] ? SERVO.name : '')),
      positions: ids.map((id, k) => (there[k] ? this.position(id) : -1)),
      differences: ids.map((id, k) => (there[k] ? this.servo(id).diff : 0)),
      done,
      errors,
    };
  }

  /** herkulex_buddy_interfaces/msg/BuddyState. Number 11 is too hot, to show what that looks like. @param {number} id */
  servoState(id) {
    const online = this.answers(id);
    const moving = online && (!!this.walk || this.playing >= 0);
    const hot = online && id === 11;
    const position = online ? this.position(id) + (moving ? Math.round(80 * Math.sin(id + this.time / 200)) : 0) : 0;
    const mood = !online ? '💤' : hot ? '🥵' : !this.torque ? '😴' : moving ? '🤸' : '😊';
    return {
      id, name: String(id), model: SERVO.name, online, angle: online ? positionToAngle(SERVO, position) : 0, position,
      voltage: online ? this.volts() : 0, heat_percent: !online ? 0 : hot ? 96 : 40 + ((id * 7) % 30), effort: 0,
      strong: online && this.torque, moving, mood, problems: hot ? ['too_hot'] : [], problem_texts: hot ? ['너무 뜨거워요'] : [],
    };
  }

  /* ---------- what it publishes ---------- */

  /** A 7.4 V battery that starts nearly full and lasts more than an hour. */
  volts() {
    return Math.max(7, 8.2 - this.time / 3600000);
  }

  stamp() {
    return { sec: Math.floor(this.time / 1000), nanosec: Math.round((this.time % 1000) * 1e6) };
  }

  /** herkulex_buddy_interfaces/msg/HovisStatus */
  status() {
    const { x, y, yaw } = this.pose();
    const walk = this.walk?.name || '';
    const volts = this.volts();
    return {
      stamp: this.stamp(), robot: this.model, name: this.body.name, connected: true, simulated: true,
      mode: walk ? 'walking' : this.playing >= 0 ? 'motion' : 'idle', walk,
      playing_motion: walk ? this.walks[walk].motion : this.playing,
      mapping: this.mapping, torque: this.torque,
      battery_voltage: volts, battery_percent: Math.round(((volts - 6.8) / 1.6) * 100), // 6.8 V = 0 %, 8.4 V = 100 %
      pose_frame: this.mapping || this.nav ? 'map' : 'odom', x, y, yaw, steps: this.steps, maps: [...this.maps.keys()],
      navigating: this.nav, nav_map: this.navMap,
      goal_state: this.goal?.state ?? '', goal_x: this.goal?.x ?? 0, goal_y: this.goal?.y ?? 0, goal_yaw: this.goal?.yaw ?? 0,
      goal_distance: this.goal?.distance ?? -1,
      calibrating: !!this.job, measured_seconds: this.measured,
      walks: Object.entries(this.walks).map(([name, w]) => ({ walk: name, ...w })),
      message: this.message,
      servos: Array.from({ length: this.body.servos }, (_, id) => this.servoState(id)),
    };
  }

  /** sensor_msgs/msg/LaserScan of what the lidar sees now; while mapping this also draws the map. */
  scan() {
    const step = (2 * Math.PI) / LIDAR.beams;
    const ranges = Array.from({ length: LIDAR.beams }, (_, i) => {
      const a = this.truth.yaw - Math.PI + i * step;
      const r = ray(this.truth.x, this.truth.y, a);
      if (this.mapping && this.score) mark(this.score, this.truth, a, r);
      return Number.isFinite(r) ? r + (Math.random() - 0.5) * 0.02 : null;
    });
    return {
      header: { stamp: this.stamp(), frame_id: 'laser' }, angle_min: -Math.PI, angle_max: Math.PI - step, angle_increment: step,
      time_increment: 0, scan_time: 0.25, range_min: LIDAR.min, range_max: LIDAR.max, ranges, intensities: [],
    };
  }

  /** nav_msgs/msg/OccupancyGrid: -1 not seen yet, 0 free, 100 wall. */
  map() {
    return {
      header: { stamp: this.stamp(), frame_id: 'map' },
      info: {
        map_load_time: { sec: 0, nanosec: 0 }, resolution: CELL, width: GRID.w, height: GRID.h,
        origin: { position: { x: GRID.x - START.x, y: GRID.y - START.y, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
      },
      data: Array.from(this.score || [], (s) => (s === 0 ? -1 : s > 2 ? 100 : s < 0 ? 0 : 50)),
    };
  }

  /** nav_msgs/msg/Path: the way from here to the goal. @param {NonNullable<VirtualHovis['goal']>} goal */
  plan(goal) {
    const header = { stamp: this.stamp(), frame_id: 'map' };
    return { header, poses: wayTo(this.pose(), goal, goal.costs).map(({ x, y }) => ({ header, pose: { position: { x, y, z: 0 } } })) };
  }
}

const TICK_MS = 50;
const CMD_TIMEOUT_MS = 600; // like hovis_node: no /cmd_vel for this long means the button was let go

/**
 * Puts a virtual HOVIS behind a rosbridge address.
 * @param {{ port?: number, host?: string, model?: string, speed?: number }} [opts]
 *   port 0 = any free port; model 'lite' or 'fighter'; speed > 1 lets the robot's time run faster, for quick checks
 * @returns {Promise<{ url: string, port: number, robot: VirtualHovis, close: () => Promise<void> }>}
 */
async function startVirtualHovis({ port = 0, host = '127.0.0.1', model = 'lite', speed = 1 } = {}) {
  const server = await startFakeRosbridge({ port, host });
  const hovis = new VirtualHovis({ model, onSay: (text) => server.publish('/hovis/reply', { data: text }) });
  const rate = Math.max(0.1, Math.min(100, Number(speed) || 1));

  let cmdAt = -Infinity;
  server.topicHandlers.set('/cmd_vel', (m) => {
    hovis.drive(m.linear?.x, m.linear?.y, m.angular?.z);
    cmdAt = performance.now();
  });
  const publishPlan = () => {
    if (hovis.goal?.state === 'moving') server.publish('/plan', hovis.plan(hovis.goal));
  };
  // std_srvs answer with `success`, herkulex_buddy's own services with `ok`
  const std = (/** @type {Answer} */ { ok, message }) => ({ success: ok, message });
  const services = {
    stop: () => std(hovis.stop()),
    torque: (a) => std(hovis.setTorque(!!a.data)),
    mapping: (a) => std(hovis.setMapping(!!a.data)),
    reset_pose: () => std(hovis.resetPose()),
    cancel_goal: () => std(hovis.cancelGoal()),
    motion: (a) => hovis.motion(a.number, a.ready_only),
    save_map: (a) => hovis.saveMap(a.name),
    navigation: (a) => hovis.navigate(a.name),
    goto: (a) => {
      const answer = hovis.goTo(a);
      publishPlan();
      return answer;
    },
    set_pose: (a) => hovis.setPose(a),
    walk_steps: (a) => hovis.walkSteps(a.walk, a.count),
    set_walk: (a) => hovis.setWalk(a.setting || {}),
    calibrate_servos: (a) => hovis.calibrate(a),
  };
  for (const [name, fn] of Object.entries(services)) server.services.set(`/hovis/${name}`, fn);

  const timers = [
    setInterval(() => {
      if (performance.now() - cmdAt > CMD_TIMEOUT_MS) hovis.drive(0, 0, 0);
      hovis.step(TICK_MS * rate);
    }, TICK_MS),
    setInterval(() => server.publish('/hovis/status', hovis.status()), 200),
    setInterval(() => {
      if (hovis.mapping || server.subscribed('/scan')) server.publish('/scan', hovis.scan());
    }, 250),
    setInterval(() => {
      if (hovis.score) server.publish('/map', hovis.map());
      publishPlan(); // again and again, like nav2's replanning
    }, 1000),
  ];
  return {
    url: server.url,
    port: server.port,
    robot: hovis,
    async close() {
      timers.forEach(clearInterval);
      await server.close();
    },
  };
}

module.exports = { startVirtualHovis, VirtualHovis };
