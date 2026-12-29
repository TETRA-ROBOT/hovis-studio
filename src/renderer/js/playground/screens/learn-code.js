// 📚 Lesson 3 · 💻 Programming: the packet ("a letter to the servo"), an interactive packet builder that
// uses the real src/core/herkulex.js (IPC learnPacket), then Python / Arduino examples and the Lab console.
import { h, attempt, toast } from '../../common/ui.js';
import { t } from '../../common/i18n.js';
import { sound } from '../../common/sound.js';
import { api, emit, state } from '../state.js';
import { bullets, code, grownUp, hex2, intro, learnFacts, lessonCard, para, source, table, wide } from './learn.js';

const EXAMPLES = [
  { kind: 'move', emoji: '🎯' }, { kind: 'led', emoji: '💡' }, { kind: 'torque', emoji: '💪' },
  { kind: 'stat', emoji: '📋' }, { kind: 'reboot', emoji: '🔄' },
];
const COLORS = ['green', 'blue', 'red', 'yellow', 'cyan', 'pink', 'white', 'off'];
const LETTER = [
  ['header', '📮', 'FF FF'], ['size', '📏', 'size'], ['id', '🏷️', 'ID'], ['cmd', '🛠️', 'CMD'],
  ['cs', '✅', 'CS1 CS2'], ['data', '📦', 'DATA...'],
];

export function mountCodeLesson(root) {
  const view = h('div', { class: 'learn-lesson' });
  root.append(view);
  let alive = true;

  const ready = learnFacts().then(async () => {
    if (!alive) return;
    // the default "move" example also feeds the code samples, so they show real bytes
    const sample = await api('learnPacket', 'move', { id: 1, angle: 30, seconds: 1, color: 'green', model: 'DRS-0101' });
    if (!alive) return;
    view.append(
      intro('learn.k.intro'),

      wide(lessonCard('✉️', t('learn.k.letterTitle'),
        para('learn.k.letterDesc'),
        h('div', { class: 'letter' }, LETTER.map(([key, emoji, bytes]) => h('div', { class: `letter-part f-${key}` },
          h('span', { class: 'letter-emoji' }, emoji), h('strong', { class: 'mono' }, bytes), h('span', {}, t(`learn.k.f.${key}`))))),
        bullets(['learn.k.letter1', 'learn.k.letter2', 'learn.k.letter3']),
        grownUp(
          table([t('learn.k.gField'), t('learn.k.gBytes'), t('learn.k.gValue')], [
            ['Header', '2', '0xFF 0xFF'],
            ['Packet Size', '1', t('learn.k.gSize')],
            ['pID', '1', t('learn.k.gPid')],
            ['CMD', '1', t('learn.k.gCmd')],
            ['Check Sum1', '1', '(Size ^ pID ^ CMD ^ Data[0] ^ … ^ Data[n]) & 0xFE'],
            ['Check Sum2', '1', '(~CheckSum1) & 0xFE'],
            ['Data[n]', t('learn.k.gMax216'), t('learn.k.gData')],
          ]),
          table(['CMD', t('learn.k.gRequest'), t('learn.k.gAck'), t('learn.k.gMeaning')],
            [['EEP_WRITE', 0x01], ['EEP_READ', 0x02], ['RAM_WRITE', 0x03], ['RAM_READ', 0x04], ['I_JOG', 0x05],
              ['S_JOG', 0x06], ['STAT', 0x07], ['ROLLBACK', 0x08], ['REBOOT', 0x09]].map(([name, c]) => [
              h('span', { class: 'mono' }, name), h('span', { class: 'mono' }, `0x${hex2(c)}`),
              h('span', { class: 'mono' }, `0x${hex2(c | 0x40)}`), t(`learn.k.cmd.${name}`)])),
          bullets(['learn.k.gAckPolicy', 'learn.k.gReply']),
          source('DRS-0101 manual p.18–20 (packet, checksum), p.40–41 (commands, ACK) · DRS-0602 manual p.14–15, p.19 (ACK Policy)')))),

      builder(),

      wide(lessonCard('🐍', t('learn.k.pyTitle'),
        para('learn.k.pyDesc'),
        code(pythonBuddy()),
        para('learn.k.pyRaw'),
        code(pythonRaw(sample)),
        h('p', { class: 'muted small' }, t('learn.k.pyLink'), ' ', h('span', { class: 'mono' }, 'https://github.com/TETRA-ROBOT/herkulex_buddy')))),

      wide(lessonCard('🔧', t('learn.k.arduinoTitle'),
        para('learn.k.arduinoDesc'),
        code(arduino(sample)),
        bullets(['learn.k.ard1', 'learn.k.ard2', 'learn.k.ard3']),
        grownUp(
          bullets(['learn.k.gArd1', 'learn.k.gArd2', 'learn.k.gArd3']),
          source('HerkuleX_Arduino_API.zip: HerkuleX.h, HerkuleX.cpp (movePos = S_JOG), HerkuleX_Arduino_Uno_Due.pdf p.3, p.6–9')))),

      labCard(),

      lessonCard('📚', t('learn.k.regTitle'),
        para('learn.k.regDesc'),
        table([t('learn.k.gAddr'), t('learn.k.gName'), t('learn.k.gMeaning')], [
          ['RAM 48', 'Status Error', t('learn.k.reg.48')],
          ['RAM 49', 'Status Detail', t('learn.k.reg.49')],
          ['RAM 52', 'Torque Control', t('learn.k.reg.52')],
          ['RAM 53', 'LED Control', t('learn.k.reg.53')],
          ['RAM 54', 'Voltage', t('learn.k.reg.54')],
          ['RAM 55', 'Temperature', t('learn.k.reg.55')],
          ['RAM 58', 'Calibrated Position', t('learn.k.reg.58')],
          ['EEP 4', 'Baud Rate', t('learn.k.reg.e4')],
          ['EEP 6 / RAM 0', 'ID', t('learn.k.reg.e6')],
        ].map(([a, n, m]) => [h('span', { class: 'mono' }, a), n, m])),
        source('DRS-0101 manual p.21–25, p.30 · DRS-0602 manual p.19, p.22, p.32')),
    );
  });

  return { ready, unmount() { alive = false; view.remove(); } };
}

/** Interactive packet builder: pick an example, change the numbers, watch every byte. */
function builder() {
  const s = state.learnPacket ?? (state.learnPacket = { kind: 'move', id: 1, angle: 30, seconds: 1, color: 'green', model: 'DRS-0101' });
  const out = h('div', { class: 'packet-out' });
  const inputs = h('div', { class: 'inline builder-inputs' });
  const kindRow = h('div', { class: 'seg-row' });
  let last = null;

  const num = (key, label, attrs) => h('label', { class: 'field' }, h('span', {}, label),
    h('input', { type: 'number', class: 'num-input', value: s[key], ...attrs, oninput: (e) => { s[key] = Number(e.target.value); update(); } }));

  function renderInputs() {
    kindRow.replaceChildren(...EXAMPLES.map((ex) => h('button', {
      class: `seg ${ex.kind === s.kind ? 'active' : ''}`,
      onclick: () => { sound('click'); s.kind = ex.kind; renderInputs(); update(); },
    }, `${ex.emoji} ${t(`learn.k.ex.${ex.kind}`)}`)));
    const parts = [num('id', t('learn.k.inId'), { min: 0, max: 254 })];
    if (s.kind === 'move') {
      parts.push(
        h('label', { class: 'field' }, h('span', {}, t('learn.p.model')),
          h('select', { class: 'select', onchange: (e) => { s.model = e.target.value; update(); } },
            (state.info?.models ?? ['DRS-0101']).map((m) => h('option', { value: m, selected: m === s.model }, m)))),
        num('angle', t('learn.k.inAngle'), { min: -150, max: 150, step: 5 }),
        num('seconds', t('learn.k.inSeconds'), { min: 0, max: 2.8, step: 0.1 }));
    }
    if (s.kind === 'move' || s.kind === 'led') {
      parts.push(h('label', { class: 'field' }, h('span', {}, t('learn.k.inColor')),
        h('select', { class: 'select', onchange: (e) => { s.color = e.target.value; update(); } },
          COLORS.map((c) => h('option', { value: c, selected: c === s.color }, t(`color.${c}`))))));
    }
    inputs.replaceChildren(...parts);
  }

  async function update() {
    const pkt = await attempt(() => api('learnPacket', s.kind, s));
    if (!pkt) return;
    last = pkt;
    const label = (i) => {
      if (i < 2) return ['header', t('learn.k.f.header')];
      if (i === 2) return ['size', t('learn.k.f.size')];
      if (i === 3) return ['id', t('learn.k.f.id')];
      if (i === 4) return ['cmd', pkt.cmdName];
      if (i < 7) return ['cs', i === 5 ? 'CS1' : 'CS2'];
      const part = pkt.parts[i - 7];
      return ['data', part ? t(`learn.k.part.${part.key}`) : `Data[${i - 7}]`];
    };
    const xorText = `${pkt.terms.map(hex2).join(' ^ ')} = ${hex2(pkt.xor)}`;
    out.replaceChildren(
      h('div', { class: 'bytes' }, pkt.bytes.map((b, i) => {
        const [kind, name] = label(i);
        return h('div', { class: `byte f-${kind}` }, h('strong', { class: 'mono' }, hex2(b)), h('span', {}, name));
      })),
      h('p', { class: 'packet-say' }, `🗣️ ${t(`learn.k.say.${pkt.kind}`, {
        id: pkt.id, angle: s.angle, seconds: s.seconds, color: t(`color.${s.color}`),
        position: pkt.position, playtime: pkt.playtime, ms: pkt.playtimeMs, model: pkt.model })}`),
      pkt.kind === 'move' ? h('p', { class: 'muted small' }, t('learn.k.moveMath', {
        model: pkt.model, angle: s.angle, deg: pkt.degPerCount, center: pkt.center, position: pkt.position,
        lsb: hex2(pkt.position & 0xff), msb: hex2(pkt.position >> 8), seconds: s.seconds, playtime: pkt.playtime })) : null,
      h('div', { class: 'checksum mono' },
        h('div', {}, `CS1 = (${xorText}) & FE = ${hex2(pkt.cs1)}`),
        h('div', {}, `CS2 = ~${hex2(pkt.cs1)} & FE = ${hex2(pkt.cs2)}`)),
      h('div', { class: 'inline' },
        h('code', { class: 'packet-hex mono' }, pkt.hex),
        state.connection
          ? h('button', { class: 'btn btn-primary', onclick: send }, `📨 ${t('learn.k.send')}`)
          : h('span', { class: 'muted small' }, t('learn.k.sendLater'))));
  }

  async function send() {
    if (!last) return;
    sound('click');
    const replies = await attempt(() => api('sendRaw', last.hex, 80));
    if (replies) toast(replies.length ? t('lab.replies', { n: replies.length }) : t('learn.k.sent'), 'ok', '📨');
  }

  renderInputs();
  update();
  return wide(lessonCard('🧪', t('learn.k.builderTitle'),
    para('learn.k.builderDesc'),
    kindRow, inputs, out,
    grownUp(
      bullets(['learn.k.gJog', 'learn.k.gSet', 'learn.k.gPlaytime', 'learn.k.gTorqueFirst']),
      source('DRS-0602 manual p.38–40 (S_JOG, SJOG_TAG, playtime 60 = 672 ms) · DRS-0101 manual p.30, p.44 (RAM_WRITE examples) · herkulex.js = byte-identical to the C++ driver and herkulex_buddy (test/servo/protocol_vectors.json)'))));
}

function labCard() {
  const expert = state.settings.expert;
  return lessonCard('🔬', t('learn.k.labTitle'),
    para('learn.k.labDesc'),
    expert && state.connection
      ? h('button', { class: 'btn btn-primary', onclick: () => { sound('click'); state.labPanel = 'console'; emit('go', 'lab'); } }, `🖥️ ${t('learn.k.labGo')}`)
      : h('p', { class: 'muted small' }, expert ? t('learn.k.labLater') : t('learn.k.labLocked')));
}

// ─── code samples (APIs from herkulex_buddy README / examples and HerkuleX_Arduino_API.zip) ──

function pythonBuddy() {
  return [
    'from herkulex_buddy import Buddy',
    '',
    `buddy = Buddy('COM3', ids=[1])       # ${t('learn.k.pyPort')}`,
    `buddy.color(1, 'green')             # ${t('learn.k.pyColor')}`,
    `buddy.move(1, 30, seconds=1.0)      # ${t('learn.k.pyMove')}`,
    'buddy.wait(1.2)',
    `print(buddy.state(1))               # ${t('learn.k.pyState')}`,
    `buddy.relax()                       # ${t('learn.k.pyRelax')}`,
    'buddy.close()',
  ].join('\n');
}

function pythonRaw(sample) {
  return [
    'import serial                                  # pip install pyserial',
    'from herkulex_buddy import protocol as p',
    '',
    `# ${t('learn.k.pyRawMove')}`,
    `packet = p.build_jog([p.JogTarget(1, ${sample.position}, led_bits=1)], 1000)`,
    `print(packet.hex(' ').upper())  # ${sample.hex}`,
    '',
    "port = serial.Serial('COM3', 115200, timeout=0.1)",
    `port.write(p.ram_write(1, 52, [0x60]))         # ${t('learn.k.pyTorque')}`,
    'port.write(packet)',
  ].join('\n');
}

function arduino(sample) {
  const back = 2 * sample.center - sample.position;
  return [
    '#include <HerkuleX.h>',
    '#define MOTORID 1',
    '',
    'void setup() {',
    `  HerkuleX.beginSerial1(115200);   // ${t('learn.k.ardSerial')}`,
    '  delay(10);',
    `  HerkuleX.clear(MOTORID);         // ${t('learn.k.ardClear')}`,
    `  HerkuleX.torqueOn(MOTORID);      // ${t('learn.k.ardTorque')}`,
    '}',
    '',
    'void loop() {',
    `  // DRS-0101: ${sample.center} = 0°, ${sample.position} ≈ +30°, ${back} ≈ -30°. ${sample.playtime} × 11.2 ms ≈ 1 s`,
    `  HerkuleX.movePos(MOTORID, ${sample.position}, ${sample.playtime}, HERKULEX_LED_GREEN);`,
    '  delay(1500);',
    `  HerkuleX.movePos(MOTORID, ${back}, ${sample.playtime}, HERKULEX_LED_BLUE);`,
    '  delay(1500);',
    '}',
  ].join('\n');
}
