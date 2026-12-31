// The first screen: six steps from one servo to a whole robot, drawn as servos on one cable (HerkuleX
// servos are wired one after another). A finished step lights its servo's LED.
import { h, svg } from './common/ui.js';
import { t } from './common/i18n.js';
import { sound } from './common/sound.js';
import { prefs, save } from './common/prefs.js';
import { createMascot } from './playground/widgets/mascot.js';
import { hasRemote } from './remote-tab.js';

/** In the order a beginner goes. `to` is the screen the step happens on. */
export const STEPS = [
  { name: 'play', emoji: '🎮', to: ['play', 'play'] },
  { name: 'learn', emoji: '📚', to: ['play', 'learn'] },
  { name: 'teach', emoji: '📸', to: ['play', 'teach'] },
  { name: 'motion', emoji: '🎬', to: ['studio', 'motion'] },
  { name: 'blocks', emoji: '🧩', to: ['studio', 'blocks'] },
  { name: 'joints', emoji: '🦾', to: ['robot', 'joints'] },
];
/** For people who know what they are looking for. */
const DIRECT = [['studio', 'build', '🔧'], ['studio', 'calib', '🎯'], ['studio', 'robot', '⬇️'], ['robot', 'fleet', '🛰️'], ['play', 'care', '🛠️']];
if (hasRemote) DIRECT.unshift(['robot', 'remote', '🕹️']);

/** Pages of the makers. The QR codes are for a phone; a click opens the page on this computer. */
const LINKS = [
  ['tetra', 'https://tetra-robot.github.io/', 'tetra-robot.github.io'],
  ['hovis', 'http://www.hovis.co.kr', 'hovis.co.kr'],
  ['hyulim', 'https://hyulimatech.co.kr/', 'www.hyulimatech.co.kr'],
  ['youtube', 'https://www.youtube.com/channel/UCZTXzgIu6t9ZUQBHAdPTGMg', 'youtube.com'],
];

export const isDone = (name) => Boolean(prefs.progress?.[name]);

/** A step was done for the first time. @returns {boolean} true when it is news */
export function finish(name) {
  if (isDone(name) || !STEPS.some((s) => s.name === name)) return false;
  prefs.progress = { ...prefs.progress, [name]: true };
  save();
  return true;
}

/** A HerkuleX servo from the front: horn on top, a sticker for the step, the LED at the bottom. */
function servoPicture(number, emoji, state) {
  const holes = [0, 90, 180, 270].map((a) => svg('circle', {
    cx: 36 + 11.5 * Math.cos((a * Math.PI) / 180), cy: 36 + 11.5 * Math.sin((a * Math.PI) / 180), r: 2, class: 'hole' }));
  return svg('svg', { viewBox: '0 0 72 126', class: `servo-pic ${state}`, 'aria-hidden': 'true' },
    svg('rect', { x: 6, y: 5, width: 60, height: 116, rx: 11, class: 'case' }),
    svg('path', { d: 'M6 62 H66', class: 'seam' }),
    svg('g', { class: 'horn' },
      svg('circle', { cx: 36, cy: 36, r: 21, class: 'disc' }), ...holes,
      svg('text', { x: 36, y: 41.5, class: 'num' }, state === 'done' ? '✓' : String(number))),
    svg('rect', { x: 17, y: 67, width: 38, height: 34, rx: 8, class: 'sticker' }),
    svg('text', { x: 36, y: 91, class: 'pic' }, emoji),
    svg('circle', { cx: 36, cy: 111, r: 4.5, class: 'led' }));
}

/**
 * The cable behind the servos: it hangs a little between two of them, like the real one.
 * Drawn 100 wide per step and stretched to the row, so its lines must not scale.
 */
function cable() {
  const wires = [['#d64545', -5], ['#cfd4df', 0], ['#3f4350', 5]];
  const line = (dy) => {
    let d = `M0 ${20 + dy} L50 ${20 + dy}`;
    for (let i = 0; i < STEPS.length - 1; i += 1) d += ` Q${100 + i * 100} ${44 + dy} ${150 + i * 100} ${20 + dy}`;
    return d;
  };
  return svg('svg', { viewBox: `0 0 ${STEPS.length * 100} 60`, preserveAspectRatio: 'none', class: 'cable', 'aria-hidden': 'true' },
    wires.map(([color, dy]) => svg('path', { d: line(dy), stroke: color, 'vector-effect': 'non-scaling-stroke' })));
}

/**
 * start: play, with the servos that are connected or else with virtual ones · dance: takes the user's dance to a
 * 3D robot · real: choose a cable · hasServos: real servos are connected, and the big button must not call them virtual
 * @param {HTMLElement} root
 * @param {{ go: (area: string, tab?: string) => void, start: () => void, dance: () => void, real: () => void, hasServos: () => boolean, placeName: (p: any) => string }} o
 */
export function renderHome(root, o) {
  const done = STEPS.filter((s) => isDone(s.name)).length;
  const next = STEPS.find((s) => !isDone(s.name));
  const bori = createMascot({ size: 'large' });
  bori.setMood(done === STEPS.length ? 'wow' : 'happy');
  const says = !done ? t('home.bori.hello') : next ? t('home.bori.next', { n: done, step: t(`home.step.${next.name}`) }) : t('home.bori.all');
  const open = (step) => {
    sound('click');
    if (step.name === 'play') o.start();
    else if (step.name === 'motion') o.dance();
    else o.go(...step.to);
  };

  const last = prefs.lastPlace;
  root.replaceChildren(h('div', { class: 'home-in' },
    h('div', { class: 'home-hero' },
      h('div', { class: 'home-bori pg' }, bori.el, h('p', { class: 'home-bubble' }, says)),
      h('div', { class: 'home-words' },
        h('h1', {}, t('home.title')),
        h('p', { class: 'home-lead' }, t('home.lead')),
        h('div', { class: 'home-actions' },
          done && next
            ? h('button', { class: 'home-main', onclick: () => open(next) }, `${next.emoji} ${t('home.continue', { step: t(`home.step.${next.name}`) })}`)
            : h('button', { class: 'home-main', onclick: () => open(STEPS[0]) }, `🎮 ${o.hasServos() ? t('home.startMine') : t('home.start')}`),
          h('button', { class: 'home-second', onclick: () => { sound('click'); o.real(); } }, `🔌 ${t('home.real')}`)))),

    h('section', { class: 'home-path', 'aria-label': t('home.path') },
      cable(),
      h('ol', { class: 'home-steps' }, STEPS.map((step, i) => {
        const state = isDone(step.name) ? 'done' : step === next ? 'next' : 'later';
        return h('li', { dataset: { area: step.to[0] } }, h('button', { class: `home-step ${state}`, dataset: { step: step.name }, onclick: () => open(step) },
          servoPicture(i + 1, step.emoji, state),
          h('b', {}, t(`home.step.${step.name}`)),
          h('span', { class: 'home-desc' }, t(`home.step.${step.name}.d`)),
          state === 'later' ? null : h('span', { class: 'home-state' }, t(`home.${state}`))));
      })),
      h('div', { class: 'home-areas', 'aria-hidden': 'true' },
        [['play', 3], ['studio', 2], ['robot', 1]].map(([area, n]) => h('span', { dataset: { area }, style: { '--n': n } }, t(`area.${area}`))))),

    h('nav', { class: 'home-direct', 'aria-label': t('home.direct') }, h('span', {}, t('home.direct')),
      last && !STEPS.some((s) => s.to[1] === last.tab && s === next) && last.tab !== 'connect'
        ? h('button', { class: 'home-last', onclick: () => o.go(last.area, last.tab) }, `↩ ${t('home.last', { place: o.placeName(last) })}`) : null,
      DIRECT.map(([area, tab, emoji]) => h('button', { onclick: () => o.go(area, tab) }, `${emoji} ${o.placeName({ area, tab })}`))),

    h('section', { class: 'home-links', 'aria-label': t('home.links') },
      h('p', {}, h('b', {}, t('home.links')), h('span', {}, t('home.links.d'))),
      LINKS.map(([name, href, shown]) => h('a', { href, target: '_blank', rel: 'noopener' },
        h('img', { src: `images/qr/${name}.svg`, alt: t('home.links.qr', { name: t(`home.link.${name}`) }) }),
        h('span', {}, h('b', {}, t(`home.link.${name}`)), h('small', {}, shown)))))));
}
