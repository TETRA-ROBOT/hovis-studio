// 🖥️ Packet console (HerkuleX Manager's Debug window): every packet sent and received,
// filters, and sending a hand-made packet (raw hex, or ID + command + data with checksums filled in).
import { h, attempt, toast } from '../../common/ui.js';
import { t } from '../../common/i18n.js';
import { sound } from '../../common/sound.js';
import { api } from '../state.js';

const MAX_LINES = 1500;
const COMMANDS = [['EEP_WRITE', 0x01], ['EEP_READ', 0x02], ['RAM_WRITE', 0x03], ['RAM_READ', 0x04], ['I_JOG', 0x05], ['S_JOG', 0x06], ['STAT', 0x07], ['ROLLBACK', 0x08], ['REBOOT', 0x09]];

export function mountConsole(root) {
  /** @type {any[]} */
  let lines = [];
  const filter = { poll: false, tx: true, rx: true };
  let paused = false;
  const log = h('div', { class: 'console-log mono', role: 'log' });
  const count = h('span', { class: 'muted small' });

  const check = (key, label) => h('label', { class: 'check' },
    h('input', { type: 'checkbox', checked: filter[key], onchange: (e) => { filter[key] = e.target.checked; render(); } }), label);
  const pauseBtn = h('button', { class: 'btn btn-small', onclick: () => { paused = !paused; pauseBtn.classList.toggle('active', paused); } }, `⏸ ${t('lab.pause')}`);

  const rawInput = h('input', { type: 'text', class: 'text-input mono', placeholder: 'FF FF 07 FE 07 FE 00', onkeydown: (e) => { if (e.key === 'Enter') sendRaw(); } });
  const idInput = h('input', { type: 'number', class: 'num-input', value: 254, min: 0, max: 254 });
  const cmdSelect = h('select', { class: 'select' }, COMMANDS.map(([name, code]) => h('option', { value: code, selected: code === 0x07 }, `${name} (0x0${code.toString(16)})`)));
  const dataInput = h('input', { type: 'text', class: 'text-input mono', placeholder: '35 01 01  (RAM 0x35 LED ← green)', onkeydown: (e) => { if (e.key === 'Enter') sendCmd(); } });

  root.append(h('div', { class: 'lab-panel' },
    h('section', { class: 'care-card console-card' },
      h('div', { class: 'lab-toolbar' },
        check('poll', t('lab.showPoll')), check('tx', t('lab.showTx')), check('rx', t('lab.showRx')),
        pauseBtn,
        h('button', { class: 'btn btn-small', onclick: () => { lines = []; render(); } }, `🧹 ${t('lab.clearLog')}`),
        h('button', { class: 'btn btn-small', onclick: save }, `💾 ${t('lab.saveLog')}`),
        count),
      log),
    h('section', { class: 'care-card' },
      h('h3', {}, h('span', { class: 'care-emoji' }, '📨'), t('lab.send')),
      h('p', { class: 'muted small' }, t('lab.sendDesc')),
      h('div', { class: 'inline send-row' }, h('label', { class: 'field grow' }, h('span', {}, t('lab.rawPacket')), rawInput),
        h('button', { class: 'btn btn-danger', onclick: sendRaw }, `📤 ${t('lab.sendBtn')}`)),
      h('div', { class: 'inline send-row' },
        h('label', { class: 'field' }, h('span', {}, 'ID (254 = all)'), idInput),
        h('label', { class: 'field' }, h('span', {}, t('lab.command')), cmdSelect),
        h('label', { class: 'field grow' }, h('span', {}, t('lab.data')), dataInput),
        h('button', { class: 'btn btn-danger', onclick: sendCmd }, `📤 ${t('lab.sendBtn')}`)))));

  const time = (ms) => {
    const d = new Date(ms);
    const two = (n) => String(n).padStart(2, '0');
    return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`;
  };
  const shown = () => lines.filter((l) => (filter.poll || !l.poll) && filter[l.dir]);
  const lineText = (l) => `${time(l.t)} ${l.dir === 'tx' ? '+Send' : '-Recv'} : ${l.text}${l.valid ? '' : '  ⚠ checksum'}`;

  function render() {
    const list = shown();
    const stick = log.scrollTop + log.clientHeight >= log.scrollHeight - 30;
    log.replaceChildren(...list.slice(-400).map((l) => h('div', { class: `pkt ${l.dir} ${l.valid ? '' : 'bad'}` }, lineText(l))));
    count.textContent = t('lab.packetCount', { n: list.length });
    if (stick) log.scrollTop = log.scrollHeight;
  }

  async function sendRaw() {
    if (!rawInput.value.trim()) return;
    sound('click');
    const replies = await attempt(() => api('sendRaw', rawInput.value));
    if (replies) toast(t('lab.replies', { n: replies.length }), replies.length ? 'ok' : 'info', '📨');
  }

  async function sendCmd() {
    sound('click');
    const replies = await attempt(() => api('sendCommand', Number(idInput.value), Number(cmdSelect.value), dataInput.value));
    if (replies) toast(t('lab.replies', { n: replies.length }), replies.length ? 'ok' : 'info', '📨');
  }

  async function save() {
    const text = shown().map(lineText).join('\n');
    if (!text) { toast(t('lab.noData'), 'warn'); return; }
    const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
    const file = await attempt(() => window.playground.files('saveText', `packets-${stamp}.txt`, `${text}\n`));
    if (file) toast(t('teach.saved', { file }), 'ok', '💾');
  }

  let renderQueued = false;
  const off = window.playground.on('packets', (batch) => {
    if (paused) return;
    lines.push(...batch);
    if (lines.length > MAX_LINES) lines = lines.slice(-MAX_LINES);
    if (!renderQueued) { renderQueued = true; requestAnimationFrame(() => { renderQueued = false; render(); }); }
  });
  api('setPacketLog', true).catch(() => undefined);
  render();
  return { unmount() { off(); api('setPacketLog', false).catch(() => undefined); } };
}
