// 📈 Live graph (HerkuleX Manager's 동작그래프): goal / trajectory / actual position, velocity,
// PWM, voltage and temperature of one servo over the last 10 seconds, plus a test motion
// A → B → C → B → A to watch the servo follow.
// One measure per chart (never two y-scales); colours are the first validated categorical slots.
import { h, attempt } from '../../common/ui.js';
import { t } from '../../common/i18n.js';
import { sound } from '../../common/sound.js';
import { api, state } from '../state.js';
import { servoPicker, numField } from './lab.js';

const WINDOW_MS = 10000;
const SERIES = { goal: '#257de0', desired: '#f47230', position: '#00b894', single: '#257de0' };
const CHARTS = [
  { key: 'position', unit: 'count', series: ['goal', 'desired', 'position'], on: true },
  { key: 'velocity', unit: 'count', series: ['velocity'], on: true },
  { key: 'pwm', unit: '', series: ['pwm'], on: true },
  { key: 'voltage', unit: 'V', series: ['voltage'], on: false },
  { key: 'temperature', unit: 'raw', series: ['temperature'], on: false },
];

export function mountGraph(root) {
  /** @type {any[]} */
  let samples = [];
  let tracing = false;
  let disposed = false;
  let paused = false;
  let hoverT = null;
  let drawQueued = false;
  let lost = 0;
  const visible = Object.fromEntries(CHARTS.map((c) => [c.key, state.labCharts?.[c.key] ?? c.on]));
  const picker = servoPicker({ selected: [state.labId], onChange: ([id]) => { state.labId = id; samples = []; if (tracing) start(); } });
  const id = () => picker.get()[0];
  const period = h('select', { class: 'select' }, [20, 30, 50, 100].map((ms) => h('option', { value: ms, selected: ms === 30 }, `${ms} ms`)));
  const traceBtn = h('button', { class: 'btn btn-primary', onclick: () => (tracing ? stop() : start()) });
  const pauseBtn = h('button', { class: 'btn', onclick: () => { paused = !paused; renderButtons(); queueDraw(); } });
  const readout = h('div', { class: 'readout mono' }, '—');
  const charts = h('div', { class: 'charts' });
  const chartEls = new Map();

  // test motion (positions in degrees, like the rest of the app)
  const pos = [numField('A (°)', -60, { min: -150, max: 150 }), numField('B (°)', 0, { min: -150, max: 150 }), numField('C (°)', 60, { min: -150, max: 150 })];
  const play = numField(t('lab.playMs'), 800, { min: 0, max: 2856, step: 50 });
  const dwell = numField(t('lab.dwellMs'), 300, { min: 0, max: 5000, step: 50 });
  let drive = 'position';
  let mode = 'S_JOG';
  const seg = (options, current, onPick) => {
    const row = h('div', { class: 'seg-row' }, options.map(([value, label]) => h('button', {
      class: `seg ${value === current ? 'active' : ''}`,
      onclick: (e) => { row.querySelectorAll('.seg').forEach((b) => b.classList.remove('active')); e.currentTarget.classList.add('active'); onPick(value); },
    }, label)));
    return row;
  };
  const driveSeg = seg([['position', t('lab.drivePosition')], ['wheel', t('lab.driveWheel')]], drive, (v) => { drive = v; updateLabels(); });
  const modeSeg = seg([['S_JOG', 'S_JOG'], ['I_JOG', 'I_JOG']], mode, (v) => { mode = v; });
  const repeatBtn = h('button', { class: 'btn btn-primary', onclick: toggleRepeat });
  let repeating = false;

  function updateLabels() {
    const wheel = drive === 'wheel';
    pos.forEach((p, i) => {
      p.el.querySelector('span').textContent = `${'ABC'[i]} ${wheel ? `(${t('lab.speed')})` : '(°)'}`;
      p.input.min = wheel ? -1023 : -150;
      p.input.max = wheel ? 1023 : 150;
    });
    repeatBtn.disabled = wheel;
  }

  async function goTo(index) {
    sound('click');
    const value = pos[index].get();
    if (drive === 'wheel') await attempt(() => api('spin', id(), value));
    else await attempt(() => api('move', id(), value, play.get()));
  }

  async function toggleRepeat() {
    if (repeating) {
      await api('stopAging').catch(() => undefined);
      repeating = false;
    } else {
      const ok = await attempt(() => api('startAging', {
        ids: [id()], angles: pos.map((p) => p.get()), playMs: [0, 1, 2].map(() => play.get()),
        leds: ['random', 'random', 'random'], dwellMs: dwell.get(), cycles: 0, mode, motionOnly: true,
      }));
      if (disposed) { api('stopAging').catch(() => undefined); return; } // left before it began
      repeating = Boolean(ok);
      if (repeating && !tracing) start();
    }
    renderButtons();
  }

  const torqueRow = h('div', { class: 'inline' },
    h('button', { class: 'btn btn-small', onclick: () => attempt(() => api('torque', id(), true)) }, `💪 ${t('card.strong')}`),
    h('button', { class: 'btn btn-small', onclick: () => attempt(() => api('writeRegister', id(), 'ram', 'torqueControl', 0x40)) }, `🛑 ${t('lab.brake')}`),
    h('button', { class: 'btn btn-small', onclick: () => attempt(() => api('torque', id(), false)) }, `😴 ${t('card.relax')}`));

  const chartToggles = h('div', { class: 'inline chart-toggles' }, CHARTS.map((c) => h('label', { class: 'check' },
    h('input', { type: 'checkbox', checked: visible[c.key], onchange: (e) => {
      visible[c.key] = e.target.checked;
      state.labCharts = { ...visible };
      buildCharts();
    } }), t(`lab.chart.${c.key}`))));

  root.append(h('div', { class: 'lab-panel' },
    picker.el,
    h('div', { class: 'lab-columns' },
      h('section', { class: 'care-card lab-side' },
        h('h3', {}, h('span', { class: 'care-emoji' }, '🎯'), t('lab.testMotion')),
        h('p', { class: 'muted small' }, t('lab.testMotionDesc')),
        driveSeg,
        h('div', { class: 'inline' }, pos.map((p, i) => h('div', { class: 'pos-col' }, p.el,
          h('button', { class: 'btn btn-small', onclick: () => goTo(i) }, `▶ ${'ABC'[i]}`)))),
        h('div', { class: 'inline' }, play.el, dwell.el),
        h('div', { class: 'field' }, h('span', {}, t('lab.protocol')), modeSeg),
        h('div', { class: 'inline' }, repeatBtn,
          h('button', { class: 'btn btn-danger', onclick: () => { sound('boop'); api('stopAging').catch(() => undefined); repeating = false; renderButtons(); api('stop').catch(() => undefined); } }, `✋ ${t('play.stop')}`)),
        h('h3', {}, h('span', { class: 'care-emoji' }, '⚙️'), t('lab.torque')),
        torqueRow),
      h('section', { class: 'care-card lab-main' },
        h('div', { class: 'lab-toolbar' }, traceBtn, pauseBtn, h('label', { class: 'field inline-field' }, h('span', {}, t('lab.period')), period)),
        chartToggles,
        readout,
        charts))));

  function renderButtons() {
    traceBtn.textContent = tracing ? `⏹ ${t('lab.traceStop')}` : `⏺ ${t('lab.traceStart')}`;
    pauseBtn.textContent = paused ? `▶ ${t('lab.resume')}` : `⏸ ${t('lab.pause')}`;
    pauseBtn.disabled = !tracing && !samples.length;
    repeatBtn.textContent = repeating ? `⏹ ${t('lab.repeatStop')}` : `🔁 ${t('lab.repeat')}`;
  }

  async function start() {
    if (id() === undefined) return;
    samples = [];
    lost = 0;
    paused = false;
    tracing = Boolean(await attempt(() => api('startTrace', id(), Number(period.value))));
    renderButtons();
  }

  async function stop() {
    tracing = false;
    await api('stopTrace').catch(() => undefined);
    renderButtons();
  }

  function buildCharts() {
    chartEls.clear();
    charts.replaceChildren(...CHARTS.filter((c) => visible[c.key]).map((c) => {
      const canvas = h('canvas', { class: 'chart-canvas', role: 'img', 'aria-label': t(`lab.chart.${c.key}`) });
      canvas.addEventListener('mousemove', (e) => {
        const r = canvas.getBoundingClientRect();
        const view = viewRange();
        hoverT = view.from + ((e.clientX - r.left - PAD.l) / (r.width - PAD.l - PAD.r)) * WINDOW_MS;
        queueDraw();
      });
      canvas.addEventListener('mouseleave', () => { hoverT = null; queueDraw(); });
      const legend = c.series.length > 1
        ? h('div', { class: 'legend' }, c.series.map((s) => h('span', { class: 'legend-item' }, h('i', { style: { background: SERIES[s] } }), t(`lab.series.${s}`))))
        : null;
      chartEls.set(c.key, canvas);
      return h('figure', { class: 'chart' }, h('figcaption', {}, h('strong', {}, t(`lab.chart.${c.key}`)), c.unit ? h('span', { class: 'muted small' }, ` (${c.unit})`) : null, legend), canvas);
    }));
    queueDraw();
  }

  const PAD = { l: 56, r: 12, t: 8, b: 22 };

  function viewRange() {
    const last = samples.length ? samples[samples.length - 1].t : 0;
    return { from: Math.max(0, last - WINDOW_MS), to: Math.max(WINDOW_MS, last) };
  }

  function queueDraw() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(() => { drawQueued = false; draw(); });
  }

  function draw() {
    const view = viewRange();
    const shown = samples.filter((s) => s.t >= view.from);
    const hover = hoverT === null ? null : nearest(shown, hoverT);
    for (const c of CHARTS) {
      const canvas = chartEls.get(c.key);
      if (canvas) drawChart(canvas, c, shown, view, hover);
    }
    const s = hover ?? samples[samples.length - 1];
    readout.textContent = s
      ? `t ${(s.t / 1000).toFixed(2)} s · goal ${s.goal} · desired ${s.desired} · pos ${s.position} · vel ${s.velocity} · PWM ${s.pwm} · ${s.voltage.toFixed(2)} V · T ${s.temperature} · err 0x${s.statusError.toString(16)}${lost ? ` · ${t('lab.lost', { n: lost })}` : ''}`
      : t('lab.noData');
  }

  function nearest(list, time) {
    let best = null;
    for (const s of list) if (!best || Math.abs(s.t - time) < Math.abs(best.t - time)) best = s;
    return best;
  }

  function drawChart(canvas, chart, shown, view, hover) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const hgt = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr); }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, hgt);
    const values = shown.flatMap((s) => chart.series.map((k) => s[k]));
    let lo = values.length ? Math.min(...values) : 0;
    let hi = values.length ? Math.max(...values) : 1;
    if (hi - lo < 1e-6) { lo -= 1; hi += 1; }
    const span = hi - lo;
    lo -= span * 0.08;
    hi += span * 0.08;
    const x = (time) => PAD.l + ((time - view.from) / WINDOW_MS) * (w - PAD.l - PAD.r);
    const y = (v) => PAD.t + (1 - (v - lo) / (hi - lo)) * (hgt - PAD.t - PAD.b);
    // recessive grid + axis labels in text ink
    ctx.strokeStyle = '#e8ecf5';
    ctx.lineWidth = 1;
    ctx.fillStyle = '#6b6f8a';
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= 3; i += 1) {
      const v = lo + ((hi - lo) * i) / 3;
      const yy = Math.round(y(v)) + 0.5;
      ctx.beginPath(); ctx.moveTo(PAD.l, yy); ctx.lineTo(w - PAD.r, yy); ctx.stroke();
      ctx.fillText(Math.abs(hi - lo) < 10 ? v.toFixed(2) : String(Math.round(v)), PAD.l - 6, yy);
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let s = Math.ceil(view.from / 2000) * 2000; s <= view.from + WINDOW_MS; s += 2000) ctx.fillText(`${s / 1000}s`, x(s), hgt - PAD.b + 6);
    // 2px lines
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    for (const key of chart.series) {
      ctx.strokeStyle = SERIES[chart.series.length > 1 ? key : 'single'];
      ctx.beginPath();
      shown.forEach((s, i) => (i ? ctx.lineTo(x(s.t), y(s[key])) : ctx.moveTo(x(s.t), y(s[key]))));
      ctx.stroke();
    }
    if (hover) {
      const hx = Math.round(x(hover.t)) + 0.5;
      ctx.strokeStyle = '#9aa0b8';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(hx, PAD.t); ctx.lineTo(hx, hgt - PAD.b); ctx.stroke();
      for (const key of chart.series) {
        ctx.fillStyle = SERIES[chart.series.length > 1 ? key : 'single'];
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(hx, y(hover[key]), 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }
  }

  const off = window.playground.on('trace', (sample) => {
    if (!tracing || paused || sample.id !== id()) return;
    if (sample.lost) { lost += 1; return; }
    samples.push(sample);
    const cutoff = sample.t - WINDOW_MS * 3;
    while (samples.length && samples[0].t < cutoff) samples.shift();
    queueDraw();
  });
  const offAging = window.playground.on('aging', (stats) => { if (!stats.running && repeating) { repeating = false; renderButtons(); } });
  const onResize = () => queueDraw();
  window.addEventListener('resize', onResize);

  updateLabels();
  renderButtons();
  buildCharts();
  start();
  return {
    unmount() {
      disposed = true;
      off(); offAging();
      window.removeEventListener('resize', onResize);
      api('stopTrace').catch(() => undefined);
      if (repeating) api('stopAging').catch(() => undefined);
    },
  };
}
