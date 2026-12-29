// Inline SVG drawings for the 📚 Learn tab (no image files: the CSP only allows 'self' and data:).
// Pin order and the TX/RX crossing follow the HerkuleX manuals (DRS-0101 p.17, DRS-0602 p.13):
//   1 GND · 2 VDD · 3 TXD · 4 RXD, TXD/RXD named from the servo's side.
import { svg } from '../../common/ui.js';
import { t } from '../../common/i18n.js';

export const WIRE = { GND: '#2b2d42', VDD: '#ff6b6b', TXD: '#4dabf7', RXD: '#2fb866' };
const PIN_Y = [90, 115, 140, 165];   // pins 1..4 on every servo connector
const PIN_NAMES = ['GND', 'VDD', 'TXD', 'RXD'];

const text = (x, y, content, cls = 'art-text', extra = {}) => svg('text', { x, y, class: cls, ...extra }, content);
const line = (d, color, extra = {}) => svg('path', { d, class: 'art-wire', stroke: color, ...extra });

function servo(x, id, { labels = false } = {}) {
  const w = 120;
  const hx = labels ? x + 90 : x + w / 2; // keep the horn clear of the pin labels
  return svg('g', { class: 'art-servo' },
    svg('rect', { x, y: 60, width: w, height: 130, rx: 18, class: 'art-box' }),
    svg('circle', { cx: hx, cy: 110, r: labels ? 20 : 28, class: 'art-horn' }),
    svg('circle', { cx: hx, cy: 110, r: 7, class: 'art-hub' }),
    text(hx, 176, `ID ${id}`, 'art-text art-strong', { 'text-anchor': 'middle' }),
    // two identical connectors, one on each side
    ...[x, x + w].flatMap((px) => PIN_Y.map((py, i) => svg('rect', {
      x: px - 5, y: py - 5, width: 10, height: 10, rx: 2, fill: WIRE[PIN_NAMES[i]], class: 'art-pin',
    }))),
    ...(labels ? PIN_Y.map((py, i) => text(x + 10, py + 4, `${i + 1} ${PIN_NAMES[i]}`, 'art-text art-tiny')) : []));
}

/** Computer → USB-serial adapter → servo 1 → servo 2, with a separate power supply on the chain. */
export function wiringDiagram() {
  const ax = 170; // adapter
  const s1 = 390;
  const s2 = 590;
  return svg('svg', { viewBox: '0 0 800 300', class: 'art wiring', role: 'img', 'aria-label': t('learn.c.wiringAlt') },
    // computer
    svg('rect', { x: 14, y: 72, width: 112, height: 76, rx: 10, class: 'art-box' }),
    svg('rect', { x: 24, y: 82, width: 92, height: 56, rx: 4, class: 'art-screen' }),
    svg('path', { d: 'M4 160 L136 160 L126 148 L14 148 Z', class: 'art-box' }),
    text(70, 186, t('learn.c.artPc'), 'art-text art-strong', { 'text-anchor': 'middle' }),
    // USB cable
    line(`M126 120 C150 120 150 120 ${ax} 120`, '#9aa5c4', { 'stroke-width': 7 }),
    text(148, 108, 'USB', 'art-text art-tiny', { 'text-anchor': 'middle' }),
    // adapter
    svg('rect', { x: ax, y: 70, width: 110, height: 112, rx: 12, class: 'art-adapter' }),
    text(ax + 8, 62, t('learn.c.artAdapter'), 'art-text art-strong'),
    text(ax + 8, 205, t('learn.c.artLevel'), 'art-text art-tiny'),
    ...[['GND', PIN_Y[0]], ['TX', PIN_Y[2]], ['RX', PIN_Y[3]]].map(([name, y]) => text(ax + 100, y + 4, name, 'art-text art-tiny', { 'text-anchor': 'end' })),
    text(ax + 100, PIN_Y[1] + 4, t('learn.c.artNoVcc'), 'art-text art-tiny art-muted', { 'text-anchor': 'end' }),
    // adapter → servo 1: GND straight, TX → RXD and RX ← TXD cross
    line(`M${ax + 110} ${PIN_Y[0]} L${s1} ${PIN_Y[0]}`, WIRE.GND),
    line(`M${ax + 110} ${PIN_Y[2]} C${ax + 165} ${PIN_Y[2]} ${s1 - 55} ${PIN_Y[3]} ${s1} ${PIN_Y[3]}`, WIRE.RXD),
    line(`M${ax + 110} ${PIN_Y[3]} C${ax + 165} ${PIN_Y[3]} ${s1 - 55} ${PIN_Y[2]} ${s1} ${PIN_Y[2]}`, WIRE.TXD),
    svg('circle', { cx: (ax + 110 + s1) / 2, cy: (PIN_Y[2] + PIN_Y[3]) / 2, r: 15, class: 'art-callout' }),
    text((ax + 110 + s1) / 2, (PIN_Y[2] + PIN_Y[3]) / 2 + 5, '✕', 'art-text art-strong', { 'text-anchor': 'middle' }),
    text((ax + 110 + s1) / 2, 214, t('learn.c.artCross'), 'art-text art-tiny art-accent', { 'text-anchor': 'middle' }),
    // servo 1 → servo 2: four straight wires (same pin map on every connector)
    ...PIN_Y.map((y, i) => line(`M${s1 + 120} ${y} L${s2} ${y}`, WIRE[PIN_NAMES[i]])),
    text((s1 + 120 + s2) / 2, 60, t('learn.c.artChain'), 'art-text art-tiny', { 'text-anchor': 'middle' }),
    servo(s1, 1, { labels: true }),
    servo(s2, 2),
    // power supply into the spare connector at the end of the chain
    line(`M${s2 + 120} ${PIN_Y[1]} L${s2 + 150} ${PIN_Y[1]} L${s2 + 150} 222 L${s2 + 50} 222 L${s2 + 50} 238`, WIRE.VDD),
    line(`M${s2 + 120} ${PIN_Y[0]} L${s2 + 172} ${PIN_Y[0]} L${s2 + 172} 230 L${s2 + 100} 230 L${s2 + 100} 238`, WIRE.GND),
    svg('rect', { x: s2 + 20, y: 238, width: 110, height: 50, rx: 10, class: 'art-battery' }),
    text(s2 + 50, 256, '+', 'art-text art-strong', { 'text-anchor': 'middle' }),
    text(s2 + 100, 256, '−', 'art-text art-strong', { 'text-anchor': 'middle' }),
    text(s2 + 75, 280, t('learn.c.artPower'), 'art-text art-tiny', { 'text-anchor': 'middle' }),
    // legend
    ...PIN_NAMES.map((name, i) => svg('g', {},
      svg('rect', { x: 14 + i * 74, y: 250, width: 16, height: 8, rx: 3, fill: WIRE[name] }),
      text(36 + i * 74, 259, `${i + 1} ${name}`, 'art-text art-tiny'))),
    text(14, 284, t('learn.c.artLegend'), 'art-text art-tiny art-muted'));
}

/** One HerkuleX connector seen from the front, with the pin table colours. */
export function connectorArt() {
  return svg('svg', { viewBox: '0 0 260 120', class: 'art connector', role: 'img', 'aria-label': 'HerkuleX connector: 1 GND, 2 VDD, 3 TXD, 4 RXD' },
    svg('rect', { x: 20, y: 20, width: 220, height: 56, rx: 10, class: 'art-box' }),
    svg('rect', { x: 110, y: 10, width: 40, height: 12, rx: 3, class: 'art-box' }),
    ...PIN_NAMES.flatMap((name, i) => [
      svg('rect', { x: 36 + i * 52, y: 32, width: 32, height: 32, rx: 6, fill: WIRE[name] }),
      text(52 + i * 52, 54, String(i + 1), 'art-text art-strong art-on-dark', { 'text-anchor': 'middle' }),
      text(52 + i * 52, 98, name, 'art-text art-strong', { 'text-anchor': 'middle' }),
    ]),
    text(130, 116, t('learn.c.pitch'), 'art-text art-tiny art-muted', { 'text-anchor': 'middle' }));
}

/**
 * Why the voltage drops while servos move. Purely qualitative (no numbers): the line dips during
 * each move, and a big dip crosses the Min. Voltage line → VIn error.
 */
export function sagChart() {
  const W = 520;
  const top = 50;
  const minLine = 128;
  const points = [[40, top], [110, top], [125, 88], [180, 92], [195, top], [270, top], [285, 112], [300, 150], [350, 146], [365, top], [500, top]];
  return svg('svg', { viewBox: `0 0 ${W} 210`, class: 'art sag', role: 'img', 'aria-label': t('learn.p.sagAlt') },
    svg('rect', { x: 112, y: 20, width: 80, height: 160, class: 'art-move' }),
    svg('rect', { x: 272, y: 20, width: 100, height: 160, class: 'art-move' }),
    text(152, 36, t('learn.p.sagMove1'), 'art-text art-tiny', { 'text-anchor': 'middle' }),
    text(322, 36, t('learn.p.sagMove2'), 'art-text art-tiny', { 'text-anchor': 'middle' }),
    svg('line', { x1: 40, y1: 180, x2: 500, y2: 180, class: 'art-axis' }),
    svg('line', { x1: 40, y1: 20, x2: 40, y2: 180, class: 'art-axis' }),
    text(46, 196, t('learn.p.sagTime'), 'art-text art-tiny'),
    text(46, top - 8, t('learn.p.sagVolt'), 'art-text art-tiny'),
    svg('line', { x1: 40, y1: minLine, x2: 500, y2: minLine, class: 'art-limit' }),
    text(498, minLine - 6, t('learn.p.sagMin'), 'art-text art-tiny art-accent', { 'text-anchor': 'end' }),
    svg('polyline', { points: points.map((p) => p.join(',')).join(' '), class: 'art-volt' }),
    svg('circle', { cx: 300, cy: 150, r: 9, class: 'art-error' }),
    text(310, 172, t('learn.p.sagError'), 'art-text art-tiny art-accent'));
}

/** Water-pipe picture for voltage (push) and current (flow). */
export function waterArt() {
  return svg('svg', { viewBox: '0 0 300 130', class: 'art water', role: 'img', 'aria-label': t('learn.p.waterAlt') },
    svg('rect', { x: 14, y: 14, width: 70, height: 96, rx: 10, class: 'art-tank' }),
    svg('rect', { x: 18, y: 40, width: 62, height: 66, rx: 6, class: 'art-water' }),
    text(49, 32, '⚡V', 'art-text art-strong', { 'text-anchor': 'middle' }),
    svg('rect', { x: 84, y: 86, width: 170, height: 18, rx: 6, class: 'art-pipe' }),
    ...[110, 150, 190, 230].map((x) => svg('path', { d: `M${x} 95 l14 0 m-6 -5 l6 5 l-6 5`, class: 'art-flow' })),
    text(170, 78, t('learn.p.waterFlow'), 'art-text art-tiny', { 'text-anchor': 'middle' }),
    text(276, 100, '⚙️', 'art-text', { 'text-anchor': 'middle', 'font-size': 26 }));
}
