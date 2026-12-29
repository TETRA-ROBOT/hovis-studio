// Make moves: pose the servos (by hand or dial), snap frames, then play/loop/save the motion.
import { h, svg, attempt, confirmBox, toast } from '../ui.js';
import { t } from '../i18n.js';
import { sound } from '../sound.js';
import { api, isSim, on, state } from '../state.js';
import { createServoCard } from '../widgets/servo-card.js';
import { LED_CSS } from '../widgets/dial.js';

const EMOJIS = ['🎬', '💃', '🕺', '🤖', '🐶', '🦖', '🚀', '🌟', '🎉', '🐙'];
const COLORS = ['keep', 'red', 'yellow', 'green', 'cyan', 'blue', 'pink', 'white', 'off'];

const newDraft = () => ({ name: t('teach.defaultName'), emoji: '🎬', frames: [] });

function miniGauge(id, angle) {
  const rad = (angle * Math.PI) / 180;
  return h('div', { class: 'mini-gauge', title: `#${id}: ${Math.round(angle)}°` },
    svg('svg', { viewBox: '0 0 40 40', width: 40, height: 40 },
      svg('circle', { cx: 20, cy: 20, r: 15, class: 'mini-ring' }),
      svg('line', { x1: 20, y1: 20, x2: 20 + 13 * Math.sin(rad), y2: 20 - 13 * Math.cos(rad), class: 'mini-needle' }),
      svg('circle', { cx: 20, cy: 20, r: 3, class: 'mini-hub' })),
    h('span', {}, `${id}`));
}

export function mountTeach(root) {
  state.draft ??= newDraft();
  const draft = state.draft;
  let loop = false;
  let speed = 1;
  let current = -1;
  const cards = new Map();

  const poseRow = h('div', { class: 'pose-row' });
  const film = h('div', { class: 'film' });
  const nameInput = h('input', { class: 'motion-name', value: draft.name, maxlength: 40, 'aria-label': t('teach.name'),
    oninput: (e) => { draft.name = e.target.value; } });
  const emojiBtn = h('button', { class: 'avatar small', onclick: () => {
    draft.emoji = EMOJIS[(EMOJIS.indexOf(draft.emoji) + 1) % EMOJIS.length];
    emojiBtn.textContent = draft.emoji;
    sound('pop');
  } }, draft.emoji);
  const loopBtn = h('button', { class: 'btn', onclick: () => { loop = !loop; loopBtn.classList.toggle('active', loop); sound('click'); } }, `🔁 ${t('teach.loop')}`);
  const speedRow = h('div', { class: 'seg-row' }, [0.5, 1, 2].map((s) => h('button', {
    class: `seg ${s === speed ? 'active' : ''}`,
    onclick: (e) => { speed = s; speedRow.querySelectorAll('.seg').forEach((b) => b.classList.remove('active')); e.currentTarget.classList.add('active'); },
  }, `×${s}`)));

  async function capture() {
    const angles = await attempt(() => api('capturePose'));
    if (!angles || !Object.keys(angles).length) return;
    sound('snap');
    flash.classList.remove('go');
    void flash.offsetWidth; // restart the CSS animation
    flash.classList.add('go');
    draft.frames.push({ seconds: 0.8, hold: 0, angles, colors: {} });
    renderFilm();
    film.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'end' });
  }

  function setHand(relax) {
    sound('click');
    attempt(async () => {
      await api('torque', null, !relax);
      await api('color', null, relax ? 'yellow' : 'green');
    });
  }

  function frameCard(frame, index) {
    const colorOf = Object.values(frame.colors ?? {})[0] ?? 'keep';
    const seconds = h('span', { class: 'frame-seconds' }, t('teach.seconds', { s: frame.seconds.toFixed(1) }));
    const move = (delta) => {
      const target = index + delta;
      if (target < 0 || target >= draft.frames.length) return;
      [draft.frames[index], draft.frames[target]] = [draft.frames[target], draft.frames[index]];
      renderFilm();
    };
    return h('div', { class: `frame ${index === current ? 'current' : ''}`, style: { '--frame-led': LED_CSS[colorOf] ?? 'transparent' } },
      h('div', { class: 'frame-num' }, index + 1),
      h('div', { class: 'frame-pose' }, Object.entries(frame.angles).map(([id, a]) => miniGauge(id, a))),
      h('label', { class: 'frame-time' }, '🐇',
        h('input', { type: 'range', min: 0.2, max: 2.8, step: 0.1, value: frame.seconds,
          oninput: (e) => { frame.seconds = Number(e.target.value); seconds.textContent = t('teach.seconds', { s: frame.seconds.toFixed(1) }); } }),
        '🐢', seconds),
      h('div', { class: 'frame-colors' }, COLORS.map((c) => h('button', {
        class: `color-dot tiny ${c === colorOf ? 'active' : ''} ${c === 'keep' ? 'keep' : ''}`,
        title: c === 'keep' ? t('teach.keep') : t(`color.${c}`), style: { '--dot': LED_CSS[c] ?? '#fff' },
        onclick: () => {
          frame.colors = c === 'keep' ? {} : Object.fromEntries(Object.keys(frame.angles).map((id) => [id, c]));
          renderFilm();
        },
      }))),
      h('div', { class: 'frame-actions' },
        h('button', { class: 'icon-btn', title: t('teach.goto'), onclick: () => attempt(() => api('moveMany',
          Object.entries(frame.angles).map(([id, angle]) => ({ id: Number(id), angle, color: frame.colors?.[id] })), 600)) }, '👀'),
        h('button', { class: 'icon-btn', title: t('teach.left'), onclick: () => move(-1) }, '◀'),
        h('button', { class: 'icon-btn', title: t('teach.right'), onclick: () => move(1) }, '▶'),
        h('button', { class: 'icon-btn', title: t('teach.dup'), onclick: () => {
          draft.frames.splice(index + 1, 0, structuredClone(frame)); renderFilm();
        } }, '⧉'),
        h('button', { class: 'icon-btn danger', title: t('teach.delete'), onclick: () => {
          draft.frames.splice(index, 1); sound('boop'); renderFilm();
        } }, '🗑')));
  }

  function renderFilm() {
    film.replaceChildren(...(draft.frames.length
      ? draft.frames.map(frameCard)
      : [h('p', { class: 'empty' }, `📷 ${t('teach.empty')}`)]));
  }

  function renderPoses() {
    poseRow.replaceChildren();
    cards.clear();
    for (const id of state.ids) {
      const card = createServoCard(id, { compact: true });
      cards.set(id, card);
      poseRow.append(card.el);
      const last = state.states.get(id);
      if (last) card.update(last);
    }
  }

  async function play() {
    if (!draft.frames.length) return;
    sound('click');
    await attempt(() => api('playMotion', { ...draft }, { loop, speed }));
  }

  async function startNew() {
    if (draft.frames.length && !(await confirmBox(t('teach.confirmNew')))) return;
    Object.assign(draft, newDraft());
    nameInput.value = draft.name;
    emojiBtn.textContent = draft.emoji;
    renderFilm();
  }

  async function open() {
    const motion = await attempt(() => window.playground.files('openMotion'));
    if (!motion) return;
    Object.assign(draft, { name: motion.name, emoji: motion.emoji || '🎬', frames: motion.frames });
    nameInput.value = draft.name;
    emojiBtn.textContent = draft.emoji;
    sound('success');
    renderFilm();
  }

  async function save() {
    if (!draft.frames.length) return;
    const file = await attempt(() => window.playground.files('saveMotion', draft));
    if (file) { sound('success'); toast(t('teach.saved', { file }), 'ok', '💾'); }
  }

  const flash = h('div', { class: 'camera-flash' });
  const view = h('div', { class: 'teach' }, flash,
    h('div', { class: 'hint-bar' }, h('span', {}, '💡'), h('span', {}, isSim() ? t('teach.hintSim') : t('teach.hint'))),
    h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', {}, `🧘 ${t('teach.poses')}`),
        h('div', { class: 'toolbar-group' },
          h('button', { class: 'btn', onclick: () => setHand(true) }, `✋ ${t('teach.hand')}`),
          h('button', { class: 'btn', onclick: () => setHand(false) }, `💪 ${t('teach.strong')}`),
          h('button', { class: 'btn btn-primary btn-big btn-snap', onclick: capture, title: 'Enter' }, `📸 ${t('teach.capture')}`))),
      poseRow),
    h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('div', { class: 'motion-id' }, emojiBtn, nameInput),
        h('div', { class: 'toolbar-group' },
          h('button', { class: 'btn', onclick: startNew }, `🆕 ${t('teach.new')}`),
          h('button', { class: 'btn', onclick: open }, `📂 ${t('teach.open')}`),
          h('button', { class: 'btn', onclick: save }, `💾 ${t('teach.save')}`))),
      film,
      h('div', { class: 'playbar' },
        h('button', { class: 'btn btn-primary btn-big', onclick: play }, `▶ ${t('teach.play')}`),
        loopBtn, speedRow,
        h('button', { class: 'btn btn-danger', onclick: () => { sound('boop'); attempt(() => api('stopMotion')); } }, `⏹ ${t('teach.stop')}`))));
  root.append(view);

  const onKey = (e) => {
    if (e.key === 'Enter' && !['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(document.activeElement?.tagName)) {
      e.preventDefault();
      capture();
    }
  };
  document.addEventListener('keydown', onKey);

  renderPoses();
  renderFilm();
  const offs = [
    on('states', (states) => states.forEach((s) => cards.get(s.id)?.update(s))),
    on('ids', renderPoses),
    on('meta', (id) => cards.get(id)?.refreshMeta()),
    window.playground.on('motion-frame', (index) => { current = index; renderFilm(); }),
    window.playground.on('motion-end', () => { current = -1; renderFilm(); }),
  ];
  return { unmount() { offs.forEach((off) => off()); document.removeEventListener('keydown', onKey); view.remove(); } };
}
