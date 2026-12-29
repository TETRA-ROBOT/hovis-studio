// @ts-check
'use strict';
/**
 * Dev only: pretends to be a HOVIS robot running `ros2 launch herkulex_buddy hovis.launch.py`, so
 * the 관제 tab can be tried without ROS. A virtual robot walks around the same virtual room as
 * herkulex_buddy's sim_world.py, sees it with a virtual lidar and draws a map while "mapping" is on.
 *
 *   node scripts/fake-hovis.js [port=9090] [lite|fighter] [speed=1]
 *   then in HOVIS Studio: 🛰️ 관제 → ➕ 로봇 추가 → 주소 localhost:9090
 *
 * Unlike the real thing there is no SLAM: the map is drawn from the true pose, and "nav2" is a
 * simple turn-then-walk toward the goal along a straight line. The real steps are a bit shorter
 * than the robot thinks (TRUE_STEP), so 걸음 보정 has something to fix.
 */
const { startFakeRosbridge } = require('../src/sim/rosbridge-server');

const ROOM = (() => {
  /** @type {[number, number, number, number][]} */
  const walls = [];
  const box = (x, y, w, h) => walls.push([x, y, x + w, y], [x + w, y, x + w, y + h], [x + w, y + h, x, y + h], [x, y + h, x, y]);
  box(0, 0, 6, 4.5);
  walls.push([3, 0, 3, 2.2], [3, 3.2, 3, 4.5]);
  box(1.2, 3.0, 1.0, 0.8);
  box(4.2, 1.0, 0.5, 0.5);
  box(4.8, 3.3, 0.7, 0.7);
  walls.push([1.5, 1.4, 2.2, 1.4]);
  return walls;
})();
const START = { x: 0.6, y: 0.6, yaw: 0 };
const WALKS = {
  forward: { dx: 0.06, dy: 0, dyaw: 0, seconds: 1.2, motion: 1 },
  backward: { dx: -0.048, dy: 0, dyaw: 0, seconds: 1.2, motion: 2 },
  turn_left: { dx: 0, dy: 0, dyaw: (15 * Math.PI) / 180, seconds: 1.2, motion: 3 },
  turn_right: { dx: 0, dy: 0, dyaw: (-15 * Math.PI) / 180, seconds: 1.2, motion: 4 },
  side_left: { dx: 0, dy: 0.036, dyaw: 0, seconds: 1.2, motion: 5 },
  side_right: { dx: 0, dy: -0.036, dyaw: 0, seconds: 1.2, motion: 6 },
};
const TRUE_STEP = 0.85; // the real step is 85% of WALKS, until 걸음 보정 fixes the settings
const RES = 0.05;
const GRID = { ox: -1, oy: -1, w: 160, h: 130 };

function ray(x, y, a, max = 8) {
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  let best = Infinity;
  for (const [x1, y1, x2, y2] of ROOM) {
    const ex = x2 - x1;
    const ey = y2 - y1;
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((x1 - x) * ey - (y1 - y) * ex) / den;
    const u = ((x1 - x) * dy - (y1 - y) * dx) / den;
    if (t > 0 && u >= 0 && u <= 1 && t <= max && t < best) best = t;
  }
  return best;
}

function nearWall(x, y, r) {
  return ROOM.some(([x1, y1, x2, y2]) => {
    const ex = x2 - x1;
    const ey = y2 - y1;
    const t = Math.max(0, Math.min(1, ((x - x1) * ex + (y - y1) * ey) / (ex * ex + ey * ey)));
    return Math.hypot(x - (x1 + t * ex), y - (y1 + t * ey)) < r;
  });
}

function choose(vx, vy, wz) {
  const moves = [['turn', Math.abs(wz) * 0.3], ['x', Math.abs(vx)], ['y', Math.abs(vy)]].sort((a, b) => Number(b[1]) - Number(a[1]));
  const [kind, size] = moves[0];
  if (Number(size) < 0.01) return null;
  if (kind === 'turn') return wz > 0 ? 'turn_left' : 'turn_right';
  if (kind === 'x') return vx > 0 ? 'forward' : 'backward';
  return vy > 0 ? 'side_left' : 'side_right';
}

async function main() {
  const port = Number(process.argv[2] || 9090);
  const model = process.argv[3] === 'fighter' ? 'fighter' : 'lite';
  const speed = Math.max(0.1, Number(process.argv[4] || 1)); // > 1 walks faster, for quick checks
  const server = await startFakeRosbridge({ port, host: '0.0.0.0' });
  const servoCount = model === 'fighter' ? 17 : 20;
  const robot = {
    truth: { ...START }, cmd: [0, 0, 0], cmdAt: 0, walk: null, walkAt: 0, steps: 0, mapping: false,
    torque: true, playing: -1, playingUntil: 0, message: '가상 HOVIS 준비 완료! (fake-hovis.js)',
    /** @type {Int8Array | null} */ score: null,
    /** @type {string[]} */ maps: [],
    nav: false, navMap: '',
    /** @type {{ x: number, y: number, yaw: number, state: string, distance: number } | null} */ goal: null,
    /** @type {{ walk: string, left: number } | null} */ job: null, measured: 0,
    // what the robot believes about its walks (turn in degrees, as WalkSetting)
    walks: Object.fromEntries(Object.entries(WALKS).map(([k, w]) => [k, { motion: w.motion, dx: w.dx, dy: w.dy, turn: (w.dyaw * 180) / Math.PI, seconds: w.seconds }])),
    // servo zero calibration: real horn position and the calibration difference register
    /** @type {Map<number, { abs: number, diff: number }>} */ cal: new Map(),
  };
  const say = (text) => {
    robot.message = text;
    server.publish('/hovis/reply', { data: text });
    return text;
  };
  const pose = () => ({ x: robot.truth.x - START.x, y: robot.truth.y - START.y, yaw: robot.truth.yaw });

  server.topicHandlers.set('/cmd_vel', (m) => {
    robot.cmd = [m.linear?.x || 0, m.linear?.y || 0, m.angular?.z || 0];
    robot.cmdAt = Date.now();
  });
  const busy = () => !!(robot.job || robot.walk);
  const endGoal = (state) => {
    if (robot.goal && robot.goal.state === 'moving') robot.goal.state = state;
  };
  server.services.set('/hovis/stop', () => {
    robot.walk = null;
    robot.job = null;
    endGoal('canceled');
    robot.cmd = [0, 0, 0];
    return { success: true, message: say('🧊 멈췄어요!') };
  });
  server.services.set('/hovis/motion', (a) => {
    robot.walk = null;
    if (a.number < 0) {
      robot.playing = -1;
      return { ok: true, message: say('⏹ 모션을 멈췄어요.') };
    }
    robot.playing = a.number;
    robot.playingUntil = Date.now() + 2000;
    return { ok: true, message: say(`🎬 ${a.number}번 ${a.ready_only ? '준비 자세' : '모션'} 실행!`) };
  });
  server.services.set('/hovis/torque', (a) => {
    robot.torque = !!a.data;
    return { success: true, message: say(a.data ? '💪 힘을 줬어요!' : '😴 힘을 뺐어요.') };
  });
  server.services.set('/hovis/mapping', (a) => {
    robot.mapping = !!a.data;
    if (robot.mapping) robot.score = new Int8Array(GRID.w * GRID.h);
    endGoal('canceled');
    robot.nav = robot.mapping; // nav_while_mapping
    robot.navMap = '';
    return { success: true, message: say(robot.mapping ? '🗺️ 지도 그리기를 시작했어요.' : '🛑 지도 그리기를 끝냈어요.') };
  });
  server.services.set('/hovis/save_map', (a) => {
    if (!robot.score) return { ok: false, message: say('😥 아직 그린 지도가 없어요.'), path: '', maps: robot.maps };
    const name = String(a.name || 'map').trim() || 'map';
    if (!robot.maps.includes(name)) robot.maps.push(name);
    return { ok: true, message: say(`💾 지도를 저장했어요: ~/hovis_maps/${name}.yaml`), path: `~/hovis_maps/${name}.yaml`, maps: robot.maps };
  });
  server.services.set('/hovis/navigation', (a) => {
    const name = String(a.name || '').trim();
    endGoal('canceled');
    if (!name) {
      robot.nav = false;
      robot.navMap = '';
      return { ok: true, message: say('🛑 길찾기를 껐어요.') };
    }
    if (!robot.maps.includes(name)) return { ok: false, message: say(`😥 "${name}" 지도가 없어요. 있는 지도: ${robot.maps.join(', ')}`) };
    robot.mapping = false;
    robot.nav = true;
    robot.navMap = name;
    return { ok: true, message: say(`🧭 "${name}" 지도로 길찾기를 켰어요. 먼저 지도에서 로봇이 있는 곳을 알려 주세요 (📍).`) };
  });
  server.services.set('/hovis/goto', (a) => {
    if (!robot.nav) return { ok: false, message: say('😥 길찾기가 꺼져 있어요. 지도 그리기를 시작하거나 저장한 지도로 길찾기를 켜 주세요.') };
    if (robot.job) return { ok: false, message: say('😥 걸음 보정 중이에요. 끝나면 다시 해 주세요.') };
    const p = pose();
    robot.goal = { x: Number(a.x), y: Number(a.y), yaw: Number(a.yaw), state: 'moving', distance: Math.hypot(a.x - p.x, a.y - p.y) };
    publishPlan();
    return { ok: true, message: say(`🚶 (${Number(a.x).toFixed(2)}, ${Number(a.y).toFixed(2)}) 로 걸어가요.`) };
  });
  server.services.set('/hovis/cancel_goal', () => {
    const moving = robot.goal?.state === 'moving';
    endGoal('canceled');
    return { success: moving, message: say(moving ? '✋ 이동을 취소했어요.' : '가고 있는 목표점이 없어요.') };
  });
  server.services.set('/hovis/set_pose', (a) => {
    robot.truth = { x: Number(a.x) + START.x, y: Number(a.y) + START.y, yaw: Number(a.yaw) };
    return { ok: true, message: say(`📍 로봇이 (${Number(a.x).toFixed(2)}, ${Number(a.y).toFixed(2)}) 에 있다고 알려 줬어요.`) };
  });
  server.services.set('/hovis/walk_steps', (a) => {
    if (!WALKS[a.walk]) return { ok: false, message: say(`😥 모르는 걷기예요: ${a.walk}`) };
    if (busy()) return { ok: false, message: say('😥 지금 걷는 중이에요. 멈춘 다음 해 주세요.') };
    endGoal('canceled');
    robot.job = { walk: a.walk, left: Math.max(1, a.count | 0) };
    robot.measured = 0;
    return { ok: true, message: say(`📏 ${a.walk} 를 ${robot.job.left}번 걸어요. 걸음이 끝나면 움직인 거리를 재 주세요.`) };
  });
  server.services.set('/hovis/set_walk', (a) => {
    const s = a.setting || {};
    if (!robot.walks[s.walk]) return { ok: false, message: say(`😥 모르는 걷기예요: ${s.walk}`) };
    robot.walks[s.walk] = { motion: s.motion | 0, dx: Number(s.dx), dy: Number(s.dy), turn: Number(s.turn), seconds: Number(s.seconds) };
    return { ok: true, message: say(`💾 ${s.walk} 설정을 저장했어요: ~/.hovis/${model}_walks.json`) };
  });
  const servo = (/** @type {number} */ id) => {
    if (!robot.cal.has(id)) robot.cal.set(id, { abs: 512 + (((id * 37) % 23) - 11), diff: 0 }); // horns a little off
    return /** @type {{ abs: number, diff: number }} */ (robot.cal.get(id));
  };
  server.services.set('/hovis/calibrate_servos', (a) => {
    const ids = (a.ids && a.ids.length ? a.ids : Array.from({ length: servoCount }, (_, i) => i)).map(Number);
    const targets = (a.targets || []).map(Number);
    if (a.apply && targets.length !== ids.length) return { ok: false, message: say('😥 서보마다 목표 위치가 있어야 해요.') };
    if ((a.apply || a.clear) && busy()) return { ok: false, message: say('😥 걷는 중에는 보정할 수 없어요.') };
    const res = { ok: true, message: '', ids: [], models: [], positions: [], differences: [], done: [], errors: [] };
    let done = 0;
    ids.forEach((id, k) => {
      const online = id < servoCount && !(id === 7 && model === 'lite');
      let ok = false;
      let error = '';
      if (!online) error = `😥 ${id}번 서보가 대답하지 않아요.`;
      else if (a.clear) { servo(id).diff = 0; ok = true; }
      else if (a.apply) {
        const s = servo(id);
        const want = s.abs - targets[k];
        if (Math.abs(want) > 127) error = `😥 ${id}번은 너무 많이 어긋났어요 (${want}). 혼을 다시 끼워 주세요.`;
        else { s.diff = want; ok = true; }
      }
      res.ids.push(id);
      res.models.push(online ? 'DRS-0101' : '');
      res.positions.push(online ? servo(id).abs - servo(id).diff : -1);
      res.differences.push(online ? servo(id).diff : 0);
      res.done.push(ok);
      res.errors.push(error);
      done += Number(ok);
    });
    res.ok = !res.errors.some(Boolean);
    if (a.clear) res.message = say(`↺ 서보 ${done}개의 영점 보정을 지웠어요.`);
    else if (a.apply) res.message = say(`🎯 서보 ${done}개의 영점을 맞췄어요.${ids.length - done ? ` ${ids.length - done}개는 못 했어요.` : ''}`);
    else res.message = `서보 ${res.positions.filter((p) => p >= 0).length}/${ids.length}개를 읽었어요.`;
    return res;
  });
  server.services.set('/hovis/reset_pose', () => {
    robot.truth = { ...START };
    robot.steps = 0;
    return { success: true, message: say('📍 지금 자리를 출발점(0, 0)으로 정했어요.') };
  });

  // walking, 20 Hz
  setInterval(() => {
    const now = Date.now();
    const fresh = now - robot.cmdAt < 600;
    if (robot.walk) {
      const w = WALKS[robot.walk];
      const dt = (0.05 * speed) / w.seconds;
      const yaw = robot.truth.yaw + (w.dyaw * dt * TRUE_STEP) / 2;
      const nx = robot.truth.x + (w.dx * Math.cos(yaw) - w.dy * Math.sin(yaw)) * dt * TRUE_STEP;
      const ny = robot.truth.y + (w.dx * Math.sin(yaw) + w.dy * Math.cos(yaw)) * dt * TRUE_STEP;
      if (!nearWall(nx, ny, 0.12)) Object.assign(robot.truth, { x: nx, y: ny });
      const a = robot.truth.yaw + w.dyaw * dt * TRUE_STEP;
      robot.truth.yaw = Math.atan2(Math.sin(a), Math.cos(a));
      if (now - robot.walkAt >= (w.seconds * 1000) / speed) robot.walk = null;
    }
    const start = (/** @type {string | null} */ walk) => {
      robot.walk = walk;
      if (walk) {
        robot.walkAt = now;
        robot.steps += 1;
      }
    };
    if (!robot.walk && robot.job) {
      if (robot.job.left > 0) {
        robot.job.left -= 1;
        robot.measured = WALKS[robot.job.walk].seconds * (1.05 + Math.random() * 0.04); // the motion as the DRC really plays it
        start(robot.job.walk);
      } else {
        robot.job = null;
        say('📏 다 걸었어요! 움직인 거리를 재 주세요.');
      }
    } else if (!robot.walk && fresh && choose(...robot.cmd)) {
      endGoal('canceled');
      start(choose(...robot.cmd));
    } else if (!robot.walk && robot.goal?.state === 'moving') {
      start(goalWalk());
    }
    if (robot.playing >= 0 && now > robot.playingUntil) robot.playing = -1;
  }, 50);

  /** A straight line from here to the goal, sent again every second like nav2's replanning. */
  function publishPlan() {
    const g = robot.goal;
    if (!g || g.state !== 'moving') return;
    const p = pose();
    const n = 20;
    server.publish('/plan', {
      header: { frame_id: 'map' },
      poses: Array.from({ length: n + 1 }, (_, i) => ({ pose: { position: { x: p.x + ((g.x - p.x) * i) / n, y: p.y + ((g.y - p.y) * i) / n, z: 0 } } })),
    });
  }
  setInterval(publishPlan, 1000);

  /** One turn-then-walk choice toward the goal, like a very simple nav2. */
  function goalWalk() {
    const g = /** @type {NonNullable<typeof robot.goal>} */ (robot.goal);
    const p = pose();
    const wrap = (/** @type {number} */ a) => Math.atan2(Math.sin(a), Math.cos(a));
    g.distance = Math.hypot(g.x - p.x, g.y - p.y);
    if (g.distance > 0.12) {
      const err = wrap(Math.atan2(g.y - p.y, g.x - p.x) - p.yaw);
      if (Math.abs(err) > 0.2) return err > 0 ? 'turn_left' : 'turn_right';
      const ahead = { x: robot.truth.x + 0.15 * Math.cos(p.yaw), y: robot.truth.y + 0.15 * Math.sin(p.yaw) };
      if (nearWall(ahead.x, ahead.y, 0.1)) {
        g.state = 'failed';
        say('😥 목표점에 가지 못했어요. 길이 막혔거나 지도 밖이에요.');
        return null;
      }
      return 'forward';
    }
    const err = wrap(g.yaw - p.yaw);
    if (Math.abs(err) > 0.35) return err > 0 ? 'turn_left' : 'turn_right';
    g.state = 'reached';
    g.distance = 0;
    say('🎯 목표점에 도착했어요!');
    return null;
  }

  // lidar + map, 4 Hz
  setInterval(() => {
    const n = 360;
    const ranges = [];
    const { x, y, yaw } = robot.truth;
    for (let i = 0; i < n; i += 1) {
      const a = yaw - Math.PI + (2 * Math.PI * i) / n;
      const r = ray(x, y, a);
      ranges.push(Number.isFinite(r) ? r + (Math.random() - 0.5) * 0.02 : null);
      if (robot.mapping && robot.score) mark(robot.score, x - START.x, y - START.y, a, Number.isFinite(r) ? r : 8, Number.isFinite(r));
    }
    server.publish('/scan', {
      header: { frame_id: 'laser' }, angle_min: -Math.PI, angle_max: Math.PI - (2 * Math.PI) / n,
      angle_increment: (2 * Math.PI) / n, range_min: 0.12, range_max: 8, ranges,
    });
  }, 250);

  setInterval(() => {
    if (!robot.score) return;
    const data = Array.from(robot.score, (s) => (s === 0 ? -1 : s > 2 ? 100 : s < 0 ? 0 : 50));
    server.publish('/map', {
      header: { frame_id: 'map' },
      info: { width: GRID.w, height: GRID.h, resolution: RES, origin: { position: { x: GRID.ox - START.x, y: GRID.oy - START.y, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } } },
      data,
    });
  }, 1000);

  function mark(score, x, y, a, r, hit) {
    const steps = Math.floor(r / (RES / 2));
    const cell = (px, py) => {
      const c = Math.floor((px - (GRID.ox - START.x)) / RES);
      const rr = Math.floor((py - (GRID.oy - START.y)) / RES);
      return c >= 0 && rr >= 0 && c < GRID.w && rr < GRID.h ? rr * GRID.w + c : -1;
    };
    for (let i = 0; i < steps - 1; i += 1) {
      const d = (i * RES) / 2;
      const k = cell(x + d * Math.cos(a), y + d * Math.sin(a));
      if (k >= 0) score[k] = Math.max(-5, (score[k] || 0) - 1) || -1;
    }
    if (hit) {
      const k = cell(x + r * Math.cos(a), y + r * Math.sin(a));
      if (k >= 0) score[k] = Math.min(10, Math.max(0, score[k]) + 3);
    }
  }

  // status, 5 Hz
  setInterval(() => {
    const p = pose();
    const volts = 7.9 - (Date.now() % 600000) / 600000;
    server.publish('/hovis/status', {
      robot: model, name: model === 'fighter' ? 'HOVIS Fighter' : 'HOVIS Lite', connected: true, simulated: true,
      mode: robot.walk ? 'walking' : robot.playing >= 0 ? 'motion' : 'idle', walk: robot.walk || '',
      playing_motion: robot.walk ? WALKS[robot.walk].motion : robot.playing, mapping: robot.mapping, torque: robot.torque,
      battery_voltage: volts, battery_percent: Math.round(((volts - 6.8) / 1.6) * 100),
      pose_frame: robot.mapping ? 'map' : 'odom', x: p.x, y: p.y, yaw: p.yaw, steps: robot.steps, maps: robot.maps,
      message: robot.message,
      navigating: robot.nav, nav_map: robot.navMap, goal_state: robot.goal?.state || '',
      goal_x: robot.goal?.x || 0, goal_y: robot.goal?.y || 0, goal_yaw: robot.goal?.yaw || 0,
      goal_distance: robot.goal?.state === 'moving' ? robot.goal.distance : -1,
      calibrating: !!robot.job, measured_seconds: robot.measured,
      walks: Object.entries(robot.walks).map(([walk, w]) => ({ walk, ...w })),
      servos: Array.from({ length: servoCount }, (_, id) => ({
        id, name: String(id), model: 'DRS-0101', online: id !== 7 || model === 'fighter', angle: Math.round(Math.sin(id + Date.now() / 3000) * 300) / 10,
        position: 512, voltage: volts, heat_percent: 55 + ((id * 7) % 30), effort: 0, strong: robot.torque, moving: !!robot.walk,
        mood: id === 11 ? '🥵' : robot.walk ? '🤸' : '😊', problems: id === 11 ? ['too_hot'] : [], problem_texts: id === 11 ? ['너무 뜨거워요'] : [],
      })),
    });
  }, 200);

  console.log(`가상 HOVIS ${model} 가 ws://localhost:${server.port} 에서 기다려요. (Ctrl+C 로 끝)`);
}

if (require.main === module) main();
module.exports = { main };
