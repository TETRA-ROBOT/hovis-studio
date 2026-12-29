// 📋 Register map: every EEP / RAM register by name (HerkuleX Manager's 상세속성설정),
// editable in place, RAM→EEP, and the status bits with a Clear button.
import { h, attempt, confirmBox, toast } from '../../common/ui.js';
import { t } from '../../common/i18n.js';
import { sound } from '../../common/sound.js';
import { api, state } from '../state.js';
import { servoPicker } from './lab.js';

/** Writes that can make a servo unreachable get an extra confirmation. */
const RISKY = new Set(['id', 'baud', 'ackPolicy']);

export function mountRegisters(root) {
  let memory = 'ram';
  let maps = null;
  let auto = false;
  let timer = null;
  let flags = null;
  let disposed = false;
  const picker = servoPicker({ selected: [state.labId], onChange: ([id]) => { state.labId = id; load(); } });
  const table = h('tbody');
  const flagBox = h('div', { class: 'flag-box' });
  const note = h('span', { class: 'muted small' });
  const memSeg = h('div', { class: 'seg-row' }, ['ram', 'eep'].map((m) => h('button', {
    class: `seg ${m === memory ? 'active' : ''}`,
    onclick: (e) => {
      memory = m;
      memSeg.querySelectorAll('.seg').forEach((b) => b.classList.remove('active'));
      e.currentTarget.classList.add('active');
      autoBtn.disabled = m !== 'ram';
      if (m !== 'ram') setAuto(false);
      refresh();
    },
  }, t(`care.${m}`))));
  const autoBtn = h('button', { class: 'btn btn-small', onclick: () => setAuto(!auto) }, `⏱️ ${t('lab.auto')}`);
  const id = () => picker.get()[0];

  root.append(h('div', { class: 'lab-panel' },
    picker.el,
    h('div', { class: 'lab-toolbar' }, memSeg,
      h('button', { class: 'btn btn-small', onclick: () => { sound('click'); refresh(); } }, `🔄 ${t('lab.refresh')}`),
      autoBtn,
      h('button', { class: 'btn btn-small btn-danger', onclick: ramToEep }, `💾 ${t('lab.ramToEep')}`),
      note),
    flagBox,
    h('div', { class: 'reg-wrap' }, h('table', { class: 'reg-table' },
      h('thead', {}, h('tr', {}, ['lab.addr', 'lab.name', 'lab.value', 'lab.hex', 'lab.edit'].map((k) => h('th', {}, t(k))))),
      table))));

  function setAuto(on) {
    auto = on;
    autoBtn.classList.toggle('active', on);
    clearInterval(timer);
    if (on) timer = setInterval(() => refresh(true), 500);
  }

  async function load() {
    if (id() === undefined) return;
    maps = await attempt(() => api('registerMaps', id()));
    flags ??= await attempt(() => api('statusFlags'));
    refresh();
  }

  async function refresh(quiet = false) {
    if (!maps || disposed) return;
    // Don't redraw under someone typing a new value.
    if (quiet && document.activeElement?.classList.contains('reg-input')) return;
    const result = quiet ? await api('readMemory', id(), memory).catch(() => null) : await attempt(() => api('readMemory', id(), memory));
    if (disposed) return;
    if (!result) { if (!quiet) note.textContent = t('err.no_answer'); return; }
    note.textContent = `${maps.model} · ${new Date().toLocaleTimeString()}`;
    renderFlags(memory === 'ram' ? result.values : null);
    table.replaceChildren(...maps[memory].map((entry) => row(entry, result.values[entry.key])));
  }

  function row(entry, value) {
    const hexText = (value & (entry.size === 2 ? 0xffff : 0xff)).toString(16).toUpperCase().padStart(entry.size * 2, '0');
    let edit = h('span', { class: 'muted small' }, 'R');
    if (!entry.readOnly) {
      const input = h('input', { type: 'number', class: 'num-input reg-input', value, dataset: { key: entry.key },
        onkeydown: (e) => { if (e.key === 'Enter') write(entry, Number(input.value)); } });
      edit = h('span', { class: 'inline' }, input,
        h('button', { class: 'btn btn-small', onclick: () => write(entry, Number(input.value)) }, `✍️ ${t('care.write')}`));
    }
    const desc = t(`reg.${entry.key}`);
    return h('tr', { class: entry.readOnly ? 'ro' : '' },
      h('td', { class: 'mono' }, entry.size === 2 ? `${entry.addr}-${entry.addr + 1}` : String(entry.addr)),
      h('td', {}, h('strong', {}, entry.name), desc !== `reg.${entry.key}` ? h('div', { class: 'muted small' }, desc) : null),
      h('td', { class: 'mono strong' }, String(value)),
      h('td', { class: 'mono' }, `0x${hexText}`),
      h('td', {}, edit));
  }

  async function write(entry, value) {
    if (!Number.isInteger(value)) return;
    if (RISKY.has(entry.key) && !(await confirmBox(t('lab.riskyWrite', { name: entry.name, value }), { emoji: '⚠️', danger: true }))) return;
    if (await attempt(() => api('writeRegister', id(), memory, entry.key, value).then(() => true))) {
      sound('success');
      toast(`${entry.name} = ${value}`, 'ok', '✍️');
      setTimeout(() => refresh(), 120);
    }
  }

  function renderFlags(values) {
    if (!values || !flags) { flagBox.replaceChildren(); return; }
    const chips = (list, bits, kind) => list.map((f) => h('span', { class: `flag ${bits & f.bit ? `on ${kind}` : ''}` }, f.label));
    flagBox.replaceChildren(
      h('div', { class: 'flag-row' }, h('strong', {}, 'Status Error'), ...chips(flags.error, values.statusError, 'bad')),
      h('div', { class: 'flag-row' }, h('strong', {}, 'Status Detail'), ...chips(flags.detail, values.statusDetail, 'info')),
      h('button', { class: 'btn btn-small', onclick: async () => {
        if (await attempt(() => api('clearStatus', id()).then(() => true))) { sound('success'); refresh(); }
      } }, `🧹 ${t('lab.clear')}`));
  }

  async function ramToEep() {
    if (!(await confirmBox(t('lab.ramToEepConfirm', { id: id() }), { emoji: '💾', danger: true }))) return;
    if (await attempt(() => api('ramToEep', id()).then(() => true), { ok: t('lab.ramToEepDone') })) refresh();
  }

  load();
  return { unmount() { disposed = true; clearInterval(timer); } };
}
