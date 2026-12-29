// Play: a card per servo plus a toolbar of fun moves and a big red freeze button.
import { h, attempt } from '../../common/ui.js';
import { t } from '../../common/i18n.js';
import { sound } from '../../common/sound.js';
import { api, on, playMotion, saveSettings, state } from '../state.js';
import { createServoCard } from '../widgets/servo-card.js';

const SPEEDS = [{ ms: 2000, icon: '🐢' }, { ms: 1200, icon: '🐌' }, { ms: 800, icon: '🐕' }, { ms: 400, icon: '🐇' }, { ms: 150, icon: '🚀' }];

export function mountPlay(root) {
  const cards = new Map();
  const grid = h('div', { class: 'card-grid' });

  const motionButtons = Object.entries(state.info?.builtins ?? {}).map(([name, emoji]) => h('button', {
    class: 'btn motion-btn', dataset: { motion: name },
    onclick: async () => {
      sound('click');
      await attempt(async () => playMotion(await api('builtinMotion', name), name, { speed: 1 }));
      markPlaying();
    },
  }, h('span', { class: 'motion-emoji' }, emoji), t(`motion.${name}`)));

  function markPlaying() {
    motionButtons.forEach((b) => b.classList.toggle('playing', b.dataset.motion === state.playing));
  }

  const speedRow = h('div', { class: 'speed-row', title: t('play.speed') }, h('span', { class: 'muted' }, t('play.speed')),
    SPEEDS.map((s) => h('button', {
      class: `speed ${s.ms === state.settings.speedMs ? 'active' : ''}`, title: `${s.ms / 1000}s`,
      onclick: (e) => {
        sound('click');
        state.settings.speedMs = s.ms;
        saveSettings();
        speedRow.querySelectorAll('.speed').forEach((b) => b.classList.remove('active'));
        e.currentTarget.classList.add('active');
      },
    }, s.icon)));

  const toolbar = h('div', { class: 'toolbar' },
    h('div', { class: 'toolbar-group' },
      h('button', { class: 'btn', onclick: () => { sound('click'); cards.forEach((c) => c.stopped()); attempt(() => api('center', state.settings.speedMs)); } }, `🧍 ${t('play.center')}`),
      h('button', { class: 'btn', onclick: () => { sound('click'); attempt(() => api('torque', null, false)); } }, `😴 ${t('play.relaxAll')}`),
      h('button', { class: 'btn', onclick: () => { sound('click'); attempt(() => api('torque', null, true)); } }, `💪 ${t('play.strongAll')}`),
      speedRow),
    h('button', { class: 'btn btn-danger btn-stop', title: t('play.stopHint'), onclick: () => stopAll() }, `🛑 ${t('play.stop')}`));

  const view = h('div', { class: 'play' }, toolbar,
    h('div', { class: 'motion-bar' }, h('span', { class: 'motion-title' }, `✨ ${t('play.motions')}`), motionButtons),
    grid);
  root.append(view);

  function render() {
    grid.replaceChildren();
    cards.clear();
    if (!state.ids.length) { grid.append(h('p', { class: 'empty' }, t('play.empty'))); return; }
    for (const id of state.ids) {
      const card = createServoCard(id);
      cards.set(id, card);
      grid.append(card.el);
      const last = state.states.get(id);
      if (last) card.update(last);
    }
  }

  function stopAll() {
    sound('boop');
    cards.forEach((c) => c.stopped());
    attempt(() => api('stop')); // 'motion-end' clears the mark of the playing motion
  }

  render();
  markPlaying();
  const offs = [
    on('states', (states) => states.forEach((s) => cards.get(s.id)?.update(s))),
    on('ids', render),
    on('meta', (id) => cards.get(id)?.refreshMeta()),
    on('stop-all', stopAll),
    window.playground.on('motion-end', markPlaying),
  ];
  return { unmount() { offs.forEach((off) => off()); cards.forEach((c) => c.dispose()); view.remove(); } };
}
