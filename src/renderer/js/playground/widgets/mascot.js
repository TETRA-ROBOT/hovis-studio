// Bori, the friendly robot drawn with CSS. mood: happy | think | sad | wow
import { h } from '../../common/ui.js';

export function createMascot({ size = 'large', color = 'cyan' } = {}) {
  const el = h('div', { class: `mascot mascot-${size}`, 'aria-hidden': 'true' },
    h('div', { class: 'mascot-antenna' }, h('div', { class: 'mascot-bulb' })),
    h('div', { class: 'mascot-head' },
      h('div', { class: 'mascot-eyes' }, h('div', { class: 'mascot-eye' }), h('div', { class: 'mascot-eye' })),
      h('div', { class: 'mascot-mouth' })),
    h('div', { class: 'mascot-ears' }));
  const api = {
    el,
    setMood(mood) { el.dataset.mood = mood; },
    setColor(name) { el.dataset.color = name; },
  };
  api.setMood('happy');
  api.setColor(color);
  return api;
}
