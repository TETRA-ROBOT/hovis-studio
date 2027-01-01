// "관절 조절": shows any robot that has a definition file and moves its joints. Everything about the
// robot (joints, limits, servos, poses, what is still unverified) comes from the file; there is no robot name here.
// Without a connection only the picture moves. Connected, the black mark is where the robot says it
// is, the green handle where it should go.
import { h, toast, confirmBox, forgetTyped, isModalOpen, takesSpace } from '../common/ui.js';
import { t, language, errorText, onLanguage } from '../common/i18n.js';
import { sound } from '../common/sound.js';
import { pick } from '../words.js';
import { RobotView } from './robot-view.js';

const $ = (id) => document.getElementById(id);
const call = (method, ...args) => window.robots.call(method, ...args);
const say = (text) => pick(text, language());
const round = (v, digits = 1) => Number(v).toFixed(digits).replace(/^-(0(\.0+)?)$/, '$1');

/** Degrees per second. A joint that has far to go gets more time, so speed means the same everywhere. */
const SPEEDS = { slow: 30, normal: 75, fast: 150 };
const SEND_EVERY_MS = 90;
/** Two servos on one joint that differ by more than this pull against each other. */
const PAIR_WARN_DEG = 4;

const s = {
  list: [],
  id: localStorage.getItem('jointRobot'),
  robot: null,       // { def, shape, meshes, unverified }
  link: null,        // { id, kind: 'virtual' | 'ros', address }
  status: null,      // the robot's last RobotStatus
  now: {},           // joint -> degrees, where it is
  goal: {},          // joint -> degrees, where it should go
  speed: 'normal',
  selected: null,
  busy: false,
  active: false,
  follows: false,    // after connecting and after Stop the goal is where the robot is, until somebody moves it
};
/** @type {{ onChange: () => void, onMoved: () => void }} */
let hooks = { onChange() {}, onMoved() {} };
/** @type {RobotView} */
let view;
/** joint name -> the elements of its row that follow the robot */
const rows = new Map();
let pending = null;
let sendTimer = null;
let glide = 0;

const joints = () => s.robot?.def.joints ?? [];
const jointOf = (name) => joints().find((j) => j.name === name);
const labelOf = (j) => say(j.label) || j.name;
const relaxed = () => Boolean(s.link && s.status && !s.status.torque);
export const connection = () => s.link;

/* ---------- robots ---------- */

async function loadList() {
  s.list = await call('list');
}

async function choose(id) {
  if (s.link || s.busy) await call('disconnect').catch(() => undefined); // also a connection that is still on its way
  try {
    s.robot = await call('load', id);
  } catch (e) {
    toast(errorText(e), 'error');
    return;
  }
  s.id = id;
  localStorage.setItem('jointRobot', id);
  // 0° for every joint that can be there; a joint that cannot starts at its nearest angle.
  s.now = Object.fromEntries(joints().map((j) => [j.name, Math.min(j.limit[1], Math.max(j.limit[0], 0))]));
  s.goal = { ...s.now };
  s.status = null;
  s.selected = null;
  cancelAnimationFrame(glide);
  view.setRobot(s.robot);
  view.setAngles(s.now);
  view.frame((s.robot.def.poses ?? []).map((p) => p.deg));
  render();
  await rejoin();
}

async function addFolder() {
  const added = await attempt(() => call('addFolder'));
  if (!added) return; // cancelled
  await loadList();
  const n = added.robots.length;
  toast(n ? t('robots.added', { n }) : t('robots.addedNone'), n ? 'ok' : 'warn');
  render();
  if (s.list.some((r) => r.id === s.id && r.folder === added.path)) await choose(s.id); // the user's own copy took the place of the robot on the screen
}

/** Takes a folder of the user off the list, and every robot that came with it. */
async function removeFolder(folder) {
  const gone = s.list.filter((r) => r.folder === folder);
  if (!(await confirmBox(t('robots.removeAsk', { n: gone.length, folder }), { emoji: '📁' }))) return;
  if (!(await attempt(() => call('removeFolder', folder)))) return;
  await loadList();
  if (gone.some((r) => r.id === s.id)) await choose(toShow().id); // it was on the screen. The app may have one of that name itself
  else render();
}

/** The robot that was shown last, or else the first one. */
function toShow() {
  const good = s.list.filter((r) => !r.error);
  return good.find((r) => r.id === s.id) ?? good[0];
}

/* ---------- moving ---------- */

async function attempt(action) {
  try {
    return await action();
  } catch (e) {
    if (e?.code === 'over_limit' && Array.isArray(e.info)) refuse(e.info[0]);
    else toast(errorText(e), 'error');
    return null;
  }
}

function refuse({ joint, value, min, max }) {
  const j = jointOf(joint);
  toast(t('robots.over', { joint: j ? labelOf(j) : joint, min, max, value: round(value) }), 'warn', '🛑');
  sound('boop');
}

/** First target outside its limits, or null. The robot service checks again before anything is sent. */
function overLimit(targets) {
  for (const [name, value] of Object.entries(targets)) {
    const j = jointOf(name);
    if (!j) continue;
    if (!Number.isFinite(value) || value < j.limit[0] || value > j.limit[1]) return { joint: name, value, min: j.limit[0], max: j.limit[1] };
  }
  return null;
}

/** Time for the longest way to go at the chosen speed. */
const secondsFor = (targets, least) => Math.max(least, ...Object.entries(targets)
  .map(([name, deg]) => Math.abs(deg - (s.now[name] ?? 0)) / SPEEDS[s.speed]));

/** Moves joints. @param {Record<string, number>} targets degrees @param {{ least?: number }} [o] shortest time in seconds */
async function move(targets, { least = 0.5 } = {}) {
  const over = overLimit(targets);
  if (over) {
    refuse(over);
    follow();
    return false;
  }
  s.follows = false;
  s.goal = { ...s.goal, ...targets };
  follow();
  if (!s.link) {
    preview(secondsFor(targets, least));
    return true;
  }
  const answer = await attempt(() => call('move', targets, secondsFor(targets, least)));
  if (answer?.ok) {
    hooks.onMoved();
    return true;
  }
  if (answer) toast(answer.message, 'warn');
  s.goal = { ...s.now };
  follow();
  return false;
}

/** While a slider is dragged: the newest value goes out every 90 ms, not every pixel. */
function drag(name, deg) {
  pending = { ...pending, [name]: deg };
  s.follows = false;
  s.goal = { ...s.goal, [name]: deg };
  follow(name);
  if (sendTimer) return;
  const flush = () => {
    sendTimer = null;
    if (!pending) return;
    const targets = pending;
    pending = null;
    move(targets, { least: 0.15 });
    sendTimer = setTimeout(flush, SEND_EVERY_MS);
  };
  flush();
}

/** No robot connected: the picture glides there by itself. */
function preview(seconds) {
  cancelAnimationFrame(glide);
  const from = { ...s.now };
  const to = { ...s.goal };
  const start = performance.now();
  const step = () => {
    const k = Math.min(1, (performance.now() - start) / (seconds * 1000));
    const e = k * k * (3 - 2 * k);
    for (const name of Object.keys(to)) s.now[name] = from[name] + (to[name] - from[name]) * e;
    follow();
    if (k < 1) glide = requestAnimationFrame(step);
  };
  step();
}

async function stop() {
  pending = null;
  s.follows = true; // what the robot says from now on is where it should stay
  cancelAnimationFrame(glide);
  sound('boop');
  if (s.link) {
    const answer = await attempt(() => call('stop'));
    if (answer) toast(answer.message, answer.ok ? 'info' : 'warn', '⏹');
  }
  s.goal = { ...s.now };
  follow();
}

async function torque(on) {
  if (!on && s.link?.kind === 'ros' && !(await confirmBox(t('robots.relaxAsk'), { danger: true }))) return;
  const answer = await attempt(() => call('torque', on));
  if (answer) toast(answer.message, answer.ok ? 'info' : 'warn', on ? '💪' : '😴');
}

/* ---------- connection ---------- */

async function connect(options) {
  s.busy = true;
  render();
  await attempt(() => call('connect', { id: s.id, ...options }));
  s.busy = false;
  render();
}

function onRobot(event) {
  if (event.type === 'connection') {
    const lost = s.link && !event.connection && event.reason && event.reason !== 'disconnected';
    // The preview may be open in two tabs: the other one can have connected another robot.
    if (event.connection && !s.robot) s.id = event.connection.id; // shown when the screen comes up
    s.link = event.connection?.id === s.id ? event.connection : null;
    s.status = null;
    s.follows = true;
    s.goal = { ...s.now };
    pending = null;
    cancelAnimationFrame(glide);
    if (lost) toast(t('robots.state.lost'), 'error', '🔌');
    if (s.robot) render();
    hooks.onChange();
  } else if (!s.link || !s.robot) {
    // of a robot that is not on this screen
  } else if (event.type === 'joints') {
    s.now = { ...s.now, ...event.deg };
    if (relaxed() || s.follows) s.goal = { ...s.now };
    follow();
  } else if (event.type === 'status') {
    const before = s.status;
    s.status = event.status;
    if (!before && event.status.robot && event.status.robot !== s.id) {
      toast(t('robots.link.wrong', { name: event.status.name || event.status.robot }), 'error');
      call('disconnect').catch(() => undefined);
      return;
    }
    if (before?.torque !== event.status.torque) render();
    else renderLive();
  }
}

/* ---------- drawing ---------- */

/** Everything that follows the robot many times a second, without building anything new. */
function follow(dragging) {
  for (const [name, row] of rows) {
    const j = jointOf(name);
    const [min, max] = j.limit;
    const goal = s.goal[name] ?? 0;
    row.mark.style.setProperty('--at', String(((s.now[name] ?? 0) - min) / (max - min)));
    if (name !== dragging) row.range.value = String(goal); // also with the focus: an arrow key goes on from here
    row.range.setAttribute('aria-valuetext', `${round(goal)}°`);
    if (document.activeElement !== row.number) row.number.value = round(goal);
  }
  view.setAngles({ ...s.now });
  view.setTarget({ ...s.goal });
  renderDetail();
}

function render() {
  renderPanel();
  follow();
  renderLive();
  renderStage();
}

function renderStage() {
  const state = $('joints-state');
  state.className = `pill ${s.link ? 'on' : 'off'}`;
  state.textContent = s.link ? t(`robots.state.${s.link.kind}`, { address: s.link.address }) : t('robots.state.preview');
  $('joints-views').replaceChildren(...['front', 'side', 'back', 'top'].map((name) => h('button', { class: 'btn small ghost', onclick: () => view.view(name) }, t(`robots.view.${name}`))));
}

function robotCard(r) {
  const on = r.id === s.id;
  const card = h('button', { class: `robot-card ${on ? 'active' : ''} ${r.error ? 'broken' : ''}`, dataset: { robot: r.id }, 'aria-pressed': String(on),
    title: r.error ? r.error : say(r.summary), onclick: () => { if (r.error) toast(`${t('robots.broken')}: ${r.error}`, 'error'); else if (!on) { sound('click'); choose(r.id); } } },
  h('span', { class: 'robot-icon', 'aria-hidden': 'true' }, r.icon || '🤖'),
  h('b', {}, say(r.name) || r.id),
  h('span', {}, r.error ? t('robots.broken') : t('robots.count', { joints: r.joints, servos: r.servos })),
  r.folder ? h('span', { class: 'robot-mine' }, t('robots.fromFolder')) : null);
  if (!r.folder) return card;
  return h('div', { class: 'robot-own' }, card,
    h('button', { class: 'x', title: t('robots.remove'), 'aria-label': `${say(r.name) || r.id}: ${t('robots.remove')}`, onclick: () => removeFolder(r.folder) }, '×'));
}

function linkBox() {
  const pill = h('span', { class: `pill ${s.link ? 'on' : s.busy ? 'busy' : 'off'}` },
    s.link ? t(`robots.state.${s.link.kind}`, { address: s.link.address }) : s.busy ? t('robots.state.busy') : t('shell.conn.off'));
  const head = h('div', { class: 'box-head' }, t('robots.link'), h('span', { class: 'spacer' }), pill);
  if (s.link) {
    return h('div', { class: 'box' }, head, h('div', { class: 'row' }, h('div', { id: 'joints-live', class: 'joints-live grow' }),
      h('button', { class: 'btn small ghost', onclick: () => attempt(() => call('disconnect')) }, t('shell.conn.cut'))));
  }
  const address = h('input', { class: 'grow', placeholder: t('robots.link.address'), value: localStorage.getItem('jointAddress') ?? '', 'aria-label': t('robots.link.address') });
  return h('div', { class: 'box' }, head,
    h('button', { id: 'joints-virtual', class: 'btn wide', disabled: s.busy, onclick: () => { sound('click'); connect({ kind: 'virtual' }); } }, `🧪 ${t('robots.link.virtual')}`),
    h('details', { class: 'real-link' }, h('summary', {}, `🛰️ ${t('robots.link.real')}`),
      h('form', { class: 'row', onsubmit: (e) => {
        e.preventDefault();
        localStorage.setItem('jointAddress', address.value.trim());
        connect({ kind: 'ros', address: address.value.trim() });
      } }, address, h('button', { class: 'btn small', type: 'submit', disabled: s.busy }, t('robots.link.go'))),
      h('p', { class: 'muted' }, t('robots.link.hint'))));
}

function commandBox(def) {
  const off = !s.link;
  return h('div', { class: 'box' },
    h('div', { class: 'joint-commands' },
      h('button', { class: `btn ghost ${s.link && !relaxed() ? 'is-on' : ''}`, disabled: off, onclick: () => torque(true) }, `💪 ${t('robots.torqueOn')}`),
      h('button', { class: `btn ghost ${relaxed() ? 'is-on' : ''}`, disabled: off, onclick: () => torque(false) }, `😴 ${t('robots.torqueOff')}`),
      h('button', { id: 'joints-stop', class: 'btn stop', title: t('robots.stopTip'), onclick: stop }, `⏹ ${t('robots.stop')}`)),
    relaxed() ? h('p', { class: 'relaxed-note' }, t('robots.isRelaxed')) : null,
    h('div', { class: 'row' }, h('span', { class: 'muted row-label' }, t('robots.poses')), (def.poses ?? []).map((p) => h('button', {
      class: 'btn small ghost', dataset: { pose: p.id }, disabled: relaxed(),
      onclick: () => { sound('click'); move(Object.fromEntries(joints().map((j) => [j.name, p.deg?.[j.name] ?? 0]))); },
    }, say(p.name)))),
    h('div', { class: 'row' }, h('span', { class: 'muted row-label' }, t('robots.speed')),
      h('span', { class: 'seg' }, Object.keys(SPEEDS).map((name) => h('button', {
        class: `btn small ghost ${name === s.speed ? 'active' : ''}`, 'aria-pressed': String(name === s.speed),
        onclick: () => { s.speed = name; render(); } }, t(`robots.speed.${name}`))))));
}

function jointRow(j) {
  const [min, max] = j.limit;
  const range = h('input', { type: 'range', min, max, step: 0.5, value: s.goal[j.name] ?? 0, disabled: relaxed(), 'aria-label': labelOf(j),
    oninput: () => drag(j.name, Number(range.value)), onpointerdown: () => select(j.name) });
  const number = h('input', { type: 'number', step: 1, disabled: relaxed(), 'aria-label': `${labelOf(j)} (°)`,
    onchange: () => {
      const text = number.value.trim();
      number.blur();
      if (text) move({ [j.name]: Number(text) }, { least: 0.3 });
      else follow(); // emptied, or not a number: that is not 0°
    } });
  const mark = h('span', { class: 'mark' });
  const el = h('div', { class: `joint-row ${j.name === s.selected ? 'selected' : ''}`, dataset: { joint: j.name } },
    h('button', { class: 'joint-name', onclick: () => select(j.name) }, labelOf(j),
      j.servos.length > 1 ? h('span', { class: 'pair' }, t('robots.twoServos', { n: j.servos.length })) : null),
    h('span', { class: 'track' }, range, mark), number, h('span', { class: 'unit' }, '°'));
  rows.set(j.name, { el, range, number, mark });
  return el;
}

function jointsBox(def) {
  const groups = def.groups?.length ? def.groups : [{ id: undefined, name: '' }];
  return h('div', { class: 'box' },
    h('div', { class: 'box-head' }, t('robots.joints'), h('span', { class: 'spacer' }), h('span', { class: 'legend' },
      h('i', { class: 'goal' }), t('robots.goal'), h('i', { class: 'now' }), t('robots.now'))),
    groups.map((g) => {
      const mine = def.joints.filter((j) => j.group === g.id);
      return mine.length ? h('div', { class: 'joint-group' }, groups.length > 1 ? h('h4', {}, say(g.name)) : null, mine.map(jointRow)) : null;
    }));
}

/** @returns {Map<string, string[]>} field -> where it is unverified */
function unverifiedByField() {
  const out = new Map();
  for (const u of s.robot.unverified ?? []) {
    const where = u.servo ?? (u.joint ? labelOf(jointOf(u.joint) ?? { name: u.joint }) : '');
    out.set(u.field, [...(out.get(u.field) ?? []), where].filter(Boolean));
  }
  return out;
}

const fieldName = (field) => { const word = t(`field.${field}`); return word === `field.${field}` ? field : word; };

function unverifiedBox(def) {
  const n = s.robot.unverified?.length ?? 0;
  if (!n) return h('div', { class: 'box muted' }, `📄 ${t('robots.unverifiedNone')}`);
  return h('details', { id: 'joints-unverified', class: 'box unverified' },
    h('summary', { class: 'box-head' }, `⚠️ ${t('robots.unverified', { n })}`),
    h('p', { class: 'muted' }, t('robots.unverifiedDesc', { file: `robots/${def.id}/robot.yaml` })),
    h('ul', {}, [...unverifiedByField()].map(([field, where]) => h('li', {}, h('b', {}, fieldName(field)), where.length ? ` — ${where.join(', ')}` : ''))));
}

function renderPanel() {
  const open = Boolean(document.querySelector('#joints-unverified[open]'));
  const def = s.robot?.def;
  rows.clear();
  $('tab-joints').replaceChildren(...[
    h('div', { class: 'box' },
      h('div', { class: 'box-head' }, t('robots.pick'), h('span', { class: 'spacer' }),
        h('button', { class: 'btn small ghost', title: t('robots.addFolderTip'), onclick: addFolder }, `➕ ${t('robots.addFolder')}`)),
      h('div', { class: 'robot-shelf' }, s.list.map(robotCard)),
      def ? h('p', { class: 'muted robot-summary' }, say(def.summary), ' ', t(`robots.via.${def.connection.type}`)) : null),
    ...(def ? [linkBox(), commandBox(def), jointsBox(def), unverifiedBox(def)] : [])]);
  if (open) document.querySelector('#joints-unverified')?.setAttribute('open', '');
}

/** Voltage and "moving" in the connection box; the servo numbers in the detail card. */
function renderLive() {
  const st = s.status;
  const el = $('joints-live');
  if (el) {
    el.replaceChildren(...(st ? [
      h('span', {}, `${t('robots.battery')} `, h('b', {}, st.battery_voltage > 0 ? `${round(st.battery_voltage)}V` : '-')),
      h('span', {}, h('b', {}, st.moving ? `🏃 ${t('robots.moving')}` : `🧍 ${t('robots.still')}`))] : [h('span', { class: 'muted' }, t('robots.state.busy'))]));
  }
  for (const [name, row] of rows) {
    const mine = st?.servos?.filter((x) => x.joint === name) ?? [];
    const bad = mine.filter((x) => !x.online || x.problems?.length);
    row.el.classList.toggle('trouble', bad.length > 0);
    row.el.title = bad.map((x) => `${x.name}: ${x.online ? (x.problem_texts ?? x.problems).join(', ') : t('robots.servo.offline')}`).join('\n');
  }
  renderDetail();
}

function select(name) {
  s.selected = s.selected === name && name !== null ? s.selected : name;
  view.select(s.selected);
  for (const [joint, row] of rows) row.el.classList.toggle('selected', joint === s.selected);
  if (s.selected) rows.get(s.selected)?.el.scrollIntoView({ block: 'nearest' });
  renderDetail();
}

/** What of the chosen joint's card follows the robot. @type {{ key: string, angle?: HTMLElement, apart?: HTMLElement, servos?: any[] } | null} */
let card = null;

const write = (el, text) => { if (el.textContent !== text) el.textContent = text; };

/** The chosen joint: its range, where it is, and every servo that drives it. Built once per joint, then only the numbers change. */
function renderDetail() {
  const j = jointOf(s.selected);
  const key = [language(), s.id, j?.name].join();
  if (card?.key !== key) card = { key, ...buildDetail(j) };
  if (!j) return;
  const live = new Map((s.status?.servos ?? []).filter((x) => x.joint === j.name).map((x) => [x.name, x]));
  write(card.angle, `${round(s.now[j.name] ?? 0)}°`);
  for (const row of card.servos) {
    const x = live.get(row.name);
    write(row.position, x ? String(x.position) : '-');
    write(row.angle, x ? `${round(x.angle)}°` : '-');
    write(row.state, !x ? '-' : !x.online ? t('robots.servo.offline') : x.problems?.length ? (x.problem_texts ?? x.problems).join(', ')
      : t(x.strong ? 'robots.servo.ok' : 'robots.servo.relaxed'));
    row.state.className = x && (!x.online || x.problems?.length) ? 'bad' : '';
  }
  const angles = [...live.values()].filter((x) => x.online).map((x) => x.angle);
  const apart = angles.length > 1 ? Math.max(...angles) - Math.min(...angles) : null;
  card.apart.hidden = apart === null;
  if (apart === null) return;
  card.apart.className = apart > PAIR_WARN_DEG ? 'bad' : 'muted';
  write(card.apart, t(apart > PAIR_WARN_DEG ? 'robots.pairWarn' : 'robots.pairDiff', { deg: round(apart) }));
}

function buildDetail(j) {
  const box = $('joints-detail');
  box.classList.toggle('empty-detail', !j);
  if (!j) {
    box.replaceChildren(...['pickHint', matchMedia('(pointer: coarse)').matches ? 'turnHintTouch' : 'turnHint', 'stopHint'].map((k) => h('p', {}, t(`robots.${k}`))));
    return {};
  }
  const angle = h('strong', {});
  const apart = h('p', { class: 'muted' });
  const servos = j.servos.map((x) => ({ name: x.name, position: h('td', {}), angle: h('td', {}), state: h('td', {}) }));
  const cell = (servo, field, text) => (servo.unverified?.includes(field)
    ? h('td', { class: 'unsure', title: t('robots.unknown') }, text === null ? t('robots.unknown') : `${text} ?`)
    : h('td', {}, text ?? '-'));
  const pair = j.servos.length > 1;
  const mirrored = pair && new Set(j.servos.map((x) => x.dir)).size > 1;
  box.replaceChildren(
    h('div', { class: 'detail-joint' }, h('b', {}, labelOf(j)), angle,
      h('span', { class: 'muted' }, t('robots.range', { min: j.limit[0], max: j.limit[1] })), h('code', { title: t('robots.rosName') }, j.name)),
    h('table', { class: 'servo-list' },
      h('thead', {}, h('tr', {}, ['name', 'id', 'model', 'dir', 'zero', 'position', 'angle', 'state'].map((k) => h('th', {}, t(`robots.servo.${k}`))))),
      h('tbody', {}, j.servos.map((x, i) => h('tr', {}, h('td', {}, x.name), cell(x, 'id', x.id), cell(x, 'model', x.model), cell(x, 'dir', x.dir > 0 ? '+1' : '−1'), cell(x, 'zero', x.zero),
        servos[i].position, servos[i].angle, servos[i].state)))),
    h('div', { class: 'detail-notes' },
      j.note ? h('p', {}, say(j.note)) : pair ? h('p', {}, t('robots.pair', { n: j.servos.length }), mirrored ? ` ${t('robots.pairMirror')}` : '') : null, apart),
    h('button', { class: 'x', 'aria-label': t('common.close'), onclick: () => select(null) }, '×'));
  return { angle, apart, servos };
}

/* ---------- start ---------- */

/** @param {{ onChange: () => void, onMoved: () => void }} given */
export function setupJointsTab(given) {
  hooks = given;
  const stage = $('joints-stage');
  const host = h('div', { class: 'viewer' });
  // The card of the chosen joint lies under the picture, not on it, so it never hides the robot.
  stage.append(host, h('div', { class: 'viewer-tools' }, h('span', { id: 'joints-views', class: 'views' })), h('span', { id: 'joints-state', class: 'pill off' }),
    h('div', { id: 'joints-detail', class: 'joints-detail' }));
  view = new RobotView(host);
  view.onPick = select;
  window.robots.on('robot', onRobot);
  onLanguage(() => { if (s.robot) render(); });
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || !s.active || takesSpace() || isModalOpen()) return;
    e.preventDefault();
    forgetTyped();
    stop();
  }, true);
  return { s, view, select, move, choose }; // for the walk-through scripts
}

/** Takes over what is connected already: since before the page was reloaded, or by another tab of the preview. */
export async function rejoin() {
  const link = await call('connection').catch(() => null);
  if (link) onRobot({ type: 'connection', connection: link });
}

/** The screen came up or went away. The first time it also loads the robots. */
export async function showJoints(on) {
  s.active = on;
  if (!on || s.robot) return;
  try {
    await loadList();
    const first = toShow();
    s.link = null; // or choose() would hang up instead of taking it over
    if (first) await choose(first.id);
    else render();
  } catch (e) {
    toast(errorText(e), 'error');
  }
}
