// Make moves: pose the servos (by hand or dial), snap frames, then play/loop/save the motion, or see it
// on a 3D robot in the Studio.
import { h, svg, attempt, clear, confirmBox, isModalOpen, isTyping, toast } from '../../common/ui.js';
import { t } from '../../common/i18n.js';
import { sound } from '../../common/sound.js';
import { api, emit, isSim, on, playMotion, state } from '../state.js';
import { createServoCard } from '../widgets/servo-card.js';
import { LED_CSS } from '../widgets/dial.js';

const EMOJIS = ['🎬', '💃', '🕺', '🤖', '🐶', '🦖', '🚀', '🌟', '🎉', '🐙'];
const COLORS = ['keep', 'red', 'yellow', 'green', 'cyan', 'blue', 'pink', 'white', 'off'];

const newDraft = () => ({ name: t('teach.defaultName'), emoji: '🎬', frames: [], untouched: true });

/** The dance on the table stays on this computer until a new one is begun, so a reload does not lose it. */
const KEPT = 'dance';
let mine = false; // the kept dance is the one of this page. Else another tab made it, and an empty table here must not take it away
function keep({ name, emoji, frames }) {
  try {
    if (frames.length) localStorage.setItem(KEPT, JSON.stringify({ name, emoji, frames }));
    else if (mine) localStorage.removeItem(KEPT);
    mine = frames.length > 0;
  } catch { /* no room left: it lives as long as the page */ }
}
function keptDraft() {
  try {
    const { name, emoji, frames } = JSON.parse(localStorage.getItem(KEPT));
    const whole = frames.every((f) => Number.isFinite(f.seconds) && Object.values(f.angles).every(Number.isFinite));
    return whole && frames.length ? { name: String(name), emoji: String(emoji), frames, untouched: false } : null;
  } catch {
    return null; // nothing there yet
  }
}

/** What the user made last: on the table now, or kept from an earlier visit. @returns {{ name: string, emoji: string, frames: any[] } | null} */
export function lastDance() {
  const dance = state.draft?.frames.length ? state.draft : keptDraft();
  return dance && structuredClone({ name: dance.name, emoji: dance.emoji, frames: dance.frames });
}

function miniGauge(id, angle) {
  const rad = (angle * Math.PI) / 180;
  return h('div', { class: 'mini-gauge', title: `#${id}: ${Math.round(angle)}°` },
    svg('svg', { viewBox: '0 0 40 40', width: 40, height: 40 },
      svg('circle', { cx: 20, cy: 20, r: 15, class: 'mini-ring' }),
      svg('line', { x1: 20, y1: 20, x2: 20 + 13 * Math.sin(rad), y2: 20 - 13 * Math.cos(rad), class: 'mini-needle' }),
      svg('circle', { cx: 20, cy: 20, r: 3, class: 'mini-hub' })),
    h('span', {}, `${id}`));
}

export function mountTeach(root, { hooks = {} } = {}) {
  // Nothing made yet: start over, so the name is in today's language.
  if (!state.draft || (state.draft.untouched && !state.draft.frames.length)) {
    const kept = keptDraft();
    mine = Boolean(kept);
    state.draft = kept ?? newDraft();
  }
  const draft = state.draft;
  let loop = false;
  let speed = 1;
  let current = -1;
  let disposed = false;
  const cards = new Map();

  const poseRow = h('div', { class: 'pose-row' });
  const film = h('div', { class: 'film' });
  const count = h('span', { class: 'film-count' });
  const nameInput = h('input', { class: 'motion-name', value: draft.name, maxlength: 40, 'aria-label': t('teach.name'),
    oninput: (e) => { draft.name = e.target.value; draft.untouched = false; keep(draft); } });
  const emojiBtn = h('button', { class: 'avatar small', title: t('teach.emoji'), onclick: () => {
    draft.untouched = false;
    draft.emoji = EMOJIS[(EMOJIS.indexOf(draft.emoji) + 1) % EMOJIS.length];
    emojiBtn.textContent = draft.emoji;
    keep(draft);
    sound('pop');
  } }, draft.emoji);
  const loopBtn = h('button', { class: 'btn', onclick: () => { loop = !loop; loopBtn.classList.toggle('active', loop); sound('click'); } }, `🔁 ${t('teach.loop')}`);
  const speedRow = h('div', { class: 'seg-row' }, [0.5, 1, 2].map((s) => h('button', {
    class: `seg ${s === speed ? 'active' : ''}`,
    onclick: (e) => { speed = s; speedRow.querySelectorAll('.seg').forEach((b) => b.classList.remove('active')); e.currentTarget.classList.add('active'); },
  }, `×${s}`)));

  async function capture() {
    const angles = await attempt(() => api('capturePose'));
    if (disposed || !angles || !Object.keys(angles).length) return;
    sound('snap');
    flash.classList.remove('go');
    void flash.offsetWidth; // restart the CSS animation
    flash.classList.add('go');
    draft.frames.push({ seconds: 0.8, hold: 0, angles, colors: {} });
    changed(draft.frames.length - 1);
    film.scrollTo({ left: film.scrollWidth, behavior: 'smooth' }); // sideways only: the servos stay in sight for the next pose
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
      changed();
    };
    return h('div', { class: `frame ${index === current ? 'current' : ''}`, style: { '--frame-led': LED_CSS[colorOf] ?? 'transparent' } },
      h('div', { class: 'frame-num' }, index + 1),
      h('div', { class: 'frame-pose' }, Object.entries(frame.angles).map(([id, a]) => miniGauge(id, a))),
      h('label', { class: 'frame-time' }, '🐇',
        h('input', { type: 'range', min: 0.2, max: 2.8, step: 0.1, value: frame.seconds,
          oninput: (e) => { frame.seconds = Number(e.target.value); seconds.textContent = t('teach.seconds', { s: frame.seconds.toFixed(1) }); keep(draft); } }),
        '🐢', seconds),
      h('div', { class: 'frame-colors' }, COLORS.map((c) => h('button', {
        class: `color-dot tiny ${c === colorOf ? 'active' : ''} ${c === 'keep' ? 'keep' : ''}`,
        title: c === 'keep' ? t('teach.keep') : t(`color.${c}`), style: { '--dot': LED_CSS[c] ?? '#fff' },
        onclick: () => {
          frame.colors = c === 'keep' ? {} : Object.fromEntries(Object.keys(frame.angles).map((id) => [id, c]));
          changed();
        },
      }))),
      h('div', { class: 'frame-actions' },
        h('button', { class: 'icon-btn', title: t('teach.goto'), onclick: () => attempt(() => api('moveMany',
          Object.entries(frame.angles).map(([id, angle]) => ({ id: Number(id), angle, color: frame.colors?.[id] })), 600)) }, '👀'),
        h('button', { class: 'icon-btn', title: t('teach.left'), onclick: () => move(-1) }, '◀'),
        h('button', { class: 'icon-btn', title: t('teach.right'), onclick: () => move(1) }, '▶'),
        h('button', { class: 'icon-btn', title: t('teach.dup'), onclick: () => {
          draft.frames.splice(index + 1, 0, structuredClone(frame)); changed(index + 1);
        } }, '⧉'),
        h('button', { class: 'icon-btn danger', title: t('teach.delete'), onclick: () => {
          draft.frames.splice(index, 1); sound('boop'); changed();
        } }, '🗑')));
  }

  /** @param {number} [fresh] the frame that was just made pops in */
  function renderFilm(fresh = -1) {
    film.replaceChildren(...(draft.frames.length
      ? draft.frames.map(frameCard)
      : [h('p', { class: 'empty' }, `📷 ${t('teach.empty')}`)]));
    film.children[fresh]?.classList.add('fresh');
    if (tryBtn) tryBtn.hidden = !draft.frames.length;
    count.textContent = draft.frames.length ? `📷 ${t('teach.count', { n: draft.frames.length })}` : '';
  }

  /** The dance is another one now. Only then it is kept: a second tab that just shows it must not put an older one back. @param {number} [fresh] */
  function changed(fresh) {
    renderFilm(fresh);
    keep(draft);
  }

  /** While playing only the frame moves on; drawing the film again would take a slider out of the user's hand. */
  function markFrame(index) {
    current = index;
    [...film.querySelectorAll('.frame')].forEach((el, i) => el.classList.toggle('current', i === current));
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

  /** Nothing to play or save: then it says how to begin. */
  function nothingYet() {
    if (draft.frames.length) return false;
    toast(t('teach.empty'), 'info', '📷');
    return true;
  }

  async function play() {
    if (nothingYet()) return;
    sound('click');
    await attempt(async () => {
      await playMotion(motion(), 'draft', { loop, speed });
      emit('event', 'motion-played');
    });
  }

  async function startNew() {
    if (draft.frames.length && !(await confirmBox(t('teach.confirmNew')))) return;
    Object.assign(draft, newDraft());
    nameInput.value = draft.name;
    emojiBtn.textContent = draft.emoji;
    clear(offer);
    changed();
  }

  async function open() {
    const opened = await attempt(() => window.playground.files('openMotion'));
    if (!opened) return;
    Object.assign(draft, { name: opened.name, emoji: opened.emoji || '🎬', frames: opened.frames, untouched: false });
    nameInput.value = draft.name;
    emojiBtn.textContent = draft.emoji;
    clear(offer);
    sound('success');
    changed();
  }

  async function save() {
    if (nothingYet()) return;
    const file = await attempt(() => window.playground.files('saveMotion', motion()));
    if (!file) return;
    sound('success');
    toast(t('teach.saved', { file }), 'ok', '💾');
    emit('event', 'motion-saved');
    offer3d();
  }

  // ─── on a 3D robot (when the app around the playground has one) ───
  const motion = () => structuredClone({ name: draft.name, emoji: draft.emoji, frames: draft.frames });
  const try3d = () => { sound('click'); clear(offer); hooks.openInStudio(motion()); };
  const tryBtn = hooks.openInStudio ? h('button', { class: 'btn btn-big btn-3d', onclick: try3d }, `🤖 ${t('teach.try3d')}`) : null;
  const offer = h('div', { class: 'offer', role: 'status' });

  /** A first saved motion is a good moment to say so, once; the button next to "play" stays anyway. */
  function offer3d() {
    if (!hooks.openInStudio || state.offered3d) return;
    state.offered3d = true;
    offer.append(h('span', {}, `✨ ${t('teach.offer3d')}`),
      h('button', { class: 'btn btn-small btn-primary', onclick: try3d }, `🤖 ${t('teach.try3d')}`),
      h('button', { class: 'btn btn-small', onclick: () => { sound('click'); clear(offer); } }, t('teach.offerLater')));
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
      offer,
      film),
    h('div', { class: 'playbar' },
      h('button', { class: 'btn btn-primary btn-big', onclick: play }, `▶ ${t('teach.play')}`),
      tryBtn,
      loopBtn, speedRow,
      h('button', { class: 'btn btn-danger', onclick: () => { sound('boop'); attempt(() => api('stopMotion')); } }, `⏹ ${t('teach.stop')}`),
      count));
  root.append(view);

  // Enter = snap, so both hands can hold the servos; a focused button or text box keeps its own Enter.
  const onKey = (e) => {
    if (e.key !== 'Enter' || e.repeat || isModalOpen() || isTyping() || document.activeElement?.tagName === 'BUTTON') return;
    e.preventDefault();
    capture();
  };
  document.addEventListener('keydown', onKey);

  renderPoses();
  renderFilm();
  const offs = [
    on('states', (states) => states.forEach((s) => cards.get(s.id)?.update(s))),
    on('ids', renderPoses),
    on('meta', (id) => cards.get(id)?.refreshMeta()),
    window.playground.on('motion-frame', (index) => { if (!state.playing || state.playing === 'draft') markFrame(index); }), // not the frames of a built-in dance
    window.playground.on('motion-end', () => markFrame(-1)),
  ];
  return { unmount() { disposed = true; offs.forEach((off) => off()); cards.forEach((c) => c.dispose()); document.removeEventListener('keydown', onKey); view.remove(); } };
}
