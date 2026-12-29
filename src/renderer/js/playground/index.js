// App shell: header, tabs, settings modal and wiring of main-process events into the store.
import { h, clear, modal, toast } from './ui.js';
import { t, errorText, LANGUAGES } from './i18n.js';
import { sound } from './sound.js';
import { api, applySettings, emit, isSim, loadSettings, on, saveSettings, state } from './state.js';
import { createMascot } from './widgets/mascot.js';
import { mountConnect } from './screens/connect.js';
import { mountPlay } from './screens/play.js';
import { mountTeach } from './screens/teach.js';
import { mountCare } from './screens/care.js';
import { mountLab } from './screens/lab.js';
import { mountLearn } from './screens/learn.js';

const params = new URLSearchParams(location.search);
const TABS = [
  { name: 'play', emoji: '🎮', mount: mountPlay },
  { name: 'teach', emoji: '🎬', mount: mountTeach },
  { name: 'care', emoji: '🛠️', mount: mountCare },
  { name: 'learn', emoji: '📚', mount: mountLearn, offline: true },
  { name: 'lab', emoji: '🔬', mount: mountLab, expert: true },
];
const visibleTabs = () => TABS.filter((tab) => !tab.expert || state.settings.expert);
/** Before connecting only the lessons (and a way back to the start screen) make sense. */
const navTabs = () => (state.connection ? visibleTabs() : [{ name: 'connect', emoji: '🏠' }, ...TABS.filter((tab) => tab.offline)]);

const header = h('header', { class: 'topbar' });
const main = h('main', { class: 'screen' });
document.getElementById('app').append(header, main);

let current = null;
let screenName = 'connect';

function go(name, options = {}) {
  current?.unmount();
  clear(main);
  window.scrollTo(0, 0);
  screenName = name;
  if (name === 'connect') current = mountConnect(main, { onConnected: () => go('play'), ...options });
  else {
    if (!visibleTabs().some((tab) => tab.name === name)) screenName = name = 'care';
    current = TABS.find((tab) => tab.name === name).mount(main);
  }
  renderHeader();
}

function renderHeader() {
  const mascot = createMascot({ size: 'tiny' });
  const connected = Boolean(state.connection);
  header.replaceChildren(
    h('div', { class: 'brand' }, mascot.el, h('span', {}, t('app.title'))),
    h('nav', { class: 'tabs' }, navTabs().map((tab) => h('button', {
      class: `tab ${tab.name === screenName ? 'active' : ''}`,
      onclick: () => { if (tab.name !== screenName) { sound('click'); go(tab.name); } },
    }, h('span', { class: 'tab-emoji' }, tab.emoji), t(`nav.${tab.name}`)))),
    h('div', { class: 'topbar-right' },
      connected ? h('div', { class: `conn-pill ${isSim() ? 'sim' : ''}` },
        h('span', { class: 'conn-dot' }), isSim() ? `🎮 ${t('conn.sim')}` : `🔌 ${state.connection.label}`,
        h('button', { class: 'link-btn', onclick: disconnect }, t('conn.disconnect'))) : null,
      h('button', { class: 'icon-btn big', title: t('nav.settings'), onclick: openSettings }, '⚙️')));
}

async function disconnect() {
  sound('boop');
  await api('disconnect').catch(() => undefined);
  resetConnection();
  go('connect');
}

function resetConnection() {
  state.connection = null;
  state.ids = [];
  state.states.clear();
}

async function grownUpCheck() {
  const a = 3 + Math.floor(Math.random() * 7);
  const b = 3 + Math.floor(Math.random() * 7);
  const input = h('input', { type: 'number', class: 'num-input big', autofocus: true });
  const ok = await modal({ emoji: '🧑‍🔧', title: t('settings.gate', { a, b }), body: input, buttons: [
    { label: t('common.cancel'), value: false }, { label: t('common.ok'), value: true, primary: true }] });
  if (ok && Number(input.value) === a * b) return true;
  if (ok) toast(t('settings.gateWrong'), 'warn', '🙅');
  return false;
}

function openSettings() {
  sound('click');
  const s = state.settings;
  const row = (label, control) => h('div', { class: 'setting-row' }, h('span', {}, label), control);
  const toggle = (value, onChange) => h('button', { class: `switch ${value ? 'on' : ''}`, role: 'switch', 'aria-checked': String(value),
    onclick: async (e) => { if (await onChange(!value)) { value = !value; e.currentTarget.classList.toggle('on', value); } } },
  h('span', { class: 'switch-knob' }));
  const body = h('div', { class: 'settings' },
    row(`🌏 ${t('settings.lang')}`, h('div', { class: 'seg-row' }, LANGUAGES.map((l) => h('button', {
      class: `seg ${l.code === s.lang ? 'active' : ''}`,
      onclick: () => { s.lang = l.code; changed(); document.querySelector('.modal-backdrop')?.remove(); openSettings(); },
    }, l.label)))),
    row(`🔊 ${t('settings.sound')}`, toggle(s.sound, (v) => { s.sound = v; changed(); return true; })),
    row(`🧑‍🔧 ${t('settings.expert')}`, toggle(s.expert, async (v) => {
      if (v && !(await grownUpCheck())) return false;
      s.expert = v; changed(); return true;
    })),
    h('p', { class: 'muted small' }, t('settings.expertDesc')),
    h('p', { class: 'muted small' }, `HerkuleX Playground · ${t('settings.about')}`));
  modal({ emoji: '⚙️', title: t('nav.settings'), body, buttons: [{ label: t('common.close'), value: true, primary: true }] });
}

function changed() {
  applySettings();
  saveSettings();
  emit('settings', state.settings);
  go(screenName);
}

document.addEventListener('keydown', (e) => {
  const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
  if (e.code === 'Space' && state.connection && !typing && !document.querySelector('.modal-backdrop')) {
    e.preventDefault();
    if (screenName === 'play') emit('stop-all');
    else api('stop').catch(() => undefined);
  }
});

window.playground.on('states', (states) => {
  for (const s of states) state.states.set(s.id, s);
  emit('states', states);
});
window.playground.on('disconnected', (reason) => {
  toast(errorText({ code: reason }), 'error', '🔌');
  resetConnection();
  go('connect');
});
on('connection', (connection) => { state.connection = connection; renderHeader(); });
on('go', (name) => go(name));

async function start() {
  state.info = await api('info');
  await loadSettings();
  if (params.get('shot')) window.__playground = { go, state, emit, applySettings };
  go('connect', { autoSim: params.get('sim') === '1' });
}

start();
