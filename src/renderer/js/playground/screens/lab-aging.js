// 🏋️ Check-up by repetition (HerkuleX Manager's 서보모터점검 / Aging): A → B → C → B → A ...
// with a tolerance check after every move, packet / motion loss counters and a CSV log.
import { h, attempt, toast } from '../../common/ui.js';
import { t } from '../../common/i18n.js';
import { sound } from '../../common/sound.js';
import { api, state } from '../state.js';
import { servoPicker, numField } from './lab.js';

const LED_CHOICES = [['random', '🎲'], [0, '⚫'], [4, '🔴'], [5, '🟡'], [1, '🟢'], [3, '🩵'], [2, '🔵'], [6, '🩷'], [7, '⚪']];

export function mountAging(root) {
  let running = false;
  let disposed = false;
  let mode = 'S_JOG';
  const picker = servoPicker({ multi: true, selected: state.ids, onChange: () => undefined });
  const angles = [numField('A (°)', -60, { min: -150, max: 150 }), numField('B (°)', 0, { min: -150, max: 150 }), numField('C (°)', 60, { min: -150, max: 150 })];
  const plays = [0, 1, 2].map((i) => numField(`${'ABC'[i]} ${t('lab.playMs')}`, 800, { min: 0, max: 2856, step: 50 }));
  const leds = [4, 1, 2].map((value) => h('select', { class: 'select' }, LED_CHOICES.map(([v, label]) => h('option', { value: v, selected: v === value }, label))));
  const tolerance = numField(t('lab.tolerance'), 3, { min: 0, max: 90, step: 0.5 });
  const dwell = numField(t('lab.dwellMs'), 300, { min: 0, max: 10000, step: 50 });
  const cycles = numField(t('lab.cycles'), 0, { min: 0, max: 1000000 });
  const motionOnly = h('input', { type: 'checkbox' });
  const modeSeg = h('div', { class: 'seg-row' }, ['S_JOG', 'I_JOG'].map((m) => h('button', {
    class: `seg ${m === mode ? 'active' : ''}`,
    onclick: (e) => { mode = m; modeSeg.querySelectorAll('.seg').forEach((b) => b.classList.remove('active')); e.currentTarget.classList.add('active'); },
  }, m)));
  const startBtn = h('button', { class: 'btn btn-primary btn-big', onclick: () => (running ? stop() : start()) });
  const stats = h('dl', { class: 'facts stats' });
  const verdict = h('p', { class: 'verdict' });

  root.append(h('div', { class: 'lab-panel' },
    h('p', { class: 'muted' }, t('lab.agingDesc')),
    picker.el,
    h('div', { class: 'lab-columns' },
      h('section', { class: 'care-card lab-side' },
        h('h3', {}, h('span', { class: 'care-emoji' }, '🧭'), t('lab.agingConfig')),
        h('div', { class: 'aging-grid' },
          ...[0, 1, 2].flatMap((i) => [angles[i].el, plays[i].el, h('label', { class: 'field' }, h('span', {}, `${'ABC'[i]} LED`), leds[i])])),
        h('div', { class: 'inline' }, tolerance.el, dwell.el, cycles.el),
        h('div', { class: 'field' }, h('span', {}, t('lab.protocol')), modeSeg),
        h('label', { class: 'check' }, motionOnly, t('lab.motionOnly')),
        h('div', { class: 'inline' }, startBtn,
          h('button', { class: 'btn', onclick: saveLog }, `💾 ${t('lab.saveLog')}`))),
      h('section', { class: 'care-card lab-main' },
        h('h3', {}, h('span', { class: 'care-emoji' }, '📊'), t('lab.results')),
        verdict, stats))));

  function render(s) {
    startBtn.textContent = running ? `⏹ ${t('lab.stop')}` : `▶ ${t('lab.start')}`;
    if (!s) { stats.replaceChildren(h('dt', {}, '—'), h('dd', {}, t('lab.noData'))); verdict.textContent = ''; return; }
    const rows = [
      ['lab.stat.elapsed', `${s.elapsedSec} s`], ['lab.stat.step', s.step || '—'],
      ['lab.stat.sent', s.sent], ['lab.stat.received', s.received], ['lab.stat.packetLoss', s.packetLoss],
      ['lab.stat.commanded', s.commanded], ['lab.stat.achieved', s.achieved], ['lab.stat.motionLoss', s.motionLoss],
      ['lab.stat.cycle', `${s.cycleSec} s`], ['lab.stat.maxError', `${s.maxErrorDeg}°`],
    ];
    stats.replaceChildren(...rows.flatMap(([k, v]) => [h('dt', {}, t(k)), h('dd', { class: 'mono' }, String(v))]));
    const bad = s.packetLoss + s.motionLoss;
    verdict.className = `verdict ${bad ? 'warn' : 'ok'}`;
    verdict.textContent = s.error ? `😥 ${s.error}` : bad ? `⚠️ ${t('lab.verdictBad', { n: bad })}` : s.commanded ? `✅ ${t('lab.verdictOk')}` : '';
  }

  async function start() {
    const ids = picker.get();
    if (!ids.length) { toast(t('err.no_servos'), 'warn'); return; }
    sound('click');
    const config = {
      ids, angles: angles.map((a) => a.get()), playMs: plays.map((p) => p.get()),
      leds: leds.map((l) => (l.value === 'random' ? 'random' : Number(l.value))),
      toleranceDeg: tolerance.get(), dwellMs: dwell.get(), cycles: cycles.get(), mode, motionOnly: motionOnly.checked,
    };
    running = Boolean(await attempt(() => api('startAging', config)));
    if (disposed) { api('stopAging').catch(() => undefined); return; } // left before it began
    render(null);
  }

  async function stop() {
    await api('stopAging').catch(() => undefined);
  }

  async function saveLog() {
    const csv = await attempt(() => api('agingCsv'));
    if (!csv) { toast(t('lab.noData'), 'warn'); return; }
    const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
    const file = await attempt(() => window.playground.files('saveText', `checkup-${stamp}.csv`, csv));
    if (file) toast(t('teach.saved', { file }), 'ok', '💾');
  }

  const off = window.playground.on('aging', (s) => {
    running = s.running;
    if (!s.running) sound(s.motionLoss || s.packetLoss ? 'error' : 'success');
    render(s);
  });
  render(null);
  return { unmount() { disposed = true; off(); if (running) api('stopAging').catch(() => undefined); } };
}
