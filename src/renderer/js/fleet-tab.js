// "관제": HOVIS Lite·Fighter running herkulex_buddy (ROS 2). Robot list, live map with the robot and
// its laser, walking by buttons or keyboard, mapping, motions and servo status.
import { on, toast, errorText } from './app.js';

const api = window.studio;
const G = globalThis.HovisGridMap;
const $ = (id) => document.getElementById(id);

const COLORS = ['#2f6fed', '#e0567a', '#1f9d55', '#d97706', '#7c3aed', '#0891b2'];
const DRIVE = {
  forward: [0.1, 0, 0], backward: [-0.1, 0, 0], turn_left: [0, 0, 0.6], turn_right: [0, 0, -0.6],
  side_left: [0, 0.1, 0], side_right: [0, -0.1, 0],
};
const KEYS = { w: 'forward', s: 'backward', a: 'turn_left', d: 'turn_right', q: 'side_left', e: 'side_right',
  arrowup: 'forward', arrowdown: 'backward', arrowleft: 'turn_left', arrowright: 'turn_right' };
const WALK_TEXT = { forward: '앞으로 걷는 중', backward: '뒤로 걷는 중', turn_left: '왼쪽으로 도는 중',
  turn_right: '오른쪽으로 도는 중', side_left: '왼쪽 옆걸음 중', side_right: '오른쪽 옆걸음 중' };
const CONN_TEXT = { off: '연결 안 됨', connecting: '연결 중…', on: '연결됨', retry: '다시 연결 중…' };
const TRAIL_MAX = 2000;
const GOAL_TEXT = { moving: '🚶 목표점으로 가는 중', reached: '🎯 목표점에 도착했어요', failed: '😥 목표점에 가지 못했어요',
  canceled: '✋ 이동을 취소했어요', rejected: '😥 nav2 가 목표를 받지 않았어요' };
const WALK_LABEL = { forward: '앞으로', backward: '뒤로', turn_left: '왼쪽 돌기', turn_right: '오른쪽 돌기', side_left: '왼쪽 옆걸음', side_right: '오른쪽 옆걸음' };

const fleet = {
  robots: [],          // { id, name, model, address, state, error }
  selected: localStorage.getItem('fleetSelected') || null,
  status: new Map(),   // id -> last HovisStatus
  trails: new Map(),   // id -> [[x, y], ...] in the status pose frame
  map: null,           // { width, height, resolution, origin, data, image }
  scan: null,
  view: { cx: 0, cy: 0, scale: 60, fitted: false },
  active: false,
  dirty: true,
  driving: null,       // walk name while a button or key is held
  driveTimer: null,
  mode: 'view',        // map clicks: view (pan) | goal | pose
  aim: null,           // { x, y, yaw } while picking a goal or pose
  plan: [],            // nav2 path [[x, y], ...]
  planAt: 0,
  walkCal: null,       // { walk, count, start: {x, y, yaw, frame}, turn, lastYaw, running }
};

const selected = () => fleet.robots.find((r) => r.id === fleet.selected) || null;
const colorOf = (id) => COLORS[Math.max(0, fleet.robots.findIndex((r) => r.id === id)) % COLORS.length];
const call = (method, ...args) => api.call(method, ...args).catch((e) => {
  toast(errorText(e), true);
  return null;
});

/* ---------- robot list ---------- */

async function loadRobots() {
  fleet.robots = await api.call('fleetList');
  if (!selected()) fleet.selected = fleet.robots[0]?.id || null;
  renderList();
  select(fleet.selected);
}

function renderList() {
  const ul = $('fleet-robots');
  ul.innerHTML = '';
  for (const r of fleet.robots) {
    const st = fleet.status.get(r.id);
    const li = document.createElement('li');
    li.classList.toggle('active', r.id === fleet.selected);
    li.innerHTML = '<span class="dot"></span><span class="who"><b></b><span></span></span><span class="pill"></span><button class="x" title="목록에서 빼기">×</button>';
    li.querySelector('.dot').style.background = colorOf(r.id);
    li.querySelector('b').textContent = r.name;
    const battery = r.state === 'on' && st && st.battery_percent >= 0 ? ` · 🔋${st.battery_percent}%` : '';
    li.querySelector('.who span').textContent = `${r.model === 'fighter' ? 'Fighter' : 'Lite'} · ${r.address.replace(/^ws:\/\//, '')}${battery}`;
    const pill = li.querySelector('.pill');
    pill.className = `pill ${r.state === 'on' ? 'on' : r.state === 'off' ? 'off' : 'busy'}`;
    pill.textContent = CONN_TEXT[r.state] || r.state;
    li.addEventListener('click', () => select(r.id));
    li.querySelector('.x').addEventListener('click', async (ev) => {
      ev.stopPropagation();
      if (!window.confirm(`"${r.name}" 을(를) 관제 목록에서 뺄까요? (로봇에는 아무 일도 생기지 않아요)`)) return;
      await call('fleetRemove', r.id);
    });
    ul.append(li);
  }
  if (!fleet.robots.length) {
    ul.innerHTML = '<li class="hint">아직 로봇이 없어요. <b>➕ 로봇 추가</b> 를 눌러 로봇 컴퓨터의 주소를 적어 주세요.</li>';
    $('fleet-add').classList.remove('hidden');
  }
}

function select(id) {
  fleet.selected = fleet.robots.some((r) => r.id === id) ? id : null;
  if (fleet.selected) localStorage.setItem('fleetSelected', fleet.selected);
  fleet.map = null;
  fleet.scan = null;
  fleet.plan = [];
  fleet.walkCal = null;
  setMode('view');
  fleet.view.fitted = false;
  stopDriving();
  if (fleet.active) api.call('fleetWatch', fleet.selected).catch(() => undefined);
  renderList();
  renderDetail();
  fleet.dirty = true;
}

/* ---------- detail ---------- */

function fmt(n, digits = 2) {
  return Number.isFinite(n) ? n.toFixed(digits) : '-';
}

function renderDetail() {
  const r = selected();
  $('fleet-detail').classList.toggle('hidden', !r);
  $('fleet-map-title').textContent = r ? `🛰️ ${r.name}` : '🛰️ 관제';
  if (!r) {
    $('fleet-map-empty').innerHTML = '오른쪽 <b>➕ 로봇 추가</b> 로 HOVIS Lite·Fighter 를 연결하면<br>여기에 로봇의 지도와 자리가 보여요.';
    return;
  }
  const on = r.state === 'on';
  const st = on ? fleet.status.get(r.id) : null;
  $('fleet-name').textContent = r.name;
  const pill = $('fleet-conn');
  pill.className = `pill ${on ? 'on' : r.state === 'off' ? 'off' : 'busy'}`;
  pill.textContent = CONN_TEXT[r.state] + (r.state === 'retry' && r.error ? ` (${r.error})` : '');
  $('fleet-connect').textContent = r.state === 'off' ? '연결' : '연결 끊기';
  for (const b of $('fleet-detail').querySelectorAll('button:not(#fleet-connect), input')) b.disabled = !on;

  const pct = st?.battery_percent ?? -1;
  $('fleet-battery').textContent = st ? (pct >= 0 ? `${pct}% (${fmt(st.battery_voltage, 1)}V)` : '모름') : '-';
  const bar = $('fleet-battery-bar');
  bar.style.width = `${Math.max(0, pct)}%`;
  bar.className = pct >= 0 && pct < 20 ? 'low' : pct >= 0 && pct < 45 ? 'mid' : '';
  let mode = '-';
  if (st) {
    if (!st.connected) mode = '😥 제어기가 대답 안 함';
    else if (st.mode === 'walking') mode = `🚶 ${WALK_TEXT[st.walk] || '걷는 중'}`;
    else if (st.mode === 'motion') mode = `🎬 ${st.playing_motion}번 모션`;
    else mode = '🧍 쉬는 중';
    if (st.mapping) mode += ' · 🗺️ 지도 그리는 중';
    if (st.simulated) mode += ' · 🎮 가상';
  }
  $('fleet-mode').textContent = mode;
  $('fleet-pose').textContent = st
    ? `${fmt(st.x)}, ${fmt(st.y)} m, ${Math.round((st.yaw * 180) / Math.PI)}° ${st.pose_frame === 'map' ? '(지도)' : '(걸음 수로 셈)'}`
    : '-';
  $('fleet-steps').textContent = st ? `${st.steps}걸음 · ${st.torque ? '💪 힘줌' : '😴 힘뺌'}` : '-';
  $('fleet-message').textContent = st?.message || (on ? '' : r.state === 'off' ? '연결을 누르면 로봇과 이야기를 시작해요.' : '');
  const mapping = !!st?.mapping;
  const mb = $('fleet-mapping');
  mb.textContent = mapping ? '⏹ 지도 그리기 끝' : '▶ 지도 그리기 시작';
  mb.classList.toggle('on-air', mapping);
  $('fleet-maps').textContent = st?.maps?.length ? `로봇에 저장된 지도: ${st.maps.join(', ')}` : '';
  renderNav(st);
  renderWalkCal(st);
  renderServos(st);
  if (!on) $('fleet-map-empty').innerHTML = '로봇을 <b>연결</b>하면 지도와 자리가 보여요.';
  else if (!fleet.map) {
    $('fleet-map-empty').innerHTML = st?.mapping ? '지도를 만드는 중이에요… 로봇을 조금 걸려 보세요.'
      : '아직 지도가 없어요. 오른쪽 <b>▶ 지도 그리기 시작</b> 을 누르고 로봇을 걸려 보세요.<br>(파란 화살표가 로봇, 빨간 점이 라이다가 본 벽이에요)';
  } else $('fleet-map-empty').innerHTML = '';
}

function renderNav(st) {
  const pill = $('fleet-nav-state');
  const nav = !!st?.navigating;
  pill.className = `pill ${nav ? 'on' : 'off'}`;
  pill.textContent = !st ? '-' : nav ? (st.nav_map ? `켜짐 · ${st.nav_map}` : '켜짐 · 그리는 지도') : '꺼짐';
  let goal = '';
  if (st?.goal_state) {
    goal = GOAL_TEXT[st.goal_state] || st.goal_state;
    if (st.goal_state === 'moving' && st.goal_distance >= 0) goal += ` · 남은 거리 ${st.goal_distance.toFixed(2)}m`;
    goal += ` (목표 ${fmt(st.goal_x)}, ${fmt(st.goal_y)})`;
  }
  $('fleet-goal-state').textContent = goal || (nav ? '지도를 눌러 목표점을 정해 주세요.' : '길찾기가 꺼져 있어요. 지도 그리기를 시작하거나 저장한 지도로 켜 주세요.');
  const sel = $('fleet-nav-map');
  const names = st?.maps || [];
  const want = sel.value || st?.nav_map || names[names.length - 1] || '';
  if (sel.dataset.names !== names.join('\n')) {
    sel.dataset.names = names.join('\n');
    sel.innerHTML = names.length ? '' : '<option value="">(저장한 지도가 없어요)</option>';
    for (const n of names) {
      const o = document.createElement('option');
      o.value = n;
      o.textContent = `🗺️ ${n}`;
      sel.append(o);
    }
    if (names.includes(want)) sel.value = want;
  }
  const on = selected()?.state === 'on';
  $('fleet-goal-mode').disabled = !on || !nav;
  $('fleet-goal-cancel').disabled = !on || st?.goal_state !== 'moving';
  $('fleet-pose-mode').disabled = !on || !nav;
  $('fleet-nav-start').disabled = !on || !names.length;
  $('fleet-nav-stop').disabled = !on || !nav;
  $('fleet-goal-mode').classList.toggle('armed', fleet.mode === 'goal');
  $('fleet-pose-mode').classList.toggle('armed', fleet.mode === 'pose');
}

/** The walk calibration box: current setting of the chosen walk, and the measurement. */
function renderWalkCal(st) {
  const walk = $('walk-cal-walk').value;
  const w = st?.walks?.find((x) => x.walk === walk);
  $('walk-cal-current').textContent = w
    ? `지금 설정: 모션 ${w.motion}번, 한 번에 앞뒤 ${(w.dx * 100).toFixed(1)}cm · 옆 ${(w.dy * 100).toFixed(1)}cm · ${w.turn.toFixed(1)}° · ${w.seconds.toFixed(2)}초`
    : '';
  if (w && $('walk-cal-motion').value === '') fillWalkInputs(w);
  const cal = fleet.walkCal;
  const running = !!st?.calibrating;
  $('walk-cal-run').disabled = selected()?.state !== 'on' || running;
  $('walk-cal-run').textContent = running ? '걷는 중…' : '▶ 걸어 보기';
  if (cal?.running && st && !running && cal.seen) finishWalkCal(st);
  if (cal?.running && running) cal.seen = true;
  showWalkResult();
}

/** One decimal, without "-0.0" for a tiny negative. @param {number} v */
const fixed1 = (v) => (Math.abs(v) < 0.05 ? 0 : v).toFixed(1);

function fillWalkInputs(w) {
  if (!w) return;
  $('walk-cal-motion').value = String(w.motion);
  $('walk-cal-seconds').value = w.seconds.toFixed(2);
}

function startWalkCal(st) {
  const walk = $('walk-cal-walk').value;
  const count = Math.max(1, Math.min(50, Math.trunc(Number($('walk-cal-count').value) || 5)));
  fleet.walkCal = { walk, count, start: { x: st.x, y: st.y, yaw: st.yaw, frame: st.pose_frame }, turn: 0, lastYaw: st.yaw, running: true, seen: false };
  $('walk-cal-steps').value = String(count);
  for (const id of ['walk-cal-dx', 'walk-cal-dy', 'walk-cal-turn']) $(id).value = '';
  $('walk-cal-result').textContent = '';
}

/** After the walk: what the robot's map pose says it did (when a map is running). */
function finishWalkCal(st) {
  const cal = fleet.walkCal;
  cal.running = false;
  if (st.measured_seconds > 0) $('walk-cal-seconds').value = st.measured_seconds.toFixed(2);
  if (cal.start.frame === 'map' && st.pose_frame === 'map') {
    const dx = st.x - cal.start.x;
    const dy = st.y - cal.start.y;
    const c = Math.cos(cal.start.yaw);
    const s2 = Math.sin(cal.start.yaw);
    $('walk-cal-dx').value = fixed1((dx * c + dy * s2) * 100);
    $('walk-cal-dy').value = fixed1((-dx * s2 + dy * c) * 100);
    $('walk-cal-turn').value = fixed1((cal.turn * 180) / Math.PI);
    toast('라이다로 잰 값을 채웠어요. 줄자로 잰 값이 있으면 고쳐 주세요.');
  } else {
    toast('다 걸었어요. 움직인 거리와 각도를 줄자·각도기로 재서 적어 주세요. (지도를 켜고 하면 라이다가 재 줘요)');
  }
  showWalkResult();
}

/** Per-step values from the totals typed in. @returns {{ dx: number, dy: number, turn: number } | null} */
function perStep() {
  const n = Number($('walk-cal-steps').value);
  const vals = ['walk-cal-dx', 'walk-cal-dy', 'walk-cal-turn'].map((id) => $(id).value.trim());
  if (!(n >= 1) || vals.every((v) => v === '')) return null;
  const [dx, dy, turn] = vals.map((v) => Number(v || 0));
  if (![dx, dy, turn].every(Number.isFinite)) return null;
  return { dx: dx / 100 / n, dy: dy / 100 / n, turn: turn / n };
}

function showWalkResult() {
  const p = perStep();
  $('walk-cal-result').textContent = p
    ? `한 걸음에 앞뒤 ${(p.dx * 100).toFixed(2)}cm · 옆 ${(p.dy * 100).toFixed(2)}cm · ${p.turn.toFixed(2)}° 로 저장해요.`
    : '';
  $('walk-cal-save').disabled = selected()?.state !== 'on' || !p;
}

function renderServos(st) {
  const body = $('fleet-servos');
  body.innerHTML = '';
  const servos = st?.servos || [];
  let online = 0;
  let problems = 0;
  for (const s of servos) {
    const tr = document.createElement('tr');
    tr.classList.toggle('off', !s.online);
    if (s.online) online += 1;
    if (s.problems?.length) problems += 1;
    const cells = s.online
      ? [s.id, `${fmt(s.angle, 1)}°`, `${fmt(s.voltage, 1)}V`, `${s.heat_percent}%`, s.problems?.length ? `${s.mood} ${s.problem_texts.join(', ')}` : `${s.mood} ${s.strong ? '힘줌' : '힘뺌'}`]
      : [s.id, '-', '-', '-', '대답 없음'];
    cells.forEach((text, i) => {
      const td = document.createElement('td');
      td.textContent = String(text);
      if (i === 3 && s.online) td.className = s.heat_percent >= 85 ? 'bad' : s.heat_percent >= 70 ? 'warn' : '';
      if (i === 4 && (s.problems?.length || !s.online)) td.className = 'bad';
      tr.append(td);
    });
    body.append(tr);
  }
  $('fleet-servo-summary').textContent = servos.length ? `${online}/${servos.length} 대답${problems ? ` · ⚠️ ${problems}개 문제` : ''}` : '';
}

/* ---------- events from the main process ---------- */

function onFleet({ id, kind, data }) {
  if (kind === 'robots') {
    loadRobots();
    return;
  }
  const r = fleet.robots.find((x) => x.id === id);
  if (kind === 'conn' && r) {
    r.state = data.state;
    r.error = data.error;
    if (data.state !== 'on') fleet.status.delete(id);
    renderList();
    if (id === fleet.selected) {
      if (data.state !== 'on') stopDriving();
      renderDetail();
    }
  } else if (kind === 'status') {
    const old = fleet.status.get(id);
    fleet.status.set(id, data);
    const cal = fleet.walkCal;
    if (id === fleet.selected && cal?.running) {
      cal.turn += Math.atan2(Math.sin(data.yaw - cal.lastYaw), Math.cos(data.yaw - cal.lastYaw));
      cal.lastYaw = data.yaw;
    }
    // a plan can come a moment before the status says "moving"
    if (id === fleet.selected && data.goal_state !== 'moving' && fleet.plan.length && Date.now() - fleet.planAt > 1500) {
      fleet.plan = [];
      fleet.dirty = true;
    }
    trail(id, data, old);
    if (id === fleet.selected) {
      renderDetail();
      fleet.dirty = true;
    }
    if (!old || old.battery_percent !== data.battery_percent) renderList();
  } else if (kind === 'reply' && id === fleet.selected) {
    $('fleet-message').textContent = data;
  } else if (kind === 'map' && id === fleet.selected) {
    setMap(data);
  } else if (kind === 'plan' && id === fleet.selected) {
    fleet.plan = data;
    fleet.planAt = Date.now();
    fleet.dirty = true;
  } else if (kind === 'scan' && id === fleet.selected) {
    fleet.scan = data;
    fleet.dirty = true;
  }
}

function trail(id, st, old) {
  let list = fleet.trails.get(id);
  // a new frame (odom -> map once SLAM starts) or a reset: start the trail again
  if (!list || !old || old.pose_frame !== st.pose_frame || st.steps < old.steps) {
    list = [];
    fleet.trails.set(id, list);
  }
  const last = list[list.length - 1];
  if (!last || Math.hypot(last[0] - st.x, last[1] - st.y) > 0.02) list.push([st.x, st.y]);
  if (list.length > TRAIL_MAX) list.splice(0, list.length - TRAIL_MAX);
}

function setMap(m) {
  if (!m.width || !m.height) return;
  const canvas = document.createElement('canvas');
  canvas.width = m.width;
  canvas.height = m.height;
  const ctx = canvas.getContext('2d');
  ctx.putImageData(new ImageData(G.gridToRgba(m.width, m.height, m.data), m.width, m.height), 0, 0);
  const first = !fleet.map;
  fleet.map = { ...m, data: null, image: canvas };
  if (first && !fleet.view.fitted) fit();
  renderDetail();
  fleet.dirty = true;
}

/* ---------- map drawing ---------- */

const canvas = $('fleet-canvas');
const ctx = canvas.getContext('2d');

function size() {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  return { w, h, dpr };
}

const toScreen = (x, y, w, h) => [w / 2 + (x - fleet.view.cx) * fleet.view.scale, h / 2 - (y - fleet.view.cy) * fleet.view.scale];

function fit() {
  const { w, h } = size();
  const m = fleet.map;
  if (m && w && h) {
    const mw = m.width * m.resolution;
    const mh = m.height * m.resolution;
    fleet.view.scale = Math.max(10, Math.min(400, 0.9 * Math.min(w / mw, h / mh)));
    fleet.view.cx = m.origin.x + mw / 2;
    fleet.view.cy = m.origin.y + mh / 2;
    fleet.view.fitted = true;
  } else {
    const st = fleet.status.get(fleet.selected);
    fleet.view.cx = st?.x || 0;
    fleet.view.cy = st?.y || 0;
    fleet.view.scale = 80;
  }
  fleet.dirty = true;
}

function drawGrid(w, h) {
  const s = fleet.view.scale;
  const step = s > 40 ? 1 : s > 8 ? 5 : 10;
  ctx.strokeStyle = '#d9e0ec';
  ctx.lineWidth = 1;
  ctx.beginPath();
  const [x0, y1] = [fleet.view.cx - w / 2 / s, fleet.view.cy + h / 2 / s];
  for (let x = Math.floor(x0 / step) * step; x < x0 + w / s; x += step) {
    const [sx] = toScreen(x, 0, w, h);
    ctx.moveTo(Math.round(sx) + 0.5, 0);
    ctx.lineTo(Math.round(sx) + 0.5, h);
  }
  for (let y = Math.floor((y1 - h / s) / step) * step; y < y1; y += step) {
    const [, sy] = toScreen(0, y, w, h);
    ctx.moveTo(0, Math.round(sy) + 0.5);
    ctx.lineTo(w, Math.round(sy) + 0.5);
  }
  ctx.stroke();
  // origin cross
  const [ox, oy] = toScreen(0, 0, w, h);
  ctx.strokeStyle = '#9aa6bd';
  ctx.beginPath();
  ctx.moveTo(ox - 8, oy); ctx.lineTo(ox + 8, oy);
  ctx.moveTo(ox, oy - 8); ctx.lineTo(ox, oy + 8);
  ctx.stroke();
  $('fleet-scale').textContent = `칸 하나 = ${step}m`;
}

function drawRobot(st, color, w, h) {
  const [x, y] = toScreen(st.x, st.y, w, h);
  const r = Math.max(9, Math.min(22, 0.12 * fleet.view.scale));
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-st.yaw);
  ctx.fillStyle = color;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(r * 1.4, 0);
  ctx.lineTo(-r * 0.8, r * 0.85);
  ctx.lineTo(-r * 0.4, 0);
  ctx.lineTo(-r * 0.8, -r * 0.85);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function draw() {
  requestAnimationFrame(draw);
  if (!fleet.active || !fleet.dirty) return;
  fleet.dirty = false;
  const { w, h, dpr } = size();
  if (!w || !h) return;
  const st = fleet.status.get(fleet.selected);
  if (st && $('fleet-follow').checked) {
    // keep the robot inside the middle 60% of the screen
    const s = fleet.view.scale;
    const mx = (w * 0.3) / s;
    const my = (h * 0.3) / s;
    fleet.view.cx = Math.max(st.x - mx, Math.min(st.x + mx, fleet.view.cx));
    fleet.view.cy = Math.max(st.y - my, Math.min(st.y + my, fleet.view.cy));
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#eef2f8';
  ctx.fillRect(0, 0, w, h);
  const m = fleet.map;
  if (m) {
    const [left, top] = toScreen(m.origin.x, m.origin.y + m.height * m.resolution, w, h);
    const size2 = m.resolution * fleet.view.scale;
    ctx.imageSmoothingEnabled = size2 < 2;
    ctx.drawImage(m.image, left, top, m.width * size2, m.height * size2);
  }
  drawGrid(w, h);
  if (!st) return;
  const color = colorOf(fleet.selected);
  const list = fleet.trails.get(fleet.selected);
  if ($('fleet-show-trail').checked && list?.length > 1) {
    ctx.strokeStyle = `${color}99`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    list.forEach(([x, y], i) => {
      const [sx, sy] = toScreen(x, y, w, h);
      if (i) ctx.lineTo(sx, sy);
      else ctx.moveTo(sx, sy);
    });
    ctx.stroke();
  }
  if ($('fleet-show-scan').checked && fleet.scan) {
    ctx.fillStyle = '#dc2626';
    for (const [x, y] of G.scanToWorld(fleet.scan, st, 1)) {
      const [sx, sy] = toScreen(x, y, w, h);
      ctx.fillRect(sx - 1.5, sy - 1.5, 3, 3);
    }
  }
  if (fleet.plan.length > 1) {
    ctx.strokeStyle = '#1f9d55';
    ctx.lineWidth = 3;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    fleet.plan.forEach(([x, y], i) => {
      const [sx, sy] = toScreen(x, y, w, h);
      if (i) ctx.lineTo(sx, sy);
      else ctx.moveTo(sx, sy);
    });
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (st.navigating && (st.goal_state === 'moving' || st.goal_state === 'reached')) drawMarker(st.goal_x, st.goal_y, st.goal_yaw, '#1f9d55', w, h, '🎯');
  drawRobot(st, color, w, h);
  if (fleet.aim) drawMarker(fleet.aim.x, fleet.aim.y, fleet.aim.yaw, fleet.mode === 'pose' ? '#7c3aed' : '#d97706', w, h);
}

function drawMarker(x, y, yaw, color, w, h, label = '') {
  const [sx, sy] = toScreen(x, y, w, h);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = `${color}33`;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(sx, sy, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  if (Number.isFinite(yaw)) {
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + 28 * Math.cos(yaw), sy - 28 * Math.sin(yaw));
    ctx.stroke();
  }
  if (label) {
    ctx.font = '16px sans-serif';
    ctx.fillText(label, sx + 10, sy - 12);
  }
  ctx.restore();
}

function setMode(mode) {
  fleet.mode = mode;
  fleet.aim = null;
  for (const b of document.querySelectorAll('[data-map-mode]')) b.classList.toggle('active', b.dataset.mapMode === mode);
  canvas.classList.toggle('aim', mode !== 'view');
  const hint = $('fleet-map-hint');
  hint.classList.toggle('hidden', mode === 'view');
  hint.textContent = mode === 'goal' ? '🎯 갈 곳을 누르세요 (누른 채 끌면 도착해서 볼 방향) · Esc 취소'
    : mode === 'pose' ? '📍 로봇이 지금 있는 곳을 누르고, 로봇이 보는 쪽으로 끌어 주세요 · Esc 취소' : '';
  if (selected()) renderNav(fleet.status.get(fleet.selected));
  fleet.dirty = true;
}

function screenToWorld(e) {
  const rect = canvas.getBoundingClientRect();
  return [fleet.view.cx + (e.clientX - rect.left - rect.width / 2) / fleet.view.scale,
    fleet.view.cy - (e.clientY - rect.top - rect.height / 2) / fleet.view.scale];
}

/** Click (or press and drag for the heading) in goal / pose mode. */
async function pick(mode, x, y, yaw) {
  const r = selected();
  const st = fleet.status.get(r?.id);
  setMode('view');
  if (!r || !st) return;
  if (!Number.isFinite(yaw)) yaw = mode === 'goal' ? Math.atan2(y - st.y, x - st.x) : st.yaw;
  announce(await call(mode === 'goal' ? 'fleetGoto' : 'fleetSetPose', r.id, x, y, yaw));
}

function setupMapInput() {
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (fleet.mode !== 'view') {
      const [x, y] = screenToWorld(e);
      fleet.aim = { x, y, yaw: NaN, sx: e.clientX, sy: e.clientY };
      canvas.setPointerCapture(e.pointerId);
      fleet.dirty = true;
      return;
    }
    drag = { x: e.clientX, y: e.clientY, cx: fleet.view.cx, cy: fleet.view.cy };
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add('dragging');
  });
  canvas.addEventListener('pointermove', (e) => {
    if (fleet.aim) {
      const far = Math.hypot(e.clientX - fleet.aim.sx, e.clientY - fleet.aim.sy) > 8;
      fleet.aim.yaw = far ? Math.atan2(-(e.clientY - fleet.aim.sy), e.clientX - fleet.aim.sx) : NaN;
      fleet.dirty = true;
      return;
    }
    if (!drag) return;
    fleet.view.cx = drag.cx - (e.clientX - drag.x) / fleet.view.scale;
    fleet.view.cy = drag.cy + (e.clientY - drag.y) / fleet.view.scale;
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4) $('fleet-follow').checked = false;
    fleet.dirty = true;
  });
  const end = () => {
    drag = null;
    canvas.classList.remove('dragging');
  };
  canvas.addEventListener('pointerup', (e) => {
    if (fleet.aim) {
      const { x, y, yaw } = fleet.aim;
      pick(fleet.mode, x, y, yaw);
      return;
    }
    end(e);
  });
  canvas.addEventListener('pointercancel', () => {
    fleet.aim = null;
    end();
  });
  for (const b of document.querySelectorAll('[data-map-mode]')) {
    b.addEventListener('click', () => {
      const want = b.dataset.mapMode;
      const st = fleet.status.get(fleet.selected);
      if (want !== 'view' && !st?.navigating) {
        toast('길찾기가 꺼져 있어요. 지도 그리기를 시작하거나 저장한 지도로 길찾기를 켜 주세요.', true);
        return;
      }
      setMode(want);
    });
  }
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left - rect.width / 2;
    const py = e.clientY - rect.top - rect.height / 2;
    const before = [fleet.view.cx + px / fleet.view.scale, fleet.view.cy - py / fleet.view.scale];
    fleet.view.scale = Math.max(5, Math.min(600, fleet.view.scale * Math.exp(-e.deltaY * 0.0015)));
    fleet.view.cx = before[0] - px / fleet.view.scale;
    fleet.view.cy = before[1] + py / fleet.view.scale;
    fleet.dirty = true;
  }, { passive: false });
  new ResizeObserver(() => { fleet.dirty = true; }).observe(canvas);
  for (const id of ['fleet-follow', 'fleet-show-scan', 'fleet-show-trail']) $(id).addEventListener('change', () => { fleet.dirty = true; });
  $('fleet-fit').addEventListener('click', fit);
}

/* ---------- walking ---------- */

function sendDrive() {
  const r = selected();
  if (!r || r.state !== 'on' || !fleet.driving) return;
  const [vx, vy, wz] = DRIVE[fleet.driving];
  api.call('fleetDrive', r.id, vx, vy, wz).catch(() => stopDriving());
}

function startDriving(walk) {
  if (fleet.driving === walk) return;
  const r = selected();
  if (!r || r.state !== 'on') return;
  fleet.driving = walk;
  if (fleet.status.get(r.id)?.goal_state === 'moving') api.call('fleetCancelGoal', r.id).catch(() => undefined);
  for (const b of document.querySelectorAll('[data-drive]')) b.classList.toggle('pressed', b.dataset.drive === walk);
  clearInterval(fleet.driveTimer);
  sendDrive();
  // hovis_node stops after 0.6 s without a command, so letting go (or losing the window) stops the robot
  fleet.driveTimer = setInterval(sendDrive, 200);
}

function stopDriving() {
  if (!fleet.driving) return;
  fleet.driving = null;
  clearInterval(fleet.driveTimer);
  for (const b of document.querySelectorAll('[data-drive]')) b.classList.remove('pressed');
  const r = selected();
  if (r?.state === 'on') api.call('fleetDrive', r.id, 0, 0, 0).catch(() => undefined);
}

function setupDriving() {
  for (const b of document.querySelectorAll('[data-drive]')) {
    b.addEventListener('pointerdown', (e) => {
      b.setPointerCapture(e.pointerId);
      startDriving(b.dataset.drive);
    });
    b.addEventListener('pointerup', stopDriving);
    b.addEventListener('pointercancel', stopDriving);
    b.addEventListener('lostpointercapture', stopDriving);
  }
  const typing = (e) => ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target?.tagName);
  window.addEventListener('keydown', (e) => {
    if (!fleet.active || typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === 'escape' && fleet.mode !== 'view') {
      setMode('view');
      return;
    }
    if (key === ' ') {
      e.preventDefault();
      emergencyStop();
    } else if (KEYS[key]) {
      e.preventDefault();
      startDriving(KEYS[key]);
    }
  });
  window.addEventListener('keyup', (e) => {
    if (KEYS[e.key.toLowerCase()] === fleet.driving) stopDriving();
  });
  window.addEventListener('blur', stopDriving);
}

async function emergencyStop() {
  stopDriving();
  const r = selected();
  if (r?.state === 'on') {
    const a = await call('fleetStop', r.id);
    if (a) toast(a.message || '멈췄어요.');
  }
}

/* ---------- buttons ---------- */

function announce(a) {
  if (!a) return;
  toast(a.message || (a.ok ? '했어요.' : '하지 못했어요.'), !a.ok);
}

async function mapPng() {
  const m = fleet.map;
  if (!m) return toast('아직 그린 지도가 없어요.', true);
  const name = $('fleet-map-name').value.trim() || `${selected()?.name || 'hovis'} 지도`;
  const r = await call('saveMapImage', m.image.toDataURL('image/png'), name);
  if (r) toast(`지도 그림을 저장했어요: ${r.file}`);
}

function setupButtons() {
  $('fleet-add-toggle').addEventListener('click', () => $('fleet-add').classList.toggle('hidden'));
  $('fleet-add').addEventListener('submit', async (e) => {
    e.preventDefault();
    const robot = await call('fleetAdd', {
      name: $('fleet-add-name').value, model: $('fleet-add-model').value, address: $('fleet-add-address').value,
    });
    if (!robot) return;
    $('fleet-add-name').value = '';
    $('fleet-add-address').value = '';
    $('fleet-add').classList.add('hidden');
    await loadRobots();
    select(robot.id);
    await call('fleetConnect', robot.id);
  });
  $('fleet-connect').addEventListener('click', async () => {
    const r = selected();
    if (!r) return;
    if (r.state === 'off') {
      const a = await call('fleetConnect', r.id);
      if (a && a.state !== 'on') toast(errorText({ code: 'ros_unreachable' }), true);
    } else await call('fleetDisconnect', r.id);
  });
  const withRobot = (fn) => async () => {
    const r = selected();
    if (r) announce(await fn(r.id));
  };
  $('fleet-stop').addEventListener('click', emergencyStop);
  $('fleet-mapping').addEventListener('click', withRobot((id) => {
    const on = !fleet.status.get(id)?.mapping;
    if (!on && !window.confirm('지도 그리기를 끝낼까요? 로봇에 저장하지 않은 지도는 사라져요.')) return null;
    return call('fleetMapping', id, on);
  }));
  $('fleet-reset-pose').addEventListener('click', withRobot((id) => call('fleetResetPose', id)));
  $('fleet-save-map').addEventListener('click', withRobot((id) => call('fleetSaveMap', id, $('fleet-map-name').value.trim())));
  $('fleet-save-png').addEventListener('click', mapPng);
  $('fleet-goal-mode').addEventListener('click', () => setMode(fleet.mode === 'goal' ? 'view' : 'goal'));
  $('fleet-pose-mode').addEventListener('click', () => setMode(fleet.mode === 'pose' ? 'view' : 'pose'));
  $('fleet-goal-cancel').addEventListener('click', withRobot((id) => call('fleetCancelGoal', id)));
  $('fleet-nav-start').addEventListener('click', withRobot((id) => {
    const name = $('fleet-nav-map').value;
    if (!name) return null;
    if (fleet.status.get(id)?.mapping && !window.confirm('지도 그리기를 끝내고 저장한 지도로 길찾기를 켤까요? 저장하지 않은 지도는 사라져요.')) return null;
    return call('fleetNavigation', id, name);
  }));
  $('fleet-nav-stop').addEventListener('click', withRobot((id) => call('fleetNavigation', id, '')));

  $('walk-cal-walk').addEventListener('change', () => {
    const st = fleet.status.get(fleet.selected);
    fillWalkInputs(st?.walks?.find((x) => x.walk === $('walk-cal-walk').value));
    renderWalkCal(st);
  });
  $('walk-cal-run').addEventListener('click', withRobot(async (id) => {
    const st = fleet.status.get(id);
    if (!st) return null;
    const walk = $('walk-cal-walk').value;
    fillWalkInputs(st.walks?.find((x) => x.walk === walk));
    startWalkCal(st);
    const a = await call('fleetWalkSteps', id, walk, Number($('walk-cal-count').value));
    if (!a?.ok) fleet.walkCal = null;
    return a;
  }));
  for (const inputId of ['walk-cal-dx', 'walk-cal-dy', 'walk-cal-turn', 'walk-cal-steps']) $(inputId).addEventListener('input', showWalkResult);
  $('walk-cal-save').addEventListener('click', withRobot((id) => {
    const p = perStep();
    if (!p) return null;
    const walk = $('walk-cal-walk').value;
    const setting = { walk, motion: Number($('walk-cal-motion').value), seconds: Number($('walk-cal-seconds').value), ...p };
    const text = `${WALK_LABEL[walk]}: 모션 ${setting.motion}번, 한 걸음 앞뒤 ${(p.dx * 100).toFixed(2)}cm · 옆 ${(p.dy * 100).toFixed(2)}cm · ${p.turn.toFixed(2)}° · ${setting.seconds}초`;
    if (!window.confirm(`이렇게 로봇에 저장할까요?\n${text}`)) return null;
    return call('fleetSetWalk', id, setting);
  }));
  const motionNo = () => Number($('fleet-motion-no').value);
  $('fleet-motion-play').addEventListener('click', withRobot((id) => call('fleetMotion', id, motionNo(), false)));
  $('fleet-motion-ready').addEventListener('click', withRobot((id) => call('fleetMotion', id, motionNo(), true)));
  $('fleet-motion-stop').addEventListener('click', withRobot((id) => call('fleetMotion', id, -1, false)));
  $('fleet-torque-on').addEventListener('click', withRobot((id) => call('fleetTorque', id, true)));
  $('fleet-torque-off').addEventListener('click', withRobot((id) => {
    if (!window.confirm('힘을 빼면 서 있는 로봇은 넘어져요. 로봇을 손으로 받쳤나요?')) return null;
    return call('fleetTorque', id, false);
  }));
}

export function setupFleetTab() {
  api.on('fleet', onFleet);
  on('tab', (name) => {
    fleet.active = name === 'fleet';
    if (!fleet.active) stopDriving();
    api.call('fleetWatch', fleet.active ? fleet.selected : null).catch(() => undefined);
    fleet.dirty = true;
  });
  setupMapInput();
  setupDriving();
  setupButtons();
  loadRobots().catch((e) => toast(errorText(e), true));
  requestAnimationFrame(draw);
  window.__fleet = fleet;
}
