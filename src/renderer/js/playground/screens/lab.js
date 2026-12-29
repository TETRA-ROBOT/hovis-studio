// Expert lab (shown only in expert mode): the HerkuleX Manager tools, in this app's style.
//   📋 register map · 📈 live graph · 🏋️ check-up (aging) · 🖥️ packet console
import { h } from '../../common/ui.js';
import { t } from '../../common/i18n.js';
import { sound } from '../../common/sound.js';
import { metaOf, state } from '../state.js';
import { mountRegisters } from './lab-registers.js';
import { mountGraph } from './lab-graph.js';
import { mountAging } from './lab-aging.js';
import { mountConsole } from './lab-console.js';

const PANELS = [
  { name: 'registers', emoji: '📋', mount: mountRegisters },
  { name: 'graph', emoji: '📈', mount: mountGraph },
  { name: 'aging', emoji: '🏋️', mount: mountAging },
  { name: 'console', emoji: '🖥️', mount: mountConsole },
];

export function mountLab(root) {
  let name = PANELS.some((p) => p.name === state.labPanel) ? state.labPanel : 'registers';
  let current = null;
  const nav = h('div', { class: 'seg-row lab-nav' });
  const body = h('div', { class: 'lab-body' });
  const view = h('div', { class: 'lab' }, nav, body);
  root.append(view);

  function show(next) {
    current?.unmount();
    body.replaceChildren();
    name = next;
    state.labPanel = next;
    nav.replaceChildren(...PANELS.map((p) => h('button', {
      class: `seg ${p.name === name ? 'active' : ''}`,
      onclick: () => { if (p.name !== name) { sound('click'); show(p.name); } },
    }, `${p.emoji} ${t(`lab.${p.name}`)}`)));
    current = PANELS.find((p) => p.name === name).mount(body);
  }

  show(name);
  return { unmount() { current?.unmount(); view.remove(); } };
}

/**
 * Servo chooser shared by the lab panels.
 * @param {{ multi?: boolean, selected: number[], onChange: (ids: number[]) => void }} options
 */
export function servoPicker({ multi = false, selected, onChange }) {
  const el = h('div', { class: 'picker lab-picker' });
  let chosen = selected.filter((id) => state.ids.includes(id));
  if (!chosen.length && state.ids.length) chosen = multi ? [...state.ids] : [state.ids[0]];
  const render = () => el.replaceChildren(...state.ids.map((id) => h('button', {
    class: `pick ${chosen.includes(id) ? 'active' : ''}`,
    onclick: () => {
      sound('click');
      if (multi) chosen = chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id].sort((a, b) => a - b);
      else chosen = [id];
      render();
      onChange(chosen);
    },
  }, h('span', { class: 'pick-emoji' }, metaOf(id).emoji), h('span', {}, `#${id} ${metaOf(id).name}`))));
  render();
  return { el, get: () => chosen };
}

/** Labeled number input. */
export function numField(label, value, { min, max, step = 1, width } = {}) {
  const input = h('input', { type: 'number', class: 'num-input', value, min, max, step, style: width ? { width } : undefined });
  return { el: h('label', { class: 'field' }, h('span', {}, label), input), input, get: () => Number(input.value) };
}
