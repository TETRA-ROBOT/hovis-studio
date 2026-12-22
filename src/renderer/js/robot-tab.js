// "로봇에 넣기": download motions to the DRC-005T and run what is stored there.
import { state, on, toast, errorText } from './app.js';

const api = window.studio;
const $ = (id) => document.getElementById(id);

function renderList() {
  const list = $('download-list');
  list.innerHTML = '';
  list.start = 0;
  state.motions.forEach((item, i) => {
    const li = document.createElement('li');
    li.innerHTML = '<label><input type="checkbox" checked> <span></span></label>';
    li.querySelector('span').textContent = `${item.name} (${item.motion.frames.length}프레임)`;
    li.querySelector('input').dataset.index = String(i);
    list.append(li);
  });
  if (!state.motions.length) list.innerHTML = '<li class="muted">🎬 모션 탭에서 모션을 만들거나 열어 주세요.</li>';
  const can = state.robot?.canDownload;
  $('download-btn').disabled = !can;
  $('robot-list-btn').disabled = !can;
  $('download-state').textContent = can ? '' : '이 로봇 모델은 DRC-005T 다운로드를 지원하지 않아요.';
}

function showMotions(list) {
  const ol = $('robot-motions');
  ol.innerHTML = '';
  for (const m of list) {
    const li = document.createElement('li');
    li.value = m.slot;
    li.textContent = `${m.name || '(이름 없음)'} — ${m.length * 2} 바이트`;
    ol.append(li);
  }
  if (!list.length) ol.innerHTML = '<li class="muted">저장된 모션이 없어요.</li>';
}

let downloading = false;

async function download() {
  const picked = [...$('download-list').querySelectorAll('input:checked')].map((c) => state.motions[Number(c.dataset.index)]);
  if (!picked.length) return toast('넣을 모션을 골라 주세요.');
  if (!state.connection) return toast(errorText({ code: 'not_connected' }), true);
  const ok = window.confirm(`로봇에 있던 모션 목록을 지우고 모션 ${picked.length}개를 0번부터 새로 넣을까요?\n`
    + '넣는 동안 로봇이 다시 시작하고, 케이블을 빼면 안 돼요.');
  if (!ok) return;
  $('download-progress').classList.remove('hidden');
  $('download-btn').disabled = true;
  downloading = true;
  try {
    const list = await api.call('download', picked.map((it) => ({ name: it.name, motion: it.motion })));
    downloading = false; // a progress message may still be on its way; it must not cover the result
    showMotions(list);
    toast(`모션 ${picked.length}개를 로봇에 넣었어요.`);
    $('download-state').textContent = '다 넣었어요. 아래 "모션 실행" 으로 확인해 보세요.';
  } catch (e) {
    toast(errorText(e), true);
    $('download-state').textContent = '';
  } finally {
    downloading = false;
    $('download-progress').classList.add('hidden');
    $('download-btn').disabled = false;
  }
}

export function setupRobotTab() {
  on('motions', renderList);
  on('robot', renderList);
  on('tab', (name) => { if (name === 'robot') renderList(); });
  api.on('download', (p) => {
    if (!downloading) return;
    const steps = { enter: '로봇을 다운로드 모드로 바꾸는 중…', motion: `모션 쓰는 중… (${p.done + 1}/${p.total})`, table: '모션 목록 쓰는 중…', done: '확인 중…', quit: '로봇을 다시 시작하는 중…' };
    $('download-state').textContent = steps[p.step] || '';
    $('download-progress').firstElementChild.style.width = `${Math.round(((p.step === 'motion' ? p.done : p.total) / Math.max(1, p.total)) * 100)}%`;
  });
  $('download-btn').addEventListener('click', download);
  $('robot-list-btn').addEventListener('click', async () => {
    try {
      $('download-state').textContent = '로봇의 모션 목록을 읽는 중… (로봇이 잠깐 다시 시작해요)';
      showMotions(await api.call('robotMotions'));
      $('download-state').textContent = '';
    } catch (e) {
      toast(errorText(e), true);
      $('download-state').textContent = '';
    }
  });
  const call = (method, ...args) => api.call(method, ...args).catch((e) => toast(errorText(e), true));
  $('play-motion').addEventListener('click', () => call('playMotion', Number($('play-no').value), false));
  $('play-ready').addEventListener('click', () => call('playMotion', Number($('play-no').value), true));
  $('stop-motion').addEventListener('click', () => call('stopMotion'));
  $('task-run').addEventListener('click', () => call('playTask', 0));
  $('task-stop').addEventListener('click', () => call('playTask', 254));
  $('torque-on').addEventListener('click', () => call('torque', true));
  $('torque-off').addEventListener('click', () => call('torque', false));
}
