// Expert tools (shown only after the grown-up check): baud rate, factory reset, PID, registers.
import { h, attempt, confirmBox, toast } from '../../common/ui.js';
import { t } from '../../common/i18n.js';
import { sound } from '../../common/sound.js';
import { api, state } from '../state.js';

const GAIN_LABELS = { kp: 'Kp', kd: 'Kd', ki: 'Ki', velKp: 'Velocity Kp', velKi: 'Velocity Ki' };

function memoryToggle(onChange) {
  let memory = 'ram';
  const row = h('div', { class: 'seg-row' }, ['ram', 'eep'].map((m) => h('button', {
    class: `seg ${m === memory ? 'active' : ''}`,
    onclick: (e) => {
      memory = m;
      row.querySelectorAll('.seg').forEach((b) => b.classList.remove('active'));
      e.currentTarget.classList.add('active');
      onChange?.(m);
    },
  }, t(`care.${m}`))));
  return { el: row, get: () => memory };
}

function baudCard(id, card) {
  const select = h('select', { class: 'select' }, (state.info?.bauds ?? []).map((b) => h('option', { value: b, selected: b === 115200 }, `${b} bps`)));
  const apply = async () => {
    const baud = Number(select.value);
    if (!(await confirmBox(`${t('care.baudWarn')}\n#${id} → ${baud} bps`, { emoji: '⚡', danger: true }))) return;
    if (await attempt(() => api('setBaud', id, baud).then(() => true))) {
      toast(t('care.baudDone', { baud }), 'warn', '⚡');
    }
  };
  return card('⚡', t('care.baud'), t('care.baudWarn'), select, h('button', { class: 'btn btn-danger', onclick: apply }, t('care.baudApply')));
}

function factoryCard(id, card) {
  // HerkuleX Manager's "ID Skip" / "Baud Skip": keep both by default so the servo stays reachable.
  const keepId = h('input', { type: 'checkbox', checked: true });
  const keepBaud = h('input', { type: 'checkbox', checked: true });
  const reset = async () => {
    if (!(await confirmBox(t('care.factoryConfirm', { id }), { emoji: '🏭', danger: true }))) return;
    attempt(() => api('factoryReset', id, keepId.checked, keepBaud.checked), { ok: t('care.factoryDone') });
  };
  return card('🏭', t('care.factory'), t('care.factoryDesc'),
    h('label', { class: 'check' }, keepId, t('care.keepId')),
    h('label', { class: 'check' }, keepBaud, t('care.keepBaud')),
    h('button', { class: 'btn btn-danger', onclick: reset }, `🏭 ${t('care.factory')}`));
}

function gainsCard(id, card) {
  const fields = h('div', { class: 'gain-grid' });
  const inputs = {};
  const memory = memoryToggle(() => read());
  async function read() {
    const gains = await attempt(() => api('readGains', id, memory.get()));
    if (!gains) return;
    fields.replaceChildren(...Object.entries(gains).map(([key, value]) => {
      inputs[key] = h('input', { type: 'number', min: 0, max: 32767, value: value ?? '', class: 'num-input' });
      return h('label', { class: 'field' }, h('span', {}, GAIN_LABELS[key] ?? key), inputs[key]);
    }));
  }
  const write = () => {
    const gains = Object.fromEntries(Object.entries(inputs).map(([k, input]) => [k, input.value === '' ? null : Number(input.value)]));
    attempt(() => api('writeGains', id, memory.get(), gains), { ok: t('care.written') });
  };
  read();
  return card('🎛️', t('care.gains'), '', memory.el, fields,
    h('div', { class: 'inline' },
      h('button', { class: 'btn', onclick: read }, `📖 ${t('care.read')}`),
      h('button', { class: 'btn btn-primary', onclick: write }, `✍️ ${t('care.write')}`)));
}

function registerCard(id, card) {
  const memory = memoryToggle();
  const addr = h('input', { type: 'number', min: 0, max: 127, value: 52, class: 'num-input' });
  const len = h('input', { type: 'number', min: 1, max: 32, value: 14, class: 'num-input' });
  const values = h('input', { type: 'text', class: 'text-input', placeholder: '96' });
  const out = h('pre', { class: 'hexdump' }, '');
  const read = async () => {
    const bytes = await attempt(() => api('readRegisters', memory.get(), id, Number(addr.value), Number(len.value)));
    if (!bytes) return;
    sound('click');
    out.textContent = bytes.map((b, i) => `${String(Number(addr.value) + i).padStart(3)}: 0x${b.toString(16).padStart(2, '0')}  ${String(b).padStart(3)}`).join('\n');
  };
  const write = () => {
    const bytes = values.value.split(/[,\s]+/).filter(Boolean).map((v) => Number(v)).filter((v) => Number.isInteger(v) && v >= 0 && v <= 255);
    if (!bytes.length) return;
    attempt(() => api('writeRegisters', memory.get(), id, Number(addr.value), bytes), { ok: t('care.written') });
  };
  return card('🧪', t('care.registers'), '', memory.el,
    h('div', { class: 'inline' }, h('label', { class: 'field' }, h('span', {}, t('care.addr')), addr),
      h('label', { class: 'field' }, h('span', {}, t('care.len')), len),
      h('button', { class: 'btn', onclick: read }, `📖 ${t('care.read')}`)),
    h('div', { class: 'inline' }, h('label', { class: 'field grow' }, h('span', {}, t('care.values')), values),
      h('button', { class: 'btn btn-danger', onclick: write }, `✍️ ${t('care.write')}`)),
    out);
}

export function expertCards(id, card) {
  return [gainsCard(id, card), registerCard(id, card), baudCard(id, card), factoryCard(id, card)];
}
