// "조립하기": step-by-step assembly for the built-in kits, a servo ID table and a demo motion.
import { state, on, toast, setPose, homePose, playMotion, stopPlayback, addMotion, viewer, jointLabel, robotName } from './app.js';
import { degToRaw } from './viewer.js';
import { onLanguage } from './common/i18n.js';
import { pickText, tr } from './tr.js';

const $ = (id) => document.getElementById(id);
let step = 0;
let active = false;

const kit = () => state.robot?.kit || null;
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function render() {
  const k = kit();
  const r = state.robot;
  $('build-title').textContent = r ? robotName(r) : tr('조립하기');
  $('build-dof').textContent = r ? tr('{n}자유도', { n: r.motorCount }) : '';
  renderIds();
  const steps = k?.steps || [];
  for (const id of ['build-nav', 'build-steps', 'build-demo', 'build-demo-take']) $(id).classList.toggle('hidden', !k);
  if (!k) {
    $('build-summary').textContent = r?.family === 'hovis'
      ? tr('HOVIS Lite·Fighter 는 공식 조립 설명서(휴림에이텍 사용자 가이드 → HOVIS Lite → 조립 설명서)를 따라 조립해요. 아래 서보 번호 표와 기본 순서를 함께 보세요. 순서대로 따라 하는 조립 튜토리얼은 "가상 로봇" 목록의 로봇에 있어요.')
      : '';
    $('build-step').innerHTML = '';
    if (active) viewer.showLinks(null);
    return;
  }
  $('build-summary').textContent = pickText(k.summary);
  step = Math.max(0, Math.min(step, steps.length));
  const done = step === steps.length;
  $('build-count').textContent = done ? tr('완성! ({n}단계)', { n: steps.length }) : tr('{i} / {n} 단계', { i: step + 1, n: steps.length });
  $('build-prev').disabled = step === 0;
  $('build-next').disabled = done;
  if (done) {
    $('build-step').innerHTML = `<h3>${esc(tr('🎉 다 만들었어요'))}</h3><p>${esc(tr('{name} 완성! "시범 동작 보기"로 움직여 보고, "이 동작으로 모션 만들기"를 누르면 🎬 모션 탭에서 바로 고칠 수 있어요.', { name: pickText(k.name) }))}</p>`;
  } else {
    const s = steps[step];
    $('build-step').innerHTML = `<h3>${step + 1}. ${esc(pickText(s.title))}</h3><p>${esc(pickText(s.text)).replace(/\n/g, '<br>')}</p>`;
  }
  $('build-steps').innerHTML = steps.map((s, i) => `<li class="${i === step ? 'on' : i < step ? 'done' : ''}" data-i="${i}">${esc(pickText(s.title))}</li>`).join('');
  for (const li of $('build-steps').querySelectorAll('li')) li.addEventListener('click', () => { step = Number(li.dataset.i); render(); });
  if (active) applyView();
}

/** Shows the robot as it is after the current step, the newly added links glowing. */
function applyView() {
  const k = kit();
  if (!k) return viewer.showLinks(null);
  const steps = k.steps || [];
  if (step >= steps.length) return viewer.showLinks(null);
  const s = steps[step];
  viewer.showLinks(new Set(s.show || []), new Set(s.highlight || []));
}

function renderIds() {
  const r = state.robot;
  const rows = (r?.motors || []).slice(0, r?.motorCount || 0).map((_, i) => `<tr><td>${i}</td><td>${esc(jointLabel(i))}</td></tr>`);
  $('build-ids').innerHTML = rows.length ? `<thead><tr><th>ID</th><th>${tr('관절')}</th></tr></thead><tbody>${rows.join('')}</tbody>` : '';
}

/** The kit's demo as a motion in the editor's format. */
function demoMotion() {
  const k = kit();
  const r = state.robot;
  if (!k?.demo?.frames?.length || !r) return null;
  const n = r.motorCount;
  let pose = homePose().slice(0, n);
  const frames = k.demo.frames.map((f) => {
    pose = pose.slice();
    for (const [id, deg] of Object.entries(f.deg || {})) pose[Number(id)] = degToRaw(r.motors[Number(id)], Number(deg));
    return { flag: 1, positions: pose, time: Math.max(100, Number(f.ms) || 800), delay: 0, extra: new Array(30).fill(0) };
  });
  return { name: '', axes: n, kind: 2, header: new Array(41).fill(0), trailer: [70, 69], sourceFrames: frames.length, frames };
}

export function setupBuildTab() {
  on('robot', () => { step = 0; render(); });
  on('tab', (name) => {
    active = name === 'build';
    if (active) { render(); applyView(); } else viewer.showLinks(null);
  });
  $('build-prev').addEventListener('click', () => { step -= 1; render(); });
  $('build-next').addEventListener('click', () => { step += 1; render(); });
  $('build-demo').addEventListener('click', () => {
    const m = demoMotion();
    if (!m) return toast(tr('이 로봇에는 시범 동작이 없어요.'), true);
    step = kit().steps?.length || 0;
    render();
    stopPlayback();
    setPose(homePose());
    playMotion(m);
  });
  $('build-demo-take').addEventListener('click', () => {
    const m = demoMotion();
    if (!m) return toast(tr('이 로봇에는 시범 동작이 없어요.'), true);
    addMotion(pickText(kit().demo.name) || tr('시범 동작'), m);
    toast(tr('🎬 모션 탭에 시범 동작을 넣었어요.'));
  });
  onLanguage(render);
  render();
}
