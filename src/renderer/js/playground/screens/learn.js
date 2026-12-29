// 📚 Learn: short illustrated lessons for kids, each with an "for grown-ups" part holding the details.
//   🔌 connecting · ⚡ voltage & current · 💻 programming
// The numbers come from the official manuals through src/core/servo/lessons.js (IPC learnFacts / learnPower /
// learnPacket), so this tab works with or without servos connected.
import { attempt, h } from '../../common/ui.js';
import { t } from '../../common/i18n.js';
import { sound } from '../../common/sound.js';
import { api, emit, state } from '../state.js';
import { mountConnectLesson } from './learn-connect.js';
import { mountPowerLesson } from './learn-power.js';
import { mountCodeLesson } from './learn-code.js';

const LESSONS = [
  { name: 'connect', emoji: '🔌', mount: mountConnectLesson },
  { name: 'power', emoji: '⚡', mount: mountPowerLesson },
  { name: 'code', emoji: '💻', mount: mountCodeLesson },
];

let factsCache = null;
/** Manual facts from core/servo/lessons.js (fetched once). */
export async function learnFacts() {
  factsCache ??= await api('learnFacts');
  return factsCache;
}

export function mountLearn(root) {
  let name = LESSONS.some((l) => l.name === state.learnLesson) ? state.learnLesson : 'connect';
  let current = null;   // { ready: Promise (its content is there), unmount }
  const nav = h('div', { class: 'seg-row learn-nav' });
  const body = h('div', { class: 'learn-body' });
  const view = h('div', { class: 'learn' },
    h('div', { class: 'learn-head' },
      h('h2', { class: 'section-title' }, `📚 ${t('learn.title')}`),
      h('p', { class: 'muted' }, t('learn.subtitle'))),
    nav, body);
  root.append(view);

  /** A lesson counts as read when its end was on the screen. */
  const reading = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    reading.disconnect();
    emit('event', 'lesson-read');
  });

  async function watchEnd(lesson) {
    const shown = await attempt(() => lesson.ready.then(() => true));
    if (!shown || lesson !== current) return;
    const end = h('div', { class: 'learn-end' });
    body.append(end);
    reading.observe(end);
  }

  function show(next) {
    reading.disconnect();
    current?.unmount();
    body.replaceChildren();
    emit('top');
    name = next;
    state.learnLesson = next;
    nav.replaceChildren(...LESSONS.map((l, i) => h('button', {
      class: `seg ${l.name === name ? 'active' : ''}`,
      onclick: () => { if (l.name !== name) { sound('click'); show(l.name); } },
    }, `${i + 1}. ${l.emoji} ${t(`learn.${l.name}`)}`)));
    current = LESSONS.find((l) => l.name === name).mount(body);
    watchEnd(current);
  }

  show(name);
  return { unmount() { reading.disconnect(); current?.unmount(); current = null; view.remove(); } };
}

// ─── building blocks shared by the three lessons ──────────────────────────

/** What the lesson is about, in one sentence. */
export function intro(key) {
  return h('div', { class: 'hint-bar' }, h('span', {}, '🧒'), h('span', {}, t(key)));
}

/** A white lesson card with an emoji title. */
export function lessonCard(emoji, title, ...content) {
  return h('section', { class: 'care-card learn-card' },
    h('h3', {}, h('span', { class: 'care-emoji' }, emoji), title),
    ...content);
}

/** "🧑‍🔧 For grown-ups" fold-out with the precise details. */
export function grownUp(...content) {
  return h('details', { class: 'grownup' },
    h('summary', {}, `🧑‍🔧 ${t('learn.grownUp')}`),
    h('div', { class: 'grownup-body' }, ...content));
}

export function para(key, vars, cls = '') {
  return h('p', { class: cls || null }, t(key, vars));
}

export function bullets(keys, vars = {}) {
  return h('ul', { class: 'learn-list' }, keys.map((key) => h('li', {}, t(key, vars))));
}

/** Small table; cells may be text or elements. */
export function table(headers, rows) {
  return h('div', { class: 'reg-wrap learn-table-wrap' },
    h('table', { class: 'reg-table learn-table' },
      h('thead', {}, h('tr', {}, headers.map((x) => h('th', {}, x)))),
      h('tbody', {}, rows.map((row) => h('tr', {}, row.map((cell) => h('td', {}, cell)))))));
}

/** "📖 Source: ..." line under a table. */
export function source(text) {
  return h('p', { class: 'learn-source muted small' }, `📖 ${t('learn.source')}: ${text}`);
}

/** Big numbered steps (1, 2, 3...). */
export function steps(keys, vars = {}) {
  return h('ol', { class: 'learn-steps' }, keys.map((key, i) => h('li', {},
    h('span', { class: 'step-num' }, String(i + 1)), h('span', {}, t(key, vars)))));
}

/** Lets a card span both columns of the lesson grid. */
export function wide(card) { card.classList.add('wide'); return card; }

export const code = (text) => h('pre', { class: 'learn-code mono' }, text);

/** Hex helper for the renderer (core/herkulex.js lives in Node). */
export const hex2 = (n) => Number(n).toString(16).toUpperCase().padStart(2, '0');
