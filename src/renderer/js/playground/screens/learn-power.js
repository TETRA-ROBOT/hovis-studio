// 📚 Lesson 2 · ⚡ Voltage & current: what V and A mean, the right voltage per model, a power-budget
// calculator, why the voltage sags while moving, temperature, and how it shows up in the Care check-up.
import { h, attempt } from '../../common/ui.js';
import { t } from '../../common/i18n.js';
import { sound } from '../../common/sound.js';
import { api, emit, state } from '../state.js';
import { sagChart, waterArt } from '../widgets/learn-art.js';
import { bullets, grownUp, intro, learnFacts, lessonCard, para, source, table, wide } from './learn.js';

const fmtV = (v) => `${Number(v).toFixed(1).replace(/\.0$/, '')} V`;
const range = ([a, b]) => (a === b ? fmtV(a) : `${fmtV(a).replace(' V', '')} – ${fmtV(b)}`);

export function mountPowerLesson(root) {
  const view = h('div', { class: 'learn-lesson' });
  root.append(view);
  let alive = true;

  const ready = learnFacts().then((facts) => {
    if (!alive) return;
    const names = Object.keys(facts.models);
    const M = facts.models;

    view.append(
      intro('learn.p.intro'),

      lessonCard('💧', t('learn.p.vaTitle'),
        h('div', { class: 'two-col center' },
          h('div', { class: 'art-wrap narrow' }, waterArt()),
          h('div', {},
            h('p', {}, h('strong', {}, `⚡ ${t('learn.p.voltName')}`), ' ', t('learn.p.voltDesc')),
            h('p', {}, h('strong', {}, `💧 ${t('learn.p.ampName')}`), ' ', t('learn.p.ampDesc')),
            h('p', {}, h('strong', {}, `💡 ${t('learn.p.wattName')}`), ' ', t('learn.p.wattDesc'))))),

      lessonCard('🔋', t('learn.p.rightTitle'),
        para('learn.p.rightDesc'),
        table([t('learn.p.model'), t('learn.p.best'), t('learn.p.range')],
          names.map((n) => [h('strong', {}, n), fmtV(M[n].ratedV), range(M[n].inputV)])),
        h('div', { class: 'callout warn' }, `⚠️ ${t('learn.p.mixWarn')}`),
        grownUp(
          table([t('learn.p.model'), t('learn.p.range'), t('learn.p.gCurrent'), t('learn.p.gStall'), t('learn.p.gTemp')],
            names.map((n) => {
              const c = M[n].current;
              const current = c.kind === 'rated'
                ? t('learn.p.gRated', { mA: c.mA, v: c.atV, nm: c.loadNm })
                : t('learn.p.gStandby', { mA: c.mA, v: c.atV });
              return [n, range(M[n].inputV), current, `${M[n].stallNm} N·m @ ${M[n].stallAtV} V`, `${M[n].tempC[0]} – ${M[n].tempC[1]} °C`];
            })),
          bullets(['learn.p.gNoStall', 'learn.p.g0201']),
          source('DRS-0101 manual p.9 (DRS-0101/0201) · DRS-0401/0402/0601/0602 manuals p.8 · HerkuleX_Arduino_Uno_Due.pdf p.1 (7.4 V / 12 V)'))),

      calculator(names, M),

      wide(lessonCard('📉', t('learn.p.sagTitle'),
        para('learn.p.sagDesc'),
        h('div', { class: 'art-wrap' }, sagChart()),
        bullets(['learn.p.sagTip1', 'learn.p.sagTip2', 'learn.p.sagTip3']),
        grownUp(
          bullets(['learn.p.gSag1', 'learn.p.gSag2', 'learn.p.gSag3']),
          table([t('learn.p.model'), 'Min. Voltage (EEP 12 / RAM 6)', 'Max. Voltage (EEP 13 / RAM 7)', 'Max. Temperature (EEP 11 / RAM 5)', t('learn.p.gScale')],
            names.map((n) => {
              const e = M[n].eep;
              const adc = e.voltUnit === 'adc';
              return [n,
                `${adc ? `0x${e.minVoltRaw.toString(16).toUpperCase()}` : e.minVoltRaw} = ${e.minV} V`,
                `${adc ? `0x${e.maxVoltRaw.toString(16).toUpperCase()}` : e.maxVoltRaw} = ${e.maxV} V`,
                adc ? `0x${e.maxTempRaw.toString(16).toUpperCase()} ≈ ${e.maxTempC} °C` : `${e.maxTempRaw} = ${e.maxTempC} °C`,
                adc ? t('learn.p.gScaleAdc') : t('learn.p.gScaleTenth')];
            })),
          bullets(['learn.p.gEepNote']),
          source('DRS-0101 manual p.22, p.25, p.29 (V = 0.074 × ADC) · DRS-0401/0402/0601/0602 manuals p.19, p.22 (1 = 0.1 V, 1 = 1 °C), p.29 (overload)')))),

      lessonCard('🌡️', t('learn.p.heatTitle'),
        bullets(['learn.p.heat1', 'learn.p.heat2', 'learn.p.heat3'], {
          small: `${M['DRS-0101'].tempC[0]}–${M['DRS-0101'].tempC[1]}`, big: `${M['DRS-0602'].tempC[0]}–${M['DRS-0602'].tempC[1]}` })),

      careLink(facts.statusBits),
    );
  });

  return { ready, unmount() { alive = false; view.remove(); } };
}

/** Power-budget calculator (core/servo/lessons.js powerBudget through IPC). */
function calculator(names, M) {
  const s = state.learnPower ?? (state.learnPower = { model: 'DRS-0101', count: 4, mA: '', volts: '' });
  const out = h('div', { class: 'calc-out' });
  const modelSelect = h('select', { class: 'select', onchange: (e) => { s.model = e.target.value; s.mA = ''; s.volts = ''; sync(); } },
    names.map((n) => h('option', { value: n, selected: n === s.model }, n)));
  const count = h('input', { type: 'number', class: 'num-input', min: 1, max: 254, value: s.count, oninput: (e) => { s.count = Number(e.target.value); update(); } });
  const volts = h('input', { type: 'number', class: 'num-input', min: 0, max: 30, step: 0.1, oninput: (e) => { s.volts = e.target.value; update(); } });
  const mA = h('input', { type: 'number', class: 'num-input', min: 0, max: 20000, step: 10, oninput: (e) => { s.mA = e.target.value; update(); } });
  const mAHint = h('small', { class: 'muted' });

  function sync() {
    const spec = M[s.model];
    volts.value = s.volts;
    volts.placeholder = String(spec.ratedV);
    mA.value = s.mA;
    mA.placeholder = spec.current.kind === 'rated' ? String(spec.current.mA) : '?';
    mAHint.textContent = spec.current.kind === 'rated'
      ? t('learn.p.calcFromManual', { mA: spec.current.mA, v: spec.current.atV })
      : t('learn.p.calcNoManual', { mA: spec.current.mA, v: spec.current.atV });
    update();
  }

  async function update() {
    const r = await attempt(() => api('learnPower', {
      model: s.model, count: s.count, mAPerServo: s.mA === '' ? null : Number(s.mA), volts: s.volts === '' ? undefined : Number(s.volts) }));
    if (!r) return;
    const verdict = { ok: ['ok', '✅'], low: ['bad', '🪫'], high: ['bad', '🔥'], unknown: ['', '❔'] }[r.voltage];
    out.replaceChildren(
      h('div', { class: `calc-row ${verdict[0]}` }, h('span', { class: 'calc-emoji' }, verdict[1]),
        h('span', {}, t(`learn.p.calcV.${r.voltage}`, { v: r.supplyV, range: range(M[s.model].inputV) }))),
      r.totalmA === null
        ? h('div', { class: 'calc-row' }, h('span', { class: 'calc-emoji' }, '❓'),
          h('span', {}, t('learn.p.calcNeedA', { standby: r.standbymA })))
        : h('div', { class: 'calc-row big' }, h('span', { class: 'calc-emoji' }, '🔌'),
          h('span', {}, t('learn.p.calcTotal', { n: r.count, a: r.totalA, w: r.watts, v: r.supplyV }))),
      r.connectorOk === null ? null : h('div', { class: `calc-row ${r.connectorOk ? 'ok' : 'bad'}` },
        h('span', { class: 'calc-emoji' }, r.connectorOk ? '🧵' : '⚠️'),
        h('span', {}, r.connectorOk ? t('learn.p.calcConnOk') : t('learn.p.calcConnBad', { n: r.perFeed }))));
  }

  sync();
  return wide(lessonCard('🧮', t('learn.p.calcTitle'),
    para('learn.p.calcDesc'),
    h('div', { class: 'inline calc-inputs' },
      h('label', { class: 'field' }, h('span', {}, t('learn.p.model')), modelSelect),
      h('label', { class: 'field' }, h('span', {}, t('learn.p.calcCount')), count),
      h('label', { class: 'field' }, h('span', {}, t('learn.p.calcVolts')), volts),
      h('label', { class: 'field' }, h('span', {}, t('learn.p.calcmA')), mA)),
    mAHint,
    out,
    grownUp(
      bullets(['learn.p.gCalc1', 'learn.p.gCalc2', 'learn.p.gCalc3']),
      source('DRS-0101 manual p.9 (rated current), p.52–53 (connector 3 A); DRS-04xx/06xx manuals p.8 (standby current only)'))));
}

/** How these problems look in the Care tab's check-up. */
function careLink(bits) {
  const connected = Boolean(state.connection);
  return lessonCard('🩺', t('learn.p.careTitle'),
    para('learn.p.careDesc'),
    table([t('learn.p.careBit'), t('learn.p.careSays')], bits.filter((b) => ['power', 'too_hot', 'overload'].includes(b.problem)).map((b) => [
      h('span', { class: 'mono' }, `0x${b.bit.toString(16).toUpperCase().padStart(2, '0')} ${b.name}`), t(`problem.${b.problem}`)])),
    connected
      ? h('button', { class: 'btn btn-primary', onclick: () => { sound('click'); emit('go', 'care'); } }, `🩺 ${t('learn.p.careGo')}`)
      : h('p', { class: 'muted small' }, t('learn.p.careLater')),
    grownUp(
      table(['Bit', 'Status Error (RAM 48)', t('learn.p.careSays')], bits.map((b) => [
        h('span', { class: 'mono' }, `0x${b.bit.toString(16).toUpperCase().padStart(2, '0')}`), b.name, t(`problem.${b.problem}`)])),
      bullets(['learn.p.gPolicy']),
      source('DRS-0602 manual p.19 (Alarm LED / Torque Policy, 0x20 not on DRS-0602), p.32 (Status Error bits); HerkuleX_Arduino_Uno_Due.pdf p.9')));
}
