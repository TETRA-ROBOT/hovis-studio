// One servo friend: face, dial, colours, strong/relax, wheel mode and health meters.
import { h, attempt } from '../../common/ui.js';
import { t } from '../../common/i18n.js';
import { sound } from '../../common/sound.js';
import { api, isSim, metaOf, nextAvatar, setMeta, state } from '../state.js';
import { createDial, LED_CSS } from './dial.js';
import { easeVoltageButton } from './ease-voltage.js';
import { createMeter } from './meters.js';

const COLORS = ['off', 'red', 'yellow', 'green', 'cyan', 'blue', 'pink', 'white'];
const LIVE_MS = 80;

/** Calls fn at most once per `ms`, always delivering the latest value. */
function throttle(fn, ms) {
  let last = 0;
  let timer = null;
  let pending;
  const call = (value) => {
    pending = value;
    const wait = ms - (Date.now() - last);
    if (wait <= 0) { last = Date.now(); fn(pending); return; }
    clearTimeout(timer);
    timer = setTimeout(() => { last = Date.now(); fn(pending); }, wait);
  };
  return Object.assign(call, { cancel: () => clearTimeout(timer) });
}

export function createServoCard(id, { compact = false } = {}) {
  let latest = null;
  let mode = state.spinning.has(id) ? 'wheel' : 'angle'; // still turning when the screen was opened again

  const relaxed = () => latest && !latest.strong;
  const handMode = () => relaxed() && isSim();
  const live = throttle((deg) => {
    if (handMode()) api('handTurn', id, deg).catch(() => undefined);
    else api('move', id, deg, 140).catch(() => undefined);
  }, LIVE_MS);

  const dial = createDial({
    size: compact ? 150 : 210,
    onInput: (deg) => { sound('tick'); live(deg); },
    onCommit: (deg) => {
      if (handMode()) { live(deg); dial.setGoal(null); return; }
      live.cancel();
      attempt(() => api('move', id, deg, state.settings.speedMs));
    },
  });

  const avatar = h('button', { class: 'avatar', title: t('card.avatar'), onclick: () => { sound('pop'); nextAvatar(id); } });
  const nameInput = h('input', { class: 'name-input', maxlength: 12, 'aria-label': t('card.rename'),
    onchange: (e) => setMeta(id, { name: e.target.value.trim() }) });
  const mood = h('div', { class: 'mood' }, '💤');
  const badge = h('div', { class: 'badge' });
  const hint = h('div', { class: 'card-hint' });

  const torqueNow = h('span', {});
  const torqueNext = h('small', {});
  const torqueBtn = h('button', { class: 'toggle', onclick: () => {
    sound('click');
    attempt(() => api('torque', id, !latest?.strong));
  } }, torqueNow, torqueNext);

  const quick = h('div', { class: 'quick-row' }, [-90, 0, 90].map((deg) =>
    h('button', { class: 'btn btn-small', onclick: () => { sound('click'); dial.setGoal(deg); attempt(() => api('move', id, deg, state.settings.speedMs)); } },
      deg > 0 ? `+${deg}°` : `${deg}°`)));

  const wheel = throttle((speed) => api('spin', id, speed).catch(() => undefined), 120);
  const wheelSlider = h('input', { type: 'range', min: -1023, max: 1023, step: 1, value: state.spinning.get(id) ?? 0, class: 'wheel-slider', 'aria-label': t('card.wheel'),
    oninput: (e) => wheel(Number(e.target.value)) });
  const wheelRow = h('div', { class: 'wheel-row' }, '🐢', wheelSlider, '🐇',
    h('button', { class: 'btn btn-small', onclick: () => { freeze(); attempt(() => api('spin', id, 0)); } }, t('card.wheelStop')));

  const modeButtons = ['angle', 'wheel'].map((m) => h('button', { class: 'seg', dataset: { mode: m }, onclick: () => setMode(m) },
    m === 'angle' ? `🎯 ${t('card.angle')}` : `🛞 ${t('card.wheel')}`));

  function showMode() {
    modeButtons.forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    el.classList.toggle('wheel-mode', mode === 'wheel');
  }

  function setMode(next) {
    sound('click');
    mode = next;
    showMode();
    if (mode === 'angle' && Number(wheelSlider.value) !== 0) {
      freeze();
      attempt(() => api('spin', id, 0));
    }
  }

  const colorRow = h('div', { class: 'color-row' }, COLORS.map((c) => h('button', {
    class: 'color-dot', title: t(`color.${c}`), dataset: { color: c }, style: { '--dot': LED_CSS[c] },
    onclick: () => { sound('boop'); attempt(() => api('color', id, c)); },
  })));

  const heat = createMeter('🌡️', t('card.heat'));
  const effort = createMeter('💪', t('card.effort'));
  const volt = h('span', { class: 'volt' }, '🔋 -');
  const problems = h('div', { class: 'problems' });

  const el = h('article', { class: `servo-card ${compact ? 'compact' : ''}`, dataset: { id } },
    h('header', { class: 'card-head' }, avatar, h('div', { class: 'card-title' }, nameInput, badge), mood),
    h('div', { class: 'dial-wrap' }, dial.el, h('div', { class: 'offline-cover' }, `💤 ${t('card.offline')}`)),
    hint,
    compact ? null : h('div', { class: 'seg-row' }, modeButtons),
    compact ? null : quick,
    compact ? null : wheelRow,
    torqueBtn,
    compact ? null : colorRow,
    compact ? null : h('div', { class: 'meters' }, heat.el, effort.el, volt),
    problems);

  function refreshMeta() {
    const meta = metaOf(id);
    avatar.textContent = meta.emoji;
    if (document.activeElement !== nameInput) nameInput.value = meta.name;
    badge.textContent = `#${id} · ${latest?.model ?? ''}`;
  }

  function update(s) {
    latest = s;
    el.classList.toggle('offline', !s.online);
    el.classList.toggle('relaxed', s.online && !s.strong);
    el.classList.toggle('sick', s.problems.length > 0);
    dial.setCurrent(s.angle);
    dial.setColor(s.color);
    if (!s.strong && !dial.isDragging()) dial.setGoal(null);
    el.style.setProperty('--led', LED_CSS[s.color]);
    mood.textContent = s.mood;
    // How it is now, and below it what a press does.
    torqueNow.textContent = s.strong ? `💪 ${t('card.isStrong')}` : `😴 ${t('card.isRelaxed')}`;
    torqueNext.textContent = t(s.strong ? 'card.strongTip' : 'card.relaxedTip');
    torqueBtn.classList.toggle('on', s.strong);
    hint.textContent = s.online && !s.strong ? (isSim() ? `🖐️ ${t('card.hand')}` : `✋ ${t('card.handReal')}`) : '';
    colorRow.querySelectorAll('.color-dot').forEach((d) => d.classList.toggle('active', d.dataset.color === s.color));
    heat.set(s.heatPercent, `${s.heatPercent}%`);
    effort.set(Math.abs(s.effort) / 10.23, String(Math.abs(s.effort)));
    volt.textContent = `🔋 ${s.voltage.toFixed(1)}V`;
    renderProblems(s.problems);
    refreshMeta();
  }

  let shownProblems = '';
  function renderProblems(codes) {
    const key = codes.join(',');
    if (key === shownProblems) return;
    shownProblems = key;
    problems.replaceChildren(...(codes.length ? [
      ...codes.map((code) => h('p', {}, t(`problem.${code}`))),
      h('button', { class: 'btn btn-small btn-primary', onclick: () => { sound('success'); attempt(() => api('fix', id)); } }, `🩹 ${t('card.fix')}`),
      easeVoltageButton(id, codes),
    ].filter(Boolean) : []));
  }

  /** Forgets the command that still waits for its turn: after a stop or on the way out it would start the servo again. */
  function dispose() { live.cancel(); wheel.cancel(); }
  function freeze() { dispose(); wheelSlider.value = 0; }

  showMode();
  refreshMeta();
  return { el, update, refreshMeta, dial, dispose,
    /** Everybody froze: the wheel slider must not say it still turns. */
    stopped: freeze };
}
