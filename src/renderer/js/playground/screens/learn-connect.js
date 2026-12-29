// 📚 Lesson 1 · 🔌 Connecting: what you need, the cable, TX/RX crossing, chains, COM port, power-on order.
import { h } from '../../common/ui.js';
import { t } from '../../common/i18n.js';
import { wiringDiagram, connectorArt, WIRE } from '../widgets/learn-art.js';
import { bullets, grownUp, intro, learnFacts, lessonCard, para, source, steps, table, wide } from './learn.js';

export function mountConnectLesson(root) {
  const view = h('div', { class: 'learn-lesson' });
  root.append(view);
  let alive = true;

  const ready = learnFacts().then((facts) => {
    if (!alive) return;
    const { wiring: w, models } = facts;
    const kbps = (b) => (b >= 1000000 ? `${b / 1000000} M` : b >= 200000 ? `${Math.round(b / 1000)} k` : b.toLocaleString('en-US'));

    const needs = [
      ['🤖', 'learn.c.needServo'], ['🔌', 'learn.c.needAdapter'], ['🔋', 'learn.c.needPower'], ['🧵', 'learn.c.needCable'],
    ];

    view.append(
      intro('learn.c.intro'),
      wide(lessonCard('🧰', t('learn.c.needTitle'),
        h('div', { class: 'need-grid' }, needs.map(([emoji, key]) => h('div', { class: 'need' },
          h('span', { class: 'need-emoji' }, emoji), h('strong', {}, t(`${key}`)), h('span', { class: 'muted' }, t(`${key}Desc`))))),
        grownUp(
          bullets(['learn.c.gAdapter', 'learn.c.gLevel', 'learn.c.gKit', 'learn.c.gPower'], { io: w.ioVolt }),
          source('HerkuleX_Arduino_Uno_Due.pdf p.3 (5 V I/O); DRS-0602 manual p.13, p.44 (Manager Kit = RS-232 ↔ TTL, MAX3232); DRS-0101 manual p.17')))),

      wide(lessonCard('🗺️', t('learn.c.wiringTitle'),
        para('learn.c.wiringDesc'),
        h('div', { class: 'art-wrap' }, wiringDiagram()),
        h('div', { class: 'callout' }, h('strong', {}, `✕ ${t('learn.c.crossTitle')}`), ' ', t('learn.c.crossDesc')),
        grownUp(
          bullets(['learn.c.gCross', 'learn.c.gGround', 'learn.c.gNoVcc']),
          source('DRS-0101 manual p.17 · DRS-0602 manual p.13 ("TXD, RXD shown from HerkuleX perspective")')))),

      lessonCard('🔢', t('learn.c.pinTitle'),
        para('learn.c.pinDesc'),
        h('div', { class: 'art-wrap narrow' }, connectorArt()),
        table([t('learn.c.pin'), t('learn.c.signal'), t('learn.c.meaning')], w.pins.map((p) => [
          h('span', { class: 'pin-dot', style: { background: WIRE[p.name] } }, String(p.pin)), p.name, t(`learn.c.pin${p.name}`)])),
        grownUp(
          table([t('learn.c.item'), t('learn.c.value')], [
            [t('learn.c.gPitch'), `${w.pitchMm.toFixed(2)} mm`],
            [t('learn.c.gWafer'), w.wafer],
            [t('learn.c.gHousing'), w.housing],
            [t('learn.c.gRating'), `${w.connectorA} A (AC/DC)`],
            [t('learn.c.gWire'), `AWG #${w.awg[0]}–#${w.awg[1]}`],
          ]),
          source('DRS-0101 manual p.17 (pin map), p.52–53 (YW200 / YH200 connector data); DRS-0602 manual p.13, p.44'))),

      lessonCard('🚂', t('learn.c.chainTitle'),
        para('learn.c.chainDesc'),
        bullets(['learn.c.chainId', 'learn.c.chainBaud', 'learn.c.chainFactory']),
        grownUp(
          table([t('learn.c.item'), t('learn.c.value')], [
            [t('learn.c.gIdRange'), `0 – ${w.maxId}`],
            [t('learn.c.gBroadcast'), `${w.broadcastId} (0x${w.broadcastId.toString(16).toUpperCase()})`],
            [t('learn.c.gDefaultId'), `DRS-0101/0201: ${models['DRS-0101'].defaultId} · DRS-0401/0402/0601/0602: ${models['DRS-0602'].defaultId}`],
            [t('learn.c.gDefaultBaud'), `${w.defaultBaud.toLocaleString('en-US')} bps`],
            [t('learn.c.gBauds01'), w.bauds01.map(kbps).join(' / ')],
            [t('learn.c.gBauds04'), w.bauds0406.map(kbps).join(' / ')],
            [t('learn.c.gFrame'), t('learn.c.gFrameValue', { data: w.dataBits, stop: w.stopBits })],
            [t('learn.c.gJog'), t('learn.c.gJogValue', { s: w.sJogMax, i: w.iJogMax })],
          ]),
          bullets(['learn.c.gAppBaud']),
          source('DRS-0101 manual p.9, p.18, p.22, p.40 · DRS-0602 manual p.14, p.19'))),

      lessonCard('🖥️', t('learn.c.portTitle'),
        h('div', { class: 'two-col' },
          h('div', {}, h('h4', {}, '🪟 Windows'), steps(['learn.c.win1', 'learn.c.win2', 'learn.c.win3'])),
          h('div', {}, h('h4', {}, '🐧 Linux (Ubuntu)'), steps(['learn.c.lin1', 'learn.c.lin2', 'learn.c.lin3']))),
        grownUp(bullets(['learn.c.gDriver', 'learn.c.gBusy']))),

      lessonCard('🚦', t('learn.c.orderTitle'),
        steps(['learn.c.order1', 'learn.c.order2', 'learn.c.order3', 'learn.c.order4', 'learn.c.order5']),
        h('div', { class: 'callout warn' }, `⚠️ ${t('learn.c.safety')}`),
        grownUp(
          bullets(['learn.c.gOrder', 'learn.c.gBlink', 'learn.c.gParallel']),
          source('DRS-0101 manual p.3–4 (safety, battery), p.17 (LED blinks once); DRS-0602 manual p.3, p.13'))),
    );
  });

  return { ready, unmount() { alive = false; view.remove(); } };
}
