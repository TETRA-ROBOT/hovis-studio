// A big round dial that looks like a servo horn. 0° is straight up, positive is clockwise.
import { svg } from '../../common/ui.js';

const LIMIT = 150;
const R = 78;
const polar = (deg, r = R) => {
  const rad = (deg * Math.PI) / 180;
  return [100 + r * Math.sin(rad), 100 - r * Math.cos(rad)];
};
const arc = (from, to, r = R) => {
  const [x1, y1] = polar(from, r);
  const [x2, y2] = polar(to, r);
  const large = Math.abs(to - from) > 180 ? 1 : 0;
  const sweep = to > from ? 1 : 0;
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} ${sweep} ${x2.toFixed(2)} ${y2.toFixed(2)}`;
};

export const LED_CSS = {
  off: '#9fa0a0', red: '#ff5d5d', yellow: '#ffc531', green: '#3ccf6e',
  cyan: '#38d0f0', blue: '#4a7dff', pink: '#d36bff', white: '#c9d3ea',
};

/**
 * @param {{ size?: number, onInput?: (deg: number) => void, onCommit?: (deg: number) => void }} options
 */
export function createDial({ size = 220, onInput, onCommit } = {}) {
  const ticks = [];
  for (let deg = -LIMIT; deg <= LIMIT; deg += 30) {
    const [x1, y1] = polar(deg, R + 9);
    const [x2, y2] = polar(deg, R + (deg % 90 === 0 ? 17 : 13));
    ticks.push(svg('line', { x1, y1, x2, y2, class: deg % 90 === 0 ? 'dial-tick major' : 'dial-tick' }));
  }
  const valueArc = svg('path', { class: 'dial-value', d: arc(0, 0.01) });
  const horn = svg('g', { class: 'dial-horn' },
    svg('rect', { x: 89, y: 34, width: 22, height: 72, rx: 11, class: 'horn-body' }),
    svg('circle', { cx: 100, cy: 46, r: 3.2, class: 'horn-hole' }),
    svg('circle', { cx: 100, cy: 62, r: 3.2, class: 'horn-hole' }),
    svg('circle', { cx: 100, cy: 100, r: 15, class: 'horn-hub' }));
  const knob = svg('circle', { r: 11, class: 'dial-knob', cx: 100, cy: 100 - R });
  const label = svg('text', { x: 100, y: 182, class: 'dial-label', 'text-anchor': 'middle' }, '0°');
  const root = svg('svg', { viewBox: '0 0 200 200', width: size, height: size, class: 'dial', role: 'slider',
    'aria-valuemin': -LIMIT, 'aria-valuemax': LIMIT, tabindex: 0 },
  svg('path', { class: 'dial-track', d: arc(-LIMIT, LIMIT) }), ...ticks, valueArc, horn, knob, label);

  let dragging = false;
  let current = 0;
  let goal = null;

  const angleFromEvent = (event) => {
    const box = root.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * 200 - 100;
    const y = ((event.clientY - box.top) / box.height) * 200 - 100;
    const deg = (Math.atan2(x, -y) * 180) / Math.PI;
    return Math.round(Math.max(-LIMIT, Math.min(LIMIT, deg)));
  };

  root.addEventListener('pointerdown', (event) => {
    if (root.classList.contains('disabled')) return;
    dragging = true;
    root.setPointerCapture(event.pointerId);
    api.setGoal(angleFromEvent(event));
    onInput?.(goal);
  });
  root.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    const next = angleFromEvent(event);
    if (next !== goal) { api.setGoal(next); onInput?.(next); }
  });
  const finish = () => {
    if (!dragging) return;
    dragging = false;
    onCommit?.(goal);
  };
  root.addEventListener('pointerup', finish);
  root.addEventListener('pointercancel', finish);
  root.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 }[event.key];
    if (!step || root.classList.contains('disabled')) return;
    event.preventDefault();
    api.setGoal(Math.max(-LIMIT, Math.min(LIMIT, (goal ?? current) + step)));
    onCommit?.(goal);
  });

  const api = {
    el: root,
    isDragging: () => dragging,
    setCurrent(deg) {
      current = deg;
      horn.style.transform = `rotate(${deg}deg)`;
      valueArc.setAttribute('d', arc(0, Math.abs(deg) < 0.5 ? 0.01 : deg));
      label.textContent = `${Math.round(deg)}°`;
      root.setAttribute('aria-valuenow', Math.round(deg));
    },
    setGoal(deg) {
      goal = deg;
      knob.style.display = deg === null ? 'none' : '';
      if (deg !== null) {
        const [x, y] = polar(deg);
        knob.setAttribute('cx', x);
        knob.setAttribute('cy', y);
      }
    },
    setColor(name) { root.style.setProperty('--led', LED_CSS[name] ?? LED_CSS.off); },
    setEnabled(on) { root.classList.toggle('disabled', !on); },
  };
  api.setCurrent(0);
  api.setGoal(null);
  return api;
}
