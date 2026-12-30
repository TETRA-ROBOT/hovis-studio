// "영점 보정": hold the robot in the 3D model's home pose, read every servo, and store how far each
// one is off in the servo itself (HerkuleX calibration difference). Works over the USB link to the
// DRC-005T or through a 관제 robot's hovis_node.
import { state, on, toast, showError, viewer, homePose, setPose, jointLabel, followRobot, checkRobot } from './app.js';
import { rawToDeg } from './viewer.js';
import { confirmBox } from './common/ui.js';
import { onLanguage } from './common/i18n.js';
import { tr, trReply } from './tr.js';

const api = window.studio;
const $ = (id) => document.getElementById(id);

const calib = {
  rows: [],       // { axis, id, name, target, position, diff, picked, done, error }
  fleet: [],      // connected 관제 robots
  busy: false,
};

const source = () => $('calib-source').value || 'usb';
const isUsb = () => source() === 'usb';
const servoId = (axis) => {
  const id = state.robot?.motors[axis]?.id;
  return Number.isInteger(id) && id >= 0 ? id : axis;
};

function axes() {
  if (!state.robot) return [];
  return state.robot.motors.map((_, i) => i).filter((i) => i < state.robot.motorCount);
}

/** Rows for the chosen robot model, keeping what was read before for the same servos. */
function buildRows() {
  const home = homePose();
  const old = new Map(calib.rows.map((r) => [r.id, r]));
  calib.rows = axes().map((axis) => {
    const id = servoId(axis);
    const prev = old.get(id);
    return {
      axis, id, name: jointLabel(axis), target: home[axis],
      position: prev?.position ?? null, diff: prev?.diff ?? null, picked: prev?.picked ?? false,
      done: prev?.done ?? false, error: prev?.error ?? '',
    };
  });
  render();
}

function deg(axis, raw) {
  const m = state.robot?.motors[axis];
  return m ? rawToDeg(m, raw) : 0;
}

function render() {
  const body = $('calib-rows');
  body.innerHTML = '';
  for (const r of calib.rows) {
    const row = document.createElement('tr');
    row.classList.toggle('sel', r.picked);
    const off = r.position === null || r.position < 0 ? null : r.position - r.target;
    const cells = [
      '', r.id, r.name, `${deg(r.axis, r.target).toFixed(1)}°`,
      r.position === null ? '-' : r.position < 0 ? tr('대답 없음') : `${deg(r.axis, r.position).toFixed(1)}°`,
      off === null ? '-' : `${off > 0 ? '+' : ''}${(deg(r.axis, r.position) - deg(r.axis, r.target)).toFixed(1)}° (${off > 0 ? '+' : ''}${off})`,
      r.diff === null ? '-' : String(r.diff),
    ];
    cells.forEach((text, i) => {
      const td = document.createElement('td');
      if (i === 0) {
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = r.picked;
        box.disabled = r.position === null || r.position < 0;
        box.addEventListener('change', () => {
          r.picked = box.checked;
          render();
        });
        box.addEventListener('click', (e) => e.stopPropagation());
        td.append(box);
      } else td.textContent = String(text);
      if (i === 4 && r.position !== null && r.position < 0) td.className = 'bad';
      if (i === 5 && off !== null) td.className = r.done ? 'ok' : Math.abs(off) >= 2 ? 'warn' : 'ok';
      if (i === 6 && r.error) {
        td.className = 'bad';
        const why = document.createElement('span');
        why.className = 'why';
        why.textContent = trReply(r.error);
        td.append(why);
      }
      row.append(td);
    });
    row.addEventListener('click', () => viewer.highlight(r.axis));
    body.append(row);
  }
  const readable = calib.rows.filter((r) => r.position !== null && r.position >= 0);
  $('calib-all').checked = readable.length > 0 && readable.every((r) => r.picked);
  const picked = calib.rows.filter((r) => r.picked).length;
  $('calib-apply').disabled = calib.busy || !picked;
  $('calib-clear').disabled = calib.busy || !picked;
  $('calib-pose').disabled = calib.busy || !isUsb();
}

async function refreshSources() {
  const sel = $('calib-source');
  const keep = sel.value || localStorage.getItem('calibSource') || 'usb';
  const robots = await api.call('fleetList').catch(() => []);
  calib.fleet = robots.filter((r) => r.state === 'on');
  sel.innerHTML = '';
  const usb = document.createElement('option');
  usb.value = 'usb';
  usb.textContent = state.connection ? tr('USB 로 연결한 로봇 ({name})', { name: state.connection.virtual ? tr('가상 로봇') : state.connection.path })
    : tr('USB 로 연결한 로봇 (위쪽에서 연결해 주세요)');
  sel.append(usb);
  for (const r of calib.fleet) {
    const o = document.createElement('option');
    o.value = r.id;
    o.textContent = tr('🛰️ {name} (관제)', { name: tr(r.name) });
    sel.append(o);
  }
  sel.value = [...sel.options].some((o) => o.value === keep) ? keep : 'usb';
  render();
}

function ready() {
  if (!state.robot) {
    toast(tr('위쪽에서 로봇 모델을 먼저 골라 주세요.'), true);
    return false;
  }
  if (isUsb() && !state.connection) {
    showError({ code: 'not_connected' });
    return false;
  }
  return true;
}

async function work(label, fn) {
  if (calib.busy || !ready()) return;
  calib.busy = true;
  $('calib-state').textContent = label;
  render();
  try {
    await fn();
  } catch (e) {
    showError(e);
    $('calib-state').textContent = '';
  } finally {
    calib.busy = false;
    render();
  }
}

/** Fills rows from { servos: [{ id, position, diff, done?, error? }] }. */
function take(result, pickOff) {
  for (const s of result.servos || []) {
    const r = calib.rows.find((x) => x.id === s.id);
    if (!r) continue;
    r.position = s.position;
    r.diff = s.position >= 0 ? s.diff : null;
    r.done = !!s.done;
    r.error = s.error || '';
    if (pickOff) r.picked = s.position >= 0 && Math.abs(s.position - r.target) >= 2;
  }
  $('calib-state').textContent = trReply(result.message);
}

async function torque(on) {
  if (isUsb()) {
    await api.call('torque', on);
    if (on) await followRobot(); // it may have been posed by hand
  } else await api.call('fleetTorque', source(), on);
}

function setupButtons() {
  $('calib-source').addEventListener('focus', refreshSources);
  $('calib-source').addEventListener('change', () => {
    localStorage.setItem('calibSource', source());
    for (const r of calib.rows) Object.assign(r, { position: null, diff: null, picked: false, done: false, error: '' });
    render();
  });
  $('calib-free').addEventListener('click', () => work(tr('힘을 빼는 중…'), async () => {
    if (!(await confirmBox(tr('힘을 빼면 서 있는 로봇은 넘어져요. 로봇을 손으로 받쳤나요?'), { emoji: '😴', danger: true }))) {
      $('calib-state').textContent = '';
      return;
    }
    await torque(false);
    $('calib-state').textContent = tr('😴 힘을 뺐어요. 3D 로봇과 같은 자세로 잡아 주세요.');
  }));
  $('calib-hold').addEventListener('click', () => work(tr('힘주는 중…'), async () => {
    await torque(true);
    $('calib-state').textContent = tr('💪 힘을 줬어요. 3D 와 같은 자세인지 확인해 보세요.');
  }));
  $('calib-home').addEventListener('click', () => {
    setPose(homePose(), { fromRobot: true });
    viewer.view('front');
  });
  $('calib-pose').addEventListener('click', () => work(tr('기본 자세로 보내는 중…'), async () => {
    await checkRobot(); // before the torque comes on
    const targets = calib.rows.map((r) => ({ id: r.id, position: Math.max(0, Math.min(1023, r.target)) }));
    await api.call('torque', true);
    await api.call('livePose', targets, 1500);
    $('calib-state').textContent = tr('🧍 기본 자세로 보냈어요. 3D 로봇과 똑같은지 확인해 보세요.');
  }));
  $('calib-read').addEventListener('click', () => work(tr('서보를 읽는 중…'), async () => {
    const ids = calib.rows.map((r) => r.id);
    take(await api.call('calibrationRead', source(), ids, calib.rows.map((r) => r.target)), true);
    const off = calib.rows.filter((r) => r.picked).length;
    $('calib-state').textContent += ` ${off ? tr('틀어진 서보 {n}개를 골랐어요.', { n: off }) : tr('모두 잘 맞아요 👍')}`;
  }));
  $('calib-apply').addEventListener('click', () => work(tr('영점을 맞추는 중… 자세를 그대로 잡고 있어 주세요.'), async () => {
    const picked = calib.rows.filter((r) => r.picked);
    if (isUsb()) await checkRobot();
    if (!(await confirmBox(tr('서보 {n}개의 영점을 지금 자세에 맞춰 서보 안에 저장할까요? 로봇을 3D 와 같은 자세로 잡고 있어야 해요.', { n: picked.length }), { emoji: '🎯' }))) {
      $('calib-state').textContent = '';
      return;
    }
    const result = await api.call('calibrationApply', source(), picked.map((r) => r.id), picked.map((r) => r.target));
    take(result, false);
    for (const r of picked) if (r.done) r.picked = false;
    toast(trReply(result.message), !result.ok);
  }));
  $('calib-clear').addEventListener('click', () => work(tr('보정을 지우는 중…'), async () => {
    const picked = calib.rows.filter((r) => r.picked);
    if (!(await confirmBox(tr('서보 {n}개의 영점 보정 값을 0 으로 되돌릴까요?', { n: picked.length }), { emoji: '↺', danger: true }))) {
      $('calib-state').textContent = '';
      return;
    }
    const result = await api.call('calibrationClear', source(), picked.map((r) => r.id));
    take(result, false);
    toast(trReply(result.message), !result.ok);
  }));
  $('calib-all').addEventListener('change', (e) => {
    for (const r of calib.rows) if (r.position !== null && r.position >= 0) r.picked = e.target.checked;
    render();
  });
}

export function setupCalibTab() {
  setupButtons();
  on('robot', buildRows);
  onLanguage(() => {
    if (!calib.busy) $('calib-state').textContent = ''; // it was written in the other language
    buildRows();
    refreshSources();
  });
  on('connection', refreshSources);
  on('tab', (name) => {
    if (name !== 'calib') return;
    buildRows();
    refreshSources();
    setPose(homePose(), { fromRobot: true });
  });
  api.on('fleet', (p) => {
    if (p.kind === 'conn' || p.kind === 'robots') refreshSources();
  });
  buildRows();
  window.__calib = calib;
}
