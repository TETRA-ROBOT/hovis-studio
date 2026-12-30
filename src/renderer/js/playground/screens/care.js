// Care: check-up, name tag (ID), restart, find friends. Expert tools live in care-expert.js.
import { h, attempt, confirmBox, modal, toast } from '../../common/ui.js';
import { t } from '../../common/i18n.js';
import { sound } from '../../common/sound.js';
import { api, emit, metaOf, on, setMeta, state } from '../state.js';
import { clashSteps, idList } from '../widgets/clash.js';
import { easeVoltageButton } from '../widgets/ease-voltage.js';
import { expertCards } from './care-expert.js';

export function mountCare(root, { hooks = {} } = {}) {
  let selected = state.ids.includes(state.careId) ? state.careId : state.ids[0];
  const picker = h('div', { class: 'picker' });
  const cards = h('div', { class: 'care-grid' });
  const health = h('div', { class: 'health' });
  let verdictKey = '';          // what the check-up says now
  const view = h('div', { class: 'care' },
    h('h2', { class: 'section-title' }, `🩺 ${t('care.pick')}`), picker, cards);
  root.append(view);

  function renderPicker() {
    picker.replaceChildren(...state.ids.map((id) => h('button', {
      class: `pick ${id === selected ? 'active' : ''}`,
      onclick: () => { sound('click'); selected = id; state.careId = id; renderPicker(); renderCards(); },
    }, h('span', { class: 'pick-emoji' }, metaOf(id).emoji), h('span', {}, `#${id} ${metaOf(id).name}`))));
  }

  function renderHealth() {
    const s = state.states.get(selected);
    if (!s) { verdictKey = ''; health.replaceChildren(h('p', { class: 'muted' }, '...')); return; }
    const now = [
      h('div', { class: 'health-mood' }, s.mood),
      h('dl', { class: 'facts' },
        h('dt', {}, t('care.model')), h('dd', {}, s.model),
        h('dt', {}, `🔋 ${t('card.power')}`), h('dd', {}, `${s.voltage.toFixed(1)} V`),
        h('dt', {}, `🌡️ ${t('card.heat')}`), h('dd', {}, `${s.heatPercent}%`),
        h('dt', {}, `📐 ${t('card.angle')}`), h('dd', {}, `${Math.round(s.angle)}°`))];
    // The states come many times a second: a button that is replaced each time would miss clicks.
    const key = `${s.id}:${s.problems.join(',')}`;
    if (key === verdictKey) { now.forEach((el, i) => health.children[i].replaceWith(el)); return; }
    verdictKey = key;
    health.replaceChildren(...now, s.problems.length
      ? h('div', { class: 'problems' }, s.problems.map((c) => h('p', {}, t(`problem.${c}`))),
        h('button', { class: 'btn btn-primary', onclick: () => { sound('success'); attempt(() => api('fix', s.id)); } }, `🩹 ${t('card.fix')}`),
        easeVoltageButton(s.id, s.problems))
      : h('p', { class: 'ok-text' }, `✅ ${t('care.healthy')}`));
  }

  function idCard() {
    const input = h('input', { type: 'number', min: 0, max: 253, value: selected, class: 'num-input big' });
    const step = (d) => { input.value = Math.max(0, Math.min(253, Number(input.value) + d)); sound('tick'); };
    const apply = async () => {
      const newId = Number(input.value);
      if (newId === selected) return;
      if (!(await confirmBox(t('care.idConfirm', { old: selected, new: newId }), { emoji: '🏷️' }))) return;
      const done = await attempt(() => api('changeId', selected, newId).then(() => true));
      if (!done) return;
      const meta = state.settings.meta[selected];
      if (meta) setMeta(newId, meta);
      state.ids = state.ids.map((id) => (id === selected ? newId : id)).sort((a, b) => a - b);
      state.states.delete(selected);
      toast(t('care.idDone', { old: selected, new: newId }), 'ok', '🏷️');
      sound('success');
      selected = newId;
      emit('ids', state.ids);
      renderPicker();
      renderCards();
    };
    return card('🏷️', t('care.id'), t('care.idDesc'),
      h('div', { class: 'stepper' },
        h('button', { class: 'btn btn-round', onclick: () => step(-1) }, '−'), input,
        h('button', { class: 'btn btn-round', onclick: () => step(1) }, '+')),
      h('button', { class: 'btn btn-primary', onclick: apply }, `✨ ${t('care.idApply')}`),
      // which number belongs where in a robot kit is written in the Studio's building guide
      hooks.goTo ? h('button', { class: 'link-btn', onclick: () => { sound('click'); hooks.goTo('studio', 'build'); } }, `🔧 ${t('care.idTable')}`) : null);
  }

  function findCard() {
    const input = h('input', { type: 'number', min: 0, max: 253, value: 219, class: 'num-input' });
    const rescan = async () => {
      sound('click');
      const found = await attempt(() => api('scan', { quick: false }));
      if (!found) return;
      const clashes = await api('scanClashes').catch(() => []);
      state.ids = found.map((f) => f.id);
      emit('ids', state.ids);
      selected = state.ids[0];
      toast(t('scan.found', { n: found.length }), found.length ? 'ok' : 'warn', '🔎');
      renderPicker();
      renderCards();
      if (clashes.length) await modal({ emoji: '👯', title: t('scan.clash', { ids: idList(clashes) }), body: clashSteps() });
    };
    const add = async () => {
      const id = Number(input.value);
      const model = await attempt(() => api('addServo', id));
      if (!model) return;
      if (!state.ids.includes(id)) state.ids = [...state.ids, id].sort((a, b) => a - b);
      emit('ids', state.ids);
      toast(t('care.added', { id }), 'ok', metaOf(id).emoji);
      renderPicker();
    };
    return card('🔎', t('care.find'), t('care.findDesc'),
      h('button', { class: 'btn', onclick: rescan }, `🔭 ${t('care.rescan')}`),
      h('div', { class: 'inline' }, input, h('button', { class: 'btn', onclick: add }, `➕ ${t('care.addById')}`)));
  }

  function renderCards() {
    renderHealth();
    if (selected === undefined) {
      cards.replaceChildren(findCard());
      return;
    }
    cards.replaceChildren(
      card('🩺', t('care.health'), '', health),
      idCard(),
      card('🔄', t('care.reboot'), t('care.rebootDesc'),
        h('button', { class: 'btn', onclick: () => attempt(() => api('reboot', selected), { ok: t('care.rebootDone') }) }, `🔄 ${t('care.reboot')}`)),
      findCard(),
      ...(state.settings.expert
        ? expertCards(selected, card)
        : [card('🔒', t('settings.expert'), t('care.expertLocked'))]));
  }

  renderPicker();
  renderCards();
  const offs = [
    on('states', () => renderHealth()),
    on('meta', renderPicker),
  ];
  return { unmount() { offs.forEach((off) => off()); view.remove(); } };
}

/** A white rounded care card with an emoji title. */
function card(emoji, title, desc, ...content) {
  return h('section', { class: 'care-card' },
    h('h3', {}, h('span', { class: 'care-emoji' }, emoji), title),
    desc ? h('p', { class: 'muted' }, desc) : null,
    ...content);
}
