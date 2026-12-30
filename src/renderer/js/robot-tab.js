// "로봇에 넣기": download motions to the DRC-005T and run what is stored there.
import { state, on, toast, showError, playMotion, stopMoving, stopPlayback, followRobot, checkRobot } from './app.js';
import { confirmBox } from './common/ui.js';
import { onLanguage } from './common/i18n.js';
import { tr } from './tr.js';

const api = window.studio;
const $ = (id) => document.getElementById(id);

/**
 * What this app put into the connected robot, by motion number. The robot keeps names in English letters
 * only, and a virtual one is not to be seen, so names and the 3D picture come from here.
 * @type {Map<number, { item: any, name: string, motion: any, stored: string, length: number }>}
 */
let inside = new Map();
let downloading = false;

/** A grey line where a list has nothing to show. @param {string} text */
function note(text) {
  const li = document.createElement('li');
  li.className = 'muted';
  li.textContent = text;
  return li;
}

/** One download at a time, and only for robots with a DRC-005T. */
function lockButtons() {
  for (const id of ['download-btn', 'robot-list-btn']) $(id).disabled = !state.robot?.canDownload || downloading;
}

function renderList() {
  const list = $('download-list');
  list.innerHTML = '';
  list.start = 0;
  state.motions.forEach((item, i) => {
    const li = document.createElement('li');
    li.innerHTML = '<label><input type="checkbox" checked> <span></span></label>';
    li.querySelector('span').textContent = tr('{name} ({n}프레임)', { name: item.name, n: item.motion.frames.length });
    li.querySelector('input').dataset.index = String(i);
    list.append(li);
  });
  if (!state.motions.length) list.append(note(tr('🎬 모션 탭에서 모션을 만들거나 열어 주세요.')));
  lockButtons();
  if (!downloading) $('download-state').textContent = state.robot?.canDownload ? '' : tr('이 로봇 모델은 DRC-005T 다운로드를 지원하지 않아요.');
}

function showMotions(list) {
  const ol = $('robot-motions');
  ol.innerHTML = '';
  for (const m of list) {
    const li = document.createElement('li');
    li.value = m.slot;
    const own = inside.get(m.slot);
    const known = own && own.stored === m.name && own.length === m.length && own.name !== m.name;
    li.textContent = known ? tr('{name} — {n} 바이트 (로봇 안에서는 “{stored}”)', { name: own.name, n: m.length * 2, stored: m.name })
      : tr('{name} — {n} 바이트', { name: m.name || tr('(이름 없음)'), n: m.length * 2 });
    ol.append(li);
  }
  if (!list.length) ol.append(note(tr('저장된 모션이 없어요.')));
}

async function download() {
  const picked = [...$('download-list').querySelectorAll('input:checked')].map((c) => state.motions[Number(c.dataset.index)]);
  if (!picked.length) return toast(tr('넣을 모션을 골라 주세요.'));
  if (!state.connection) return showError({ code: 'not_connected' });
  try {
    await checkRobot(); // motions for another robot would make this one fall
  } catch (e) {
    return showError(e);
  }
  const question = tr('로봇에 있던 모션 목록을 지우고 모션 {n}개를 0번부터 새로 넣을까요? 넣는 동안 로봇이 다시 시작하고, 케이블을 빼면 안 돼요.', { n: picked.length });
  if (!(await confirmBox(question, { emoji: '⬇️' }))) return;
  $('download-progress').classList.remove('hidden');
  downloading = true;
  lockButtons();
  const sent = picked.map((item) => ({ item, name: item.name, motion: structuredClone(item.motion) })); // as it is now: it may be changed later
  try {
    const list = await api.call('download', sent.map(({ name, motion }) => ({ name, motion })));
    downloading = false; // a progress message may still be on its way; it must not cover the result
    inside = new Map(list.filter((m) => sent[m.slot]).map((m) => [m.slot, { ...sent[m.slot], stored: m.name, length: m.length }]));
    showMotions(list);
    pickNumber();
    toast(tr('모션 {n}개를 로봇에 넣었어요.', { n: picked.length }));
    $('download-state').textContent = tr('다 넣었어요. 아래 "모션 실행" 으로 확인해 보세요.');
  } catch (e) {
    showError(e);
    const cut = ['unplugged', 'no_reply', 'io_error', 'bad_reply', 'verify_failed'].includes(e?.code);
    if (cut) inside.clear(); // else it was refused before anything was written
    $('download-state').textContent = cut ? tr('모션이 다 들어가지 않았어요. 로봇을 다시 연결하고 한 번 더 넣어 주세요.') : '';
  } finally {
    downloading = false;
    $('download-progress').classList.add('hidden');
    lockButtons();
  }
}

/* ---------- running what is in the robot ---------- */

let numberFor = null; // the motion the number was filled in for

/** The number of the motion that is open, once for every motion that is opened. */
function pickNumber() {
  const open = state.motions[state.active];
  const slot = open !== numberFor && [...inside].find(([, own]) => own.item === open)?.[0];
  if (slot === undefined || slot === false) return;
  numberFor = open;
  $('play-no').value = String(slot);
}

/** Has the robot do something from its own memory. From then on the space bar and the stop buttons end it. @param {'motion' | 'task'} what */
async function startStored(what, ...command) {
  const again = state.stored.has(what);
  state.stored.add(what); // at once: whoever wants to stop it does not wait for the answer
  try {
    await api.call(...command);
  } catch (e) {
    if (!again) state.stored.delete(what);
    throw e;
  }
}

/** Has the robot end it. A robot that was too busy to listen still does it: then the next stop asks again. @param {'motion' | 'task'} what */
async function stopStored(what, ...command) {
  const ran = state.stored.delete(what);
  try {
    await api.call(...command);
  } catch (e) {
    if (ran && state.connection) state.stored.add(what);
    throw e;
  }
}

/** @param {number} n @param {boolean} [ready] only its first pose */
export const startMotion = (n, ready = false) => startStored('motion', 'playMotion', n, ready);

/** Runs a motion the robot has inside; the 3D robot shows it when it was put there by this app. @param {boolean} ready only its first pose */
async function playStored(ready) {
  if (!$('play-no').value.trim()) return toast(tr('몇 번 모션인지 번호를 적어 주세요.'));
  const n = Number($('play-no').value);
  const own = inside.get(n);
  if (state.connection?.virtual && inside.size && !own) return toast(tr('가상 로봇에는 {n}번 모션이 없어요.', { n }), true);
  stopMoving(); // first: what still runs here ends with a pose for the robot, and that must not come after the start
  await startMotion(n, ready);
  if (!state.stored.has('motion')) return; // stopped before the robot had answered: the picture does not start, either
  if (!own?.motion.frames.length || own.motion.axes !== state.robot?.motorCount) {
    return toast(tr('로봇에 {n}번 모션을 하라고 했어요. 3D 로봇은 이 앱에서 방금 넣은 모션만 따라 해요.', { n }));
  }
  toast(ready ? tr('{n}번 “{name}”의 첫 자세로 천천히 가요.', { n, name: own.name })
    : tr('▶ {n}번 “{name}” 시작! 3D 로봇도 같이 움직여요.', { n, name: own.name }));
  const [first] = own.motion.frames;
  await playMotion(ready ? { ...own.motion, frames: [{ ...first, time: 2000, delay: 0 }] } : own.motion, { onlyShow: true });
}

async function stopMotion() {
  stopPlayback();
  await stopStored('motion', 'stopMotion');
  toast(tr('로봇에 모션을 멈추라고 했어요.'));
}

async function task(start) {
  if (state.connection?.virtual) return toast(tr('가상 로봇에는 태스크가 없어요. 진짜 로봇에서 써 보세요.'));
  if (start) {
    stopMoving(); // as above
    await startStored('task', 'playTask', 0);
  } else {
    await stopStored('task', 'playTask', 254);
  }
  toast(start ? tr('로봇에 태스크를 시작하라고 했어요.') : tr('로봇에 태스크를 멈추라고 했어요.'));
}

async function torque(on) {
  await api.call('torque', on);
  toast(on ? tr('힘을 줬어요. 로봇이 지금 자세를 잡고 있어요.') : tr('힘을 뺐어요. 이제 손으로 자세를 잡아 주세요.'));
  if (on) await followRobot(); // it may have been posed by hand
}

export function setupRobotTab() {
  on('motions', renderList);
  on('robot', renderList);
  onLanguage(renderList);
  on('tab', (name) => { if (name === 'robot') { renderList(); pickNumber(); } });
  let path = null;
  on('connection', (c) => { // another robot has other motions inside
    if ((c?.path ?? null) === path) return;
    path = c?.path ?? null;
    state.stored.clear();
    inside.clear();
    $('robot-motions').replaceChildren();
  });
  on('stop', (asked) => {
    if (!asked) return;
    if (state.stored.has('motion')) stopMotion().catch(showError);
    if (state.stored.has('task')) task(false).catch(showError);
  });
  api.on('download', (p) => {
    if (!downloading) return;
    const steps = {
      enter: tr('로봇을 다운로드 모드로 바꾸는 중…'), motion: tr('모션 쓰는 중… ({i}/{n})', { i: p.done + 1, n: p.total }),
      table: tr('모션 목록 쓰는 중…'), done: tr('확인 중…'), quit: tr('로봇을 다시 시작하는 중…'),
    };
    $('download-state').textContent = steps[p.step] || '';
    $('download-progress').firstElementChild.style.width = `${Math.round(((p.step === 'motion' ? p.done : p.total) / Math.max(1, p.total)) * 100)}%`;
  });
  $('download-btn').addEventListener('click', download);
  $('robot-list-btn').addEventListener('click', async () => {
    try {
      $('download-state').textContent = tr('로봇의 모션 목록을 읽는 중… (로봇이 잠깐 다시 시작해요)');
      showMotions(await api.call('robotMotions'));
    } catch (e) {
      showError(e);
    }
    $('download-state').textContent = '';
  });
  const press = (id, action) => $(id).addEventListener('click', () => action().catch(showError));
  press('play-motion', () => playStored(false));
  press('play-ready', () => playStored(true));
  press('stop-motion', () => {
    stopMoving(); // a block program, too, or it would start the next motion at once
    return stopMotion();
  });
  press('task-run', () => task(true));
  press('task-stop', () => task(false));
  press('torque-on', () => torque(true));
  press('torque-off', () => torque(false));
}
