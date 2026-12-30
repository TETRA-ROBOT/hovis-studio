// The Studio area: robot choice, pose editing, motion timeline, playback, connection to the DRC-005T.
// The header, the tabs and the other areas are in shell.js; main.js puts everything together.
import { Viewer, rawToDeg, degToRaw, initPoseRaw } from './viewer.js';
import { toast as bubble, confirmBox, forgetTyped, isModalOpen, takesSpace } from './common/ui.js';
import { errorText as commonErrorText, onLanguage, t } from './common/i18n.js';
import { pickText, tr, translatePage } from './tr.js';
import { setupBlocks } from './blocks.js';
import { setupRobotTab } from './robot-tab.js';
import { setupBuildTab } from './build-tab.js';
import { setupFleetTab } from './fleet-tab.js';
import { setupCalibTab } from './calib-tab.js';

const api = window.studio;
const T = globalThis.HovisTimeline;
const $ = (id) => document.getElementById(id);

translatePage([$('area-studio'), $('studio-tools'), document.querySelector('.conn-row.studio'), $('update-dialog')]);

export const state = {
  robots: [],
  robot: null,
  pose: [],          // raw positions indexed by motor ID
  motions: [],       // { name, file, motion, dirty, own, blank }, all for the present robot; own: there is work of the user in it; blank: just made, nobody has put anything into it
  active: -1,
  frame: -1,         // selected frame
  selectedJoint: -1,
  connection: null,
  live: false,
  playing: null,     // { motion, resolve, raf, onlyShow }
  running: false,    // a block program
  stored: new Set(), // 'motion', 'task': what the robot does from its own memory. The app cannot see the end, so it stands here until somebody stops it
};

export const viewer = new Viewer($('viewer'));
viewer.onPick = (joint) => selectJoint(joint);

export function toast(text, bad = false) {
  bubble(text, bad ? 'error' : 'info');
}

/** @param {{ robot: string, extra: number[], missing: number[], count: number }} info see core/robot-match.js */
function wrongRobotText({ robot, extra, missing, count }) {
  const chosen = state.robot ? robotName(state.robot) : '';
  const what = robot
    ? tr('연결된 로봇은 {robot} 같아요. 그런데 "{chosen}" 모델을 골라서 멈췄어요. 위쪽 로봇 목록에서 맞는 모델을 골라 주세요.', { robot: tr(robot), chosen })
    : tr('연결된 로봇은 "{chosen}" 모델이 아닌 것 같아요 (서보 {n}개가 대답했고, {ids}번은 이 모델에 없어요). 위쪽 로봇 목록에서 맞는 모델을 골라 주세요.', { chosen, n: count, ids: extra.join(', ') });
  return extra.length ? what : `${what} ${tr('맞게 골랐다면 대답 없는 {ids}번 서보의 선을 확인해 주세요.', { ids: missing.join(', ') })}`;
}

export function errorText(err) {
  const code = err?.code;
  if (code === 'not_connected') return tr('먼저 로봇을 연결해 주세요.');
  if (code === 'wrong_robot') return wrongRobotText(err.info);
  if (code === 'busy') return tr('로봇이 다른 일을 하고 있어요. 잠시 뒤에 다시 해 주세요.');
  if (code === 'port_busy') return commonErrorText({ ...err, code: 'busy' }); // another program has the port
  if (code === 'not_bootloader') return tr('로봇이 다운로드 모드로 들어가지 않았어요. 전원과 케이블, 통신 속도를 확인해 주세요.');
  if (code === 'no_reply') return tr('로봇이 중간에 대답을 멈췄어요. 케이블을 확인하고 다시 해 주세요.');
  if (code === 'no_room') return tr('모션이 너무 많거나 길어서 로봇 메모리에 다 들어가지 않아요.');
  if (code === 'bad_address') return tr('로봇 주소를 다시 확인해 주세요. 예: 192.168.0.10:9090');
  if (code === 'ros_not_connected') return tr('먼저 관제 로봇을 연결해 주세요.');
  if (code === 'ros_unreachable') return tr('로봇 컴퓨터에 연결할 수 없어요. 주소와 Wi-Fi, 그리고 hovis.launch.py 가 켜져 있는지 확인해 주세요.');
  if (code === 'ros_timeout') return tr('로봇이 대답하지 않아요. 로봇 컴퓨터에서 hovis_node 가 돌고 있는지 확인해 주세요.');
  if (code === 'ros_service_failed') return tr('로봇이 그 일을 하지 못했어요. herkulex_buddy 를 최신으로 빌드했는지 확인해 주세요. ({message})', { message: err?.message || '' });
  if (code === 'bad_motion') return tr('모션 번호는 0 ~ 127 이에요.');
  if (code === 'bad_walk') return tr('걷기 설정을 확인해 주세요. 모션 번호는 -1 ~ 127, 시간은 0 보다 커야 해요.');
  if (code === 'bad_count') return tr('걸음 수는 1 ~ 50 이에요.');
  if (code === 'bad_pose') return tr('지도에서 자리를 다시 눌러 주세요.');
  return commonErrorText(err); // ports, virtual mode, preview: the same words as in the playground
}

/** Says what went wrong. Without a robot the place to connect one opens, too (main.js). @param {any} err */
export function showError(err) {
  toast(errorText(err), true);
  if (err?.code === 'not_connected') emit('need-robot');
}

/* ---------- robot ---------- */

function motorIds() {
  return state.robot ? state.robot.motors.map((m, i) => i).filter((i) => i < state.robot.motorCount) : [];
}

/** Servo ID of an axis: the robot file says (HOVIS Lite 19축 머리 없음 puts axis 18 on servo 19). */
function servoId(axis) {
  const id = state.robot?.motors[axis]?.id;
  return Number.isInteger(id) && id >= 0 ? id : axis;
}

/** The joint's name in the chosen language; DR-SIM robots only have short names like RA.Up. */
export function jointLabel(axis) {
  const m = state.robot?.motors[axis];
  const link = state.robot?.kit?.links.find((l) => l.joint && l.joint.id === m?.id);
  return pickText(link?.joint.label) || m?.nickName || tr('관절 {n}', { n: axis });
}

/** Kits carry both languages, the few DR-SIM robots are in the dictionary. */
export const robotName = (r) => pickText(r.kit?.name ?? r.names) || tr(r.name);

export function homePose() {
  if (!state.robot) return [];
  // DR-SIM's starting pose: every joint at the robot file's initAngle (HOVIS Lite: arms down).
  return state.robot.motors.map((m) => initPoseRaw(m));
}

async function loadRobots(selectId) {
  state.robots = await api.call('listRobots');
  renderRobotList();
  const want = selectId || localStorage.getItem('robot') || state.robots.find((r) => r.family === 'hovis' && !r.missing)?.id || state.robots[0]?.id;
  if (want && state.robots.some((r) => r.id === want && !r.missing)) await selectRobot(want);
}

function renderRobotList() {
  const sel = $('robot-select');
  sel.innerHTML = '';
  const groups = [
    ['hovis', tr('HOVIS (DR-SIM 3D 모델)')],
    ['kit', tr('가상 로봇 (설치 없이 바로)')],
  ];
  for (const [family, label] of groups) {
    const list = state.robots.filter((r) => r.family === family);
    if (!list.length) continue;
    const g = document.createElement('optgroup');
    g.label = label;
    for (const r of list) {
      const o = document.createElement('option');
      o.value = r.id;
      o.textContent = robotName(r);
      if (r.missing) {
        o.disabled = true;
        o.title = tr(r.hint || '');
      }
      g.append(o);
    }
    sel.append(g);
  }
  // HOVIS Lite and Fighter need DR-SIM's 3D files; without them the virtual kits still work.
  const hovisCount = state.robots.filter((r) => r.family === 'hovis' && !r.missing).length;
  $('drsim-folder').classList.toggle('attention', hovisCount === 0);
  $('drsim-folder').title = hovisCount ? tr('HOVIS 로봇 모델은 DR-SIM 폴더에서 읽어요')
    : tr('HOVIS Lite·Fighter 3D 모델은 휴림에이텍 로봇사업부의 무료 프로그램 DR-SIM 안에 있어요. 설치한 폴더를 골라 주세요.');
  if (state.robot) sel.value = state.robot.id;
}

async function pickFolder() {
  const r = await api.call('addDrsimFolder');
  if (r.added) toast(tr('DR-SIM 폴더 {n}개를 찾았어요.', { n: r.added }));
  else toast(tr('그 폴더에서 DR-SIM 로봇 파일을 찾지 못했어요. Robot 폴더와 00.dat 같은 파일이 있는 곳을 골라 주세요.'), true);
  await loadRobots();
}

/** Poses of a kit's demo, so the camera fits the whole movement. */
function demoPoses(robot) {
  const frames = robot?.kit?.demo?.frames || [];
  let pose = robot ? robot.motors.map((m) => m.center) : [];
  return frames.map((f) => {
    pose = pose.slice();
    for (const [id, deg] of Object.entries(f.deg || {})) pose[Number(id)] = degToRaw(robot.motors[Number(id)], Number(deg));
    return pose;
  });
}

/** Motions for robots with another number of joints. They come back with such a robot: nothing the user made is dropped. */
const shelf = new Map(); // joints -> motions
const shelved = () => [...shelf.values()].flat();
/** A motion that is away with its robot, not gone. @param {string} key */
export const awayMotion = (key) => shelved().find((item) => item.key === key);

function takeMotionsFor(axes) {
  for (const item of state.motions) if (item.motion.axes !== axes) shelf.set(item.motion.axes, [...(shelf.get(item.motion.axes) ?? []), item]);
  state.motions = [...state.motions.filter((m) => m.motion.axes === axes), ...(shelf.get(axes) ?? [])];
  shelf.delete(axes);
}

export async function selectRobot(id) {
  stopMoving(); // the old motion does not fit the new robot
  state.robot = await api.call('loadRobot', id);
  localStorage.setItem('robot', id);
  $('robot-select').value = id;
  viewer.setRobot(state.robot);
  state.pose = homePose();
  viewer.setPose(state.pose);
  viewer.frame(demoPoses(state.robot));
  takeMotionsFor(state.robot.motorCount);
  state.active = state.motions.length ? 0 : -1;
  state.frame = -1;
  if (state.active < 0) newMotion();
  renderJoints();
  renderMotions();
  renderFrames();
  emit('robot');
}

/* ---------- pose & joints ---------- */

const listeners = new Map();
export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, []);
  listeners.get(event).push(fn);
}
export function emit(event, payload) {
  for (const fn of listeners.get(event) || []) fn(payload);
}

/** Sends a pose to the robot when "진짜 로봇도 같이" is on. @param {number[]} raw per axis @param {number} ms time to get there @param {boolean} [stop] the 3D robot was stopped here */
export async function sendPose(raw, ms, stop = false) {
  if (!state.live || !state.connection || !state.robot?.canDownload) return;
  await api.call('livePose', motorIds().map((i) => ({ id: servoId(i), position: Math.max(0, Math.min(1023, raw[i])) })), ms, stop);
}

let liveTimer = null;
/** @param {number[]} raw @param {{ ms?: number, fromPlayback?: boolean, fromRobot?: boolean }} [opts] fromPlayback: what was playing stops here; fromRobot: the robot is there already, nothing is sent */
export function setPose(raw, opts = {}) {
  state.pose = raw.slice();
  viewer.setPose(state.pose);
  updateJointInputs();
  clearTimeout(liveTimer); // an older pose must not arrive after this one
  if (opts.fromRobot) return;
  const send = () => sendPose(state.pose, opts.ms ?? 200, opts.fromPlayback).catch(showError);
  if (opts.fromPlayback) send();
  else liveTimer = setTimeout(send, 60);
}

function renderJoints() {
  const list = $('joint-list');
  list.innerHTML = '';
  if (!state.robot) return;
  let lastGroup = null;
  for (const id of motorIds()) {
    const m = state.robot.motors[id];
    const group = m.nickName.split('.')[0] || '';
    if (state.robot.family === 'hovis' && group !== lastGroup && m.nickName.includes('.')) {
      const g = document.createElement('div');
      g.className = 'group-title';
      g.textContent = { RA: tr('오른팔'), LA: tr('왼팔'), RL: tr('오른다리'), LL: tr('왼다리'), R: tr('오른다리'), L: tr('왼다리'), RF: tr('오른발'), LF: tr('왼발') }[group] || group;
      list.append(g);
    }
    lastGroup = group;
    const lo = m.limitDown || m.limitUp ? Math.min(m.limitDown, m.limitUp) : -150;
    const hi = m.limitDown || m.limitUp ? Math.max(m.limitDown, m.limitUp) : 150;
    const row = document.createElement('div');
    row.className = 'joint';
    row.dataset.id = String(id);
    row.innerHTML = `<span class="id">${id}</span><span class="name"></span>
      <input type="range" min="${lo}" max="${hi}" step="0.5"><input type="number" step="1">`;
    const name = row.querySelector('.name');
    name.textContent = jointLabel(id);
    name.title = jointLabel(id);
    const [range, num] = row.querySelectorAll('input');
    const apply = (deg) => {
      const pose = state.pose.slice();
      pose[id] = degToRaw(m, Math.max(lo, Math.min(hi, deg)));
      setPose(pose);
    };
    range.addEventListener('input', () => apply(Number(range.value)));
    num.addEventListener('change', () => {
      if (num.value.trim()) apply(Number(num.value));
      else num.value = rawToDeg(m, state.pose[id]).toFixed(1); // emptied is not 0°
    });
    row.addEventListener('pointerdown', () => selectJoint(id, false));
    list.append(row);
  }
  updateJointInputs();
}

function updateJointInputs() {
  if (!state.robot) return;
  for (const row of $('joint-list').querySelectorAll('.joint')) {
    const id = Number(row.dataset.id);
    const deg = rawToDeg(state.robot.motors[id], state.pose[id]);
    const [range, num] = row.querySelectorAll('input');
    range.value = String(deg); // also the one with the focus: an arrow key goes on from here
    if (document.activeElement !== num) num.value = deg.toFixed(1);
  }
}

function selectJoint(id, scroll = true) {
  state.selectedJoint = id;
  viewer.highlight(id);
  for (const row of $('joint-list').querySelectorAll('.joint')) {
    const on = Number(row.dataset.id) === id;
    row.classList.toggle('selected', on);
    if (on && scroll) row.scrollIntoView({ block: 'nearest' });
  }
}

function mirrorPose() {
  if (!state.robot) return;
  const pose = state.pose.slice();
  for (const id of motorIds()) {
    const m = state.robot.motors[id];
    const name = m.nickName || '';
    const right = /^R/.test(name) || /오른/.test(name);
    if (!right || m.mirror < 0 || m.mirror >= state.robot.motorCount) continue;
    const other = state.robot.motors[m.mirror];
    pose[m.mirror] = 2 * other.center - (pose[id] - m.center + other.center);
  }
  setPose(pose);
  toast(tr('오른쪽 관절을 왼쪽에 거울처럼 복사했어요.'));
}

/* ---------- motions ---------- */

export function activeMotion() {
  return state.motions[state.active]?.motion || null;
}

/** A motion block knows its motion by this: names change, and other robots bring other lists. */
const newKey = () => `m${Math.random().toString(36).slice(2, 12)}`;

/** Adds a ready-made motion to the list and selects it. @param {string} name @param {any} motion @param {{ own?: boolean }} [o] own: the user made it (a kit's demo can be had again) */
export function addMotion(name, motion, { own = false } = {}) {
  state.motions.push({ key: newKey(), name, file: '', motion, dirty: true, own });
  state.active = state.motions.length - 1;
  state.frame = -1; // the robot stands in another pose: a card that looked chosen would be overwritten with it
  renderMotions();
  renderFrames();
  emit('motions');
}

function newMotion() {
  if (!state.robot) return;
  const n = state.robot.motorCount;
  const motion = {
    name: '', axes: n, kind: 2, header: new Array(41).fill(0), trailer: [70, 69],
    sourceFrames: 1, frames: [{ flag: 1, positions: state.pose.slice(0, n), time: 1000, delay: 0, extra: new Array(30).fill(0) }],
  };
  state.motions.push({ key: newKey(), name: tr('새 모션 {n}', { n: state.motions.length + 1 }), file: '', motion, dirty: true, own: false, blank: true });
  state.active = state.motions.length - 1;
  state.frame = 0;
  renderMotions();
  renderFrames();
  emit('motions');
}

async function openMotions() {
  const files = await api.call('openMotion');
  let skipped = 0;
  for (const f of files) {
    if (state.robot && f.motion.axes !== state.robot.motorCount) {
      skipped += 1;
      continue;
    }
    state.motions.push({ key: newKey(), name: f.motion.name, file: f.file, motion: f.motion, dirty: false });
    state.active = state.motions.length - 1;
  }
  if (skipped) toast(tr('관절 수가 지금 로봇({axes}축)과 다른 모션 {n}개는 열지 않았어요.', { axes: state.robot?.motorCount, n: skipped }), true);
  state.frame = -1;
  renderMotions();
  renderFrames();
  emit('motions');
  stopPlayback();
  scrubTo(0);
}

async function saveMotion(as) {
  const item = state.motions[state.active];
  if (!item) return;
  item.motion.name = item.name;
  const r = await api.call('saveMotion', item.motion, as ? undefined : item.file || undefined);
  if (!r) return;
  Object.assign(item, { file: r.file, name: r.name, dirty: false, blank: false });
  renderMotions();
  emit('motions');
  toast(tr('저장했어요.'));
}

function markDirty() {
  const item = state.motions[state.active];
  if (item) Object.assign(item, { dirty: true, own: true, blank: false });
  renderMotions();
}

const isUnsaved = (item) => item.dirty && item.own;
/** Work that is nowhere but here would be gone: then browsers, and the app's window (main.js), ask first. */
window.addEventListener('beforeunload', (e) => {
  if ([...state.motions, ...shelved()].some(isUnsaved)) e.preventDefault();
});

/** Opens a motion of the list. @param {number} i */
export function showMotion(i) {
  state.active = i;
  state.frame = -1;
  stopPlayback();
  renderMotions();
  renderFrames();
  scrubTo(0);
}

function renderMotions() {
  const list = $('motion-list');
  list.innerHTML = '';
  state.motions.forEach((item, i) => {
    const li = document.createElement('li');
    li.classList.toggle('active', i === state.active);
    li.innerHTML = `<span class="grow"></span>${item.dirty ? '<span class="dirty">●</span>' : ''}`;
    if (item.dirty) li.lastChild.title = tr('저장 안 함');
    li.firstChild.textContent = item.name;
    li.addEventListener('click', () => showMotion(i));
    list.append(li);
  });
  $('motion-name').value = state.motions[state.active]?.name || '';
  const away = shelved().filter((item) => item.own || item.file).length;
  $('motion-shelf').textContent = away ? tr('관절 수가 다른 로봇의 모션 {n}개는 그 로봇을 고르면 다시 나와요.', { n: away }) : '';
}

/* ---------- frames ---------- */

function renderFrames() {
  const host = $('frames');
  host.innerHTML = '';
  const m = activeMotion();
  if (!m) return;
  if (!m.frames.length) {
    host.innerHTML = '<span class="hint"></span>';
    host.firstChild.textContent = tr('관절을 움직인 다음 "➕ 지금 자세 추가" 를 누르세요.');
  }
  m.frames.forEach((f, i) => {
    const el = document.createElement('div');
    el.className = 'frame';
    el.classList.toggle('selected', i === state.frame);
    el.innerHTML = `<span class="no">${i + 1}</span>
      <label>${tr('시간')} <input type="number" min="0" max="10000" step="10" value="${f.time}"></label>
      <label>${tr('쉼')} <input type="number" min="-5000" max="10000" step="10" value="${f.delay}"></label>`;
    const [time, delay] = el.querySelectorAll('input');
    time.title = tr('이 자세까지 가는 시간 (ms)');
    delay.title = tr('다음 프레임까지 더 기다리는 시간 (ms, 음수면 겹쳐서 시작)');
    const edit = (box, field, least) => box.addEventListener('change', () => {
      if (box.value.trim()) {
        f[field] = Math.max(least, Number(box.value));
        markDirty();
        updateTime();
      }
      box.value = String(f[field]); // emptied is not 0
    });
    edit(time, 'time', 0);
    edit(delay, 'delay', -5000);
    el.addEventListener('click', (e) => {
      // Into a number: a pose on its way into this card stays, and what plays goes on, so times can be tuned while watching.
      if (e.target.tagName === 'INPUT' && (i === state.frame || state.playing)) return;
      selectFrame(i);
    });
    host.append(el);
  });
  updateTime();
}

function selectFrame(i) {
  const m = activeMotion();
  if (!m || !m.frames[i]) return;
  stopPlayback();
  state.frame = i;
  const pose = state.pose.slice();
  m.frames[i].positions.forEach((p, k) => { pose[k] = p; });
  setPose(pose, { ms: 600 });
  for (const [k, el] of [...$('frames').children].entries()) el.classList.toggle('selected', k === i);
  const t = T.frameStart(m.frames, i) + m.frames[i].time;
  $('scrub').value = String(Math.round((t / Math.max(1, T.duration(m.frames))) * 1000));
  updateTime(t);
}

function addFrame() {
  const m = activeMotion();
  if (!m) return;
  const frame = { flag: 1, positions: state.pose.slice(0, m.axes), time: 500, delay: 0, extra: new Array(30).fill(0) };
  const at = state.frame >= 0 ? state.frame + 1 : m.frames.length;
  m.frames.splice(at, 0, frame);
  state.frame = at;
  markDirty();
  renderFrames();
  emit('motions');
}

function updateFrame() {
  const m = activeMotion();
  if (!m || state.frame < 0) return toast(tr('먼저 아래에서 프레임을 골라 주세요.'));
  m.frames[state.frame].positions = state.pose.slice(0, m.axes);
  markDirty();
  toast(tr('{n}번 프레임에 저장했어요.', { n: state.frame + 1 }));
}

function copyFrame() {
  const m = activeMotion();
  if (!m || state.frame < 0) return toast(tr('먼저 아래에서 프레임을 골라 주세요.'));
  const f = m.frames[state.frame];
  m.frames.splice(state.frame + 1, 0, { ...f, positions: f.positions.slice(), extra: (f.extra || []).slice() });
  state.frame += 1;
  markDirty();
  renderFrames();
}

function deleteFrame() {
  const m = activeMotion();
  if (!m || state.frame < 0) return toast(tr('먼저 아래에서 프레임을 골라 주세요.'));
  m.frames.splice(state.frame, 1);
  state.frame = Math.min(state.frame, m.frames.length - 1);
  markDirty();
  renderFrames();
  selectFrame(state.frame); // the robot shows the card that is chosen now, or saving would put the deleted pose into it
}

/* ---------- playback ---------- */

function updateTime(t) {
  const m = activeMotion();
  const total = m ? T.duration(m.frames) : 0;
  const now = Math.min(total, t ?? (Number($('scrub').value) / 1000) * total);
  $('time-label').textContent = tr('{now} / {total}초', { now: (now / 1000).toFixed(2), total: (total / 1000).toFixed(2) });
}

function scrubTo(t) {
  const m = activeMotion();
  if (!m) return;
  const start = m.frames[0]?.positions || state.pose;
  const pose = state.pose.slice();
  T.poseAt(m.frames, t, start).forEach((p, k) => { pose[k] = p; });
  viewer.setPose(pose);
  state.pose = pose;
  updateJointInputs();
  const playing = T.frameAt(m.frames, t);
  for (const [k, el] of [...$('frames').children].entries()) el.classList.toggle('playing', k === playing && !!state.playing);
  updateTime(t);
}

/**
 * Plays a motion on the 3D robot, and on the real one when it moves along.
 * @param {any} motion @param {{ loop?: boolean, onlyShow?: boolean }} [opts] onlyShow: the robot plays it by itself, this is the picture of it
 */
export function playMotion(motion, opts = {}) {
  stopPlayback();
  clearTimeout(liveTimer); // a pose still on its way out would cut the first frame short
  return new Promise((resolve) => {
    let start = performance.now();
    const startPose = state.pose.slice();
    let sent = -1;
    state.playing = { motion, resolve, raf: 0, onlyShow: opts.onlyShow };
    const tick = () => {
      if (!state.playing || state.playing.motion !== motion) return resolve();
      const total = T.duration(motion.frames); // each time: times are tuned while a loop plays
      let t = performance.now() - start;
      if (opts.loop && total > 0 && t >= total) {
        start += t - (t % total);
        t %= total;
      }
      const pose = state.pose.slice();
      T.poseAt(motion.frames, t, motion.frames.length ? startPose.slice(0, motion.axes) : startPose).forEach((p, k) => { pose[k] = p; });
      viewer.setPose(pose);
      state.pose = pose;
      const idx = T.frameAt(motion.frames, t);
      if (idx !== sent && idx >= 0 && !opts.onlyShow && state.live && state.connection && state.robot?.canDownload) {
        sent = idx;
        const f = motion.frames[idx];
        api.call('livePose', f.positions.map((position, i) => ({ id: servoId(i), position: Math.min(1023, position) })), f.time).catch(() => undefined);
      }
      if (motion === activeMotion()) {
        $('scrub').value = String(Math.round((t / Math.max(1, total)) * 1000));
        for (const [k, el] of [...$('frames').children].entries()) el.classList.toggle('playing', k === idx);
        updateTime(t);
      }
      if (!opts.loop && t >= total) {
        state.playing = null;
        updateJointInputs();
        for (const el of $('frames').children) el.classList.remove('playing');
        emit('played', motion);
        return resolve();
      }
      state.playing.raf = requestAnimationFrame(tick);
    };
    tick();
  });
}

export function stopPlayback() {
  if (!state.playing) return;
  cancelAnimationFrame(state.playing.raf);
  const { resolve: done, onlyShow } = state.playing;
  state.playing = null;
  setPose(state.pose, { fromPlayback: true, fromRobot: onlyShow }); // the robot has the whole way to the next pose already: it stops here, too
  for (const el of $('frames').children) el.classList.remove('playing');
  done?.();
}

/**
 * Stops a motion and a block program: for the space bar, for leaving the Studio, and before another robot comes.
 * @param {boolean} [asked] somebody wants the robot to stop: then what it plays from its own memory ends, too
 */
export function stopMoving(asked = false) {
  stopPlayback();
  emit('stop', asked);
}

/* ---------- connection ---------- */

/** Reads where the real robot's joints are (torque off, pose it by hand, then read), like DR-SIM's pose capture. */
async function readRobotPose(done = tr('로봇 자세를 읽었어요 (관절 {n}개). "지금 자세 추가"로 모션에 넣을 수 있어요.', { n: motorIds().length })) {
  if (!state.robot) return false;
  if (!state.connection) {
    showError({ code: 'not_connected' });
    return false;
  }
  const axes = motorIds();
  try {
    const got = await api.call('readPose', axes.map(servoId));
    const pose = state.pose.slice();
    const missing = [];
    axes.forEach((axis, k) => {
      if (got[k] === null || got[k] === undefined) missing.push(jointLabel(axis));
      else pose[axis] = got[k];
    });
    if (missing.length === axes.length) {
      toast(tr('로봇 서보가 대답하지 않았어요. 로봇 전원이 켜져 있는지, 통신 속도가 맞는지 확인해 주세요.'), true);
      return false;
    }
    setPose(pose, { fromRobot: true });
    if (missing.length) toast(tr('관절 {n}개를 읽었어요. 대답 없는 관절: {names}', { n: axes.length - missing.length, names: missing.join(', ') }), true);
    else toast(done);
    return true;
  } catch (e) {
    showError(e);
    return false;
  }
}

let following = 0;
/** Rejects when another robot is connected than the chosen one. For what is about to be put into it. */
export async function checkRobot() {
  await api.call('checkRobot', motorIds().map(servoId));
}

/**
 * "진짜 로봇도 같이": before the real robot moves along, the 3D robot takes its pose. Otherwise the first touch of
 * a slider would send every joint to where the 3D robot happens to stand. Stays off when the robot cannot be read.
 */
export async function followRobot() {
  const box = $('live-toggle');
  const turn = following += 1;
  state.live = false;
  if (box.checked && state.connection && !state.connection.virtual && state.robot?.canDownload) {
    const ok = await readRobotPose(tr('3D 로봇을 진짜 로봇과 같은 자세로 맞췄어요. 이제 같이 움직여요.'));
    if (turn !== following) return; // switched, connected or changed again meanwhile
    if (!ok) box.checked = false;
  }
  state.live = box.checked;
}

/** Finds the port the robot answers on and connects there. */
async function findRobot() {
  const buttons = [$('find-btn'), $('teach-find')];
  for (const b of buttons) b.disabled = true;
  toast(tr('로봇을 찾는 중이에요… 포트마다 잠깐씩 확인해요.'));
  try {
    const r = await api.call('findRobot');
    await refreshPorts();
    if (r?.path) {
      $('port-select').value = r.path;
      $('baud-select').value = String(r.baud);
      toast(tr('{port} ({baud}) 에서 로봇을 찾아 연결했어요.', { port: r.path, baud: r.baud }));
    } else if (r?.skipped?.length) {
      toast(`${tr('로봇을 찾지 못했어요.')} ${t('shell.take.skipped', { ports: r.skipped.join(', ') })}`, true);
    } else {
      toast(tr('로봇을 찾지 못했어요. USB 케이블, 로봇 전원 스위치, 그리고 DR-SIM 같은 다른 프로그램이 포트를 쓰고 있지 않은지 확인해 주세요.'), true);
    }
  } catch (e) {
    showError(e);
  } finally {
    for (const b of buttons) b.disabled = false;
  }
}

export async function refreshPorts() {
  const sel = $('port-select');
  const keep = sel.value;
  const ports = await api.call('listPorts').catch(() => []);
  sel.innerHTML = '<option value="virtual"></option>';
  sel.firstChild.textContent = tr('🧪 가상 로봇 (연결 연습)');
  for (const p of ports) {
    const o = document.createElement('option');
    o.value = p.path;
    o.textContent = p.owner && p.owner !== 'studio' ? `${p.label} · ${t(`area.${p.owner === 'playground' ? 'play' : p.owner}`)}` : p.label;
    sel.append(o);
  }
  if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
  else if (ports[0]) sel.value = ports[0].path;
}

function showConnection(c) {
  state.connection = c;
  const pill = $('conn-state');
  pill.className = `pill ${c ? 'on' : 'off'}`;
  pill.textContent = !c ? tr('연결 안 됨') : c.virtual ? tr('가상 로봇 연결됨') : tr('{port} 연결됨', { port: c.path });
  $('connect-btn').textContent = c ? tr('연결 끊기') : tr('연결');
  emit('connection', c);
}

async function toggleConnection() {
  const port = $('port-select').value;
  const connect = () => api.call('connect', port, Number($('baud-select').value));
  try {
    if (state.connection) return await api.call('disconnect');
    try {
      return await connect();
    } catch (e) {
      // The playground has the cable: ask, take it over, try once more.
      if (e.code !== 'port_in_use' || !(await confirmBox(t('shell.take.fromPlay'), { emoji: '🔌' }))) throw e;
      await window.ports.call('free', port);
      return await connect();
    }
  } catch (e) {
    showError(e);
    return null;
  }
}

/* ---------- wiring ---------- */

const STUDIO_TABS = ['build', 'motion', 'blocks', 'robot', 'calib'];
const TABS = [...STUDIO_TABS, 'joints', 'fleet'];

/** Shows one screen of the 3D areas, or none (null) when another area is on. The shell decides which. @param {string | null} name */
export function showTab(name) {
  for (const tab of TABS) $(`tab-${tab}`).classList.toggle('hidden', tab !== name);
  $('area-studio').dataset.tab = name ?? '';
  if (!STUDIO_TABS.includes(name)) stopMoving(); // out of sight. What the robot does by itself goes on: the space bar ends that everywhere
  emit('tab', name);
  if (name) setTimeout(() => viewer.resize(), 0);
}

$('robot-select').addEventListener('change', (e) => selectRobot(e.target.value));
$('drsim-folder').addEventListener('click', () => pickFolder().catch(showError));
$('view-front').addEventListener('click', () => viewer.view('front'));
$('view-side').addEventListener('click', () => viewer.view('side'));
$('view-back').addEventListener('click', () => viewer.view('back'));
$('view-top').addEventListener('click', () => viewer.view('top'));
$('live-toggle').addEventListener('change', (e) => {
  if (e.target.checked && !state.connection) toast(tr('로봇을 연결하면 3D 로봇과 같이 움직여요.'));
  followRobot();
});
on('robot', followRobot);
let followed = null; // the port of the robot that was asked for its pose
on('connection', (c) => {
  if ((c?.path ?? null) === followed) return;
  followed = c?.path ?? null;
  followRobot();
});
$('pose-home').addEventListener('click', () => setPose(homePose(), { ms: 800 }));
$('pose-mirror').addEventListener('click', mirrorPose);
$('pose-read').addEventListener('click', () => readRobotPose());
$('find-btn').addEventListener('click', findRobot);
$('teach-find').addEventListener('click', findRobot);
$('teach-free').addEventListener('click', () => api.call('torque', false)
  .then(() => toast(tr('힘을 뺐어요. 이제 손으로 자세를 잡아 주세요.'))).catch(showError));
$('teach-hold').addEventListener('click', () => api.call('torque', true)
  .then(() => toast(tr('힘을 줬어요. 로봇이 지금 자세를 잡고 있어요.'))).then(followRobot).catch(showError));
$('teach-read').addEventListener('click', async () => {
  if ((await readRobotPose()) && $('teach-auto').checked) addFrame();
});
on('connection', (c) => {
  $('teach-conn').textContent = !c ? '' : `✅ ${c.virtual ? tr('가상 로봇 연결됨') : tr('{port} 연결됨', { port: c.path })}`;
});
$('motion-new').addEventListener('click', newMotion);
$('motion-open').addEventListener('click', () => openMotions().catch(showError));
$('motion-save').addEventListener('click', () => saveMotion(false).catch(showError));
$('motion-save-as').addEventListener('click', () => saveMotion(true).catch(showError));
$('motion-name').addEventListener('change', (e) => {
  const item = state.motions[state.active];
  if (!item) return;
  item.name = e.target.value.trim() || item.name;
  markDirty();
  emit('motions');
});
$('frame-add').addEventListener('click', addFrame);
$('frame-update').addEventListener('click', updateFrame);
$('frame-copy').addEventListener('click', copyFrame);
$('frame-delete').addEventListener('click', deleteFrame);
$('play-btn').addEventListener('click', () => {
  const m = activeMotion();
  if (!m?.frames.length) return;
  stopMoving(); // a block program, too: one thing at a time
  playMotion(m, { loop: $('loop-toggle').checked });
});
$('pause-btn').addEventListener('click', () => stopMoving(true));
let stopPress = false; // this press of the space bar was a stop: however long it lasts, it must not press the button that has the focus
document.addEventListener('keydown', (e) => { // the space bar means stop, as in every area
  if (e.code !== 'Space') return;
  if (!e.repeat) stopPress = Boolean(state.playing || state.running || state.stored.size) && !takesSpace() && !isModalOpen();
  if (!stopPress) return;
  e.preventDefault();
  if (e.repeat) return;
  forgetTyped();
  stopMoving(true);
  updateJointInputs(); // the emptied box, too
}, true);
// A clicked button would keep the space bar for itself, and start again what has just ended.
for (const id of ['play-btn', 'prog-run', 'build-demo', 'play-motion', 'play-ready', 'task-run']) $(id).addEventListener('click', (e) => { if (e.detail) e.currentTarget.blur(); });
$('scrub').addEventListener('input', () => {
  stopPlayback();
  const m = activeMotion();
  if (m) scrubTo((Number($('scrub').value) / 1000) * T.duration(m.frames));
});
$('connect-btn').addEventListener('click', toggleConnection);
$('port-select').addEventListener('focus', refreshPorts);
api.on('connection', showConnection);

setupBlocks();
setupRobotTab();
setupBuildTab();
setupFleetTab();
setupCalibTab();
refreshPorts();
api.call('connection').then((c) => { if (c) showConnection(c); }, () => undefined); // still there after the page was reloaded
loadRobots().catch(showError);
function refresh() {
  renderMotions();
  renderFrames();
  emit('motions');
}
onLanguage(() => {
  renderRobotList();
  renderJoints();
  selectJoint(state.selectedJoint, false);
  refresh();
  refreshPorts();
  showConnection(state.connection);
});
/** Handles for the walk-through scripts (main/screenshot.js); main.js adds setTab. */
window.__studio = { state, addMotion, selectRobot, selectFrame, playMotion, viewer, newMotion, addFrame, setPose, refresh };
