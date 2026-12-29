// Small bar meters for heat / effort and a number pill for voltage.
import { h } from '../../common/ui.js';

export function createMeter(icon, label) {
  const fill = h('div', { class: 'meter-fill' });
  const value = h('span', { class: 'meter-value' }, '-');
  const el = h('div', { class: 'meter', title: label },
    h('span', { class: 'meter-icon' }, icon), h('div', { class: 'meter-bar' }, fill), value);
  return {
    el,
    set(percent, text) {
      const p = Math.max(0, Math.min(100, percent));
      fill.style.width = `${p}%`;
      fill.dataset.level = p > 85 ? 'hot' : p > 65 ? 'warm' : 'ok';
      value.textContent = text;
    },
  };
}
