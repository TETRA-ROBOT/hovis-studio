// The frame around everything: the four areas from first steps to a real robot, their tabs, the
// one place that shows every connection, language and settings.
import { h } from './common/ui.js';
import { t, language, onLanguage } from './common/i18n.js';
import { sound } from './common/sound.js';
import { prefs, save as savePrefs, on as onPrefs } from './common/prefs.js';
import { openSettings, settingRow } from './common/settings.js';
import { createMascot } from './playground/widgets/mascot.js';
import { hasRemote, showRemote } from './remote-tab.js';

const $ = (id) => document.getElementById(id);

/** The order is the way a beginner goes: play, build something in 3D, then a whole robot. */
const AREAS = [
  { name: 'home', emoji: '🏠' },
  { name: 'play', emoji: '🎮' },
  { name: 'studio', emoji: '🛠️', tabs: [['build', '🔧'], ['motion', '🎬'], ['blocks', '🧩'], ['robot', '⬇️'], ['calib', '🎯']] },
  { name: 'robot', emoji: '🦾', tabs: [['joints', '🎚️'], ['fleet', '🛰️']] },
];
/** Only a phone can be the remote control in somebody's hand. */
if (hasRemote) AREAS[3].tabs.push(['remote', '🕹️']);
/** Tabs that work on the Studio's robot model and its DRC-005T connection. */
const MODEL_TABS = ['build', 'motion', 'blocks', 'robot', 'calib'];

export const areaOf = (tab) => AREAS.find((a) => a.tabs?.some(([name]) => name === tab))?.name ?? 'play';

const shell = {
  area: 'home',
  tab: null,
  /** @type {any} what main.js plugs in: playground, showTab, connections(), ... */
  parts: null,
};
export const place = () => ({ area: shell.area, tab: shell.area === 'play' ? shell.parts?.playground.current() : shell.tab });

export const placeName = ({ area, tab }) => {
  if (area === 'play') return tab && tab !== 'connect' ? t(`nav.${tab}`) : t('area.play');
  return tab ? t(`tab.${tab}`) : t(`area.${area}`);
};

/**
 * Goes to a screen: go('home'), go('play', 'teach'), go('studio', 'motion'), go('robot', 'joints').
 * @param {string} area @param {string} [tab] @param {{ autoSim?: boolean }} [options] autoSim: the playground starts its virtual servos at once
 */
export function go(area, tab, options) {
  const known = AREAS.find((a) => a.name === area) ?? AREAS[0];
  const { playground, showTab } = shell.parts;
  if (shell.area === 'play' && known.name !== 'play') playground.hide();
  shell.area = known.name;
  if (known.tabs) shell.tab = known.tabs.some(([name]) => name === tab) ? tab : prefs.lastTab?.[known.name] ?? known.tabs[0][0];
  else shell.tab = null;

  document.body.dataset.area = shell.area;
  for (const a of ['home', 'play']) $(`area-${a}`).classList.toggle('hidden', a !== shell.area);
  const remote = shell.tab === 'remote';
  $('area-studio').classList.toggle('hidden', !known.tabs || remote);
  showTab(remote ? null : shell.tab);
  showRemote(remote);
  if (shell.area === 'play') playground.show(tab, options);
  if (shell.area === 'home') shell.parts.renderHome();
  if (known.tabs) prefs.lastTab = { ...prefs.lastTab, [known.name]: shell.tab };
  remember();
  render();
}

/** So the home screen can offer the way back to where somebody was. */
function remember() {
  if (shell.area === 'home') return;
  prefs.lastPlace = place();
  savePrefs();
}

/** Something inside the playground changed (its screen, its tabs or its connection). */
export function refresh() {
  if (shell.area === 'play') remember();
  if (shell.area === 'home') shell.parts.renderHome(); // its big button says whose servos it opens
  render();
}

/* ---------- header and tabs ---------- */

function render() {
  $('brand').title = t('area.home');
  $('areas').setAttribute('aria-label', 'HOVIS Studio');
  $('areas').replaceChildren(...AREAS.map((a) => h('button', {
    class: `area-tab ${a.name === shell.area ? 'active' : ''}`, dataset: { go: a.name },
    'aria-current': a.name === shell.area ? 'page' : null,
    onclick: () => { if (a.name !== shell.area) { sound('click'); go(a.name); } },
  }, h('span', { class: 'emoji' }, a.emoji), t(`area.${a.name}`))));

  const { playground } = shell.parts;
  const tabs = shell.area === 'play'
    ? playground.tabs().map((x) => ({ name: x.name, emoji: x.emoji, label: x.label ?? t(`nav.${x.name}`) }))
    : (AREAS.find((a) => a.name === shell.area).tabs ?? []).map(([name, emoji]) => ({ name, emoji, label: t(`tab.${name}`) }));
  const current = place().tab;
  $('subnav').classList.toggle('hidden', shell.area === 'home');
  $('subtabs').replaceChildren(...tabs.map((x) => h('button', {
    class: `sub-tab ${x.name === current ? 'active' : ''}`, dataset: { tab: x.name }, 'aria-current': x.name === current ? 'page' : null,
    onclick: () => { if (x.name !== current) { sound('click'); go(shell.area, x.name); } },
  }, h('span', { class: 'emoji' }, x.emoji), x.label)));
  $('subtabs').querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); // on a phone the tabs are wider than the screen
  $('studio-tools').classList.toggle('hidden', !MODEL_TABS.includes(shell.tab));
  renderCoach();
  renderConnections();
  renderMode();
  $('lang-btn').textContent = language() === 'ko' ? 'English' : '한국어';
  $('settings-btn').title = t('nav.settings');
  $('settings-btn').setAttribute('aria-label', t('nav.settings'));
}

/** A label for the two ways of running in which no real port is ever opened. */
function renderMode() {
  const { mode } = shell.parts;
  const name = mode?.kind === 'preview' ? 'preview' : mode?.virtualOnly ? 'virtualOnly' : null;
  $('mode-tag').classList.toggle('hidden', !name);
  if (!name) return;
  $('mode-tag').textContent = t(`shell.${name}`);
  $('mode-tag').title = t(`shell.${name}Tip`);
}

/* ---------- one line of help per Studio screen, until it is closed ---------- */

function renderCoach() {
  const tab = shell.tab;
  const closed = !tab || prefs.coachClosed?.[tab];
  $('coach').classList.toggle('hidden', Boolean(closed));
  $('coach-btn').classList.toggle('hidden', !tab || !closed);
  $('coach-btn').title = t('coach.open');
  $('coach-btn').setAttribute('aria-label', t('coach.open'));
  if (closed) return;
  $('coach').replaceChildren(h('span', { class: 'coach-face', 'aria-hidden': 'true' }, '💡'), h('span', {}, t(`coach.${tab}`)),
    h('button', { class: 'coach-close', onclick: () => setCoach(true) }, t('coach.close')));
}

function setCoach(closed) {
  prefs.coachClosed = { ...prefs.coachClosed, [shell.tab]: closed };
  savePrefs();
  renderCoach();
  window.dispatchEvent(new Event('resize')); // the 3D view got taller or shorter
}

/* ---------- connections ---------- */

/** @returns {{ key: string, icon: string, title: string, on: boolean, text: string, cut?: () => any, go: () => any }[]} */
const rows = () => shell.parts.connections();

export function renderConnections() {
  if (!shell.parts) return;
  const list = rows();
  const on = list.filter((r) => r.on);
  const button = $('conn-btn');
  button.classList.toggle('on', on.length > 0);
  button.replaceChildren(
    on.length ? h('span', { class: 'dots' }, on.map((r) => h('span', { class: `dot dot-${r.key}` }))) : h('span', { 'aria-hidden': 'true' }, '🔌'),
    on.length === 1 ? on[0].text : on.length ? t('shell.conn.some', { n: on.length }) : t('shell.conn'));
  $('conn-title').textContent = t('shell.conn.title');
  $('conn-rule').textContent = t('shell.conn.rule');
  $('conn-studio-title').textContent = t('shell.conn.studio');
  const studio = $('conn-rows').querySelector('[data-conn="studio"]');
  for (const el of [...$('conn-rows').children]) if (el !== studio) el.remove();
  for (const r of list) {
    if (r.key === 'studio') { $('conn-rows').append(studio); continue; }
    $('conn-rows').append(h('div', { class: 'conn-row', dataset: { conn: r.key } },
      h('span', { class: 'conn-icon' }, r.icon),
      h('div', { class: 'conn-what' }, h('b', {}, r.title), h('span', { class: `state ${r.on ? 'on' : ''}` }, r.on ? r.text : t('shell.conn.off'))),
      h('div', { class: 'conn-tools' },
        r.on && r.cut ? h('button', { class: 'text-btn', onclick: r.cut }, t('shell.conn.cut')) : null,
        h('button', { class: 'text-btn strong', onclick: () => { toggleCenter(false); r.go(); } }, r.on ? t('shell.conn.see') : t('shell.conn.go')))));
  }
  const cables = shell.parts.cables();
  $('conn-cables').replaceChildren(...(cables.length ? [h('h3', {}, t('shell.conn.cables')),
    ...cables.map((c) => h('p', {}, t('shell.conn.usedBy', { path: c.path, who: t(`shell.owner.${c.owner}`) })))] : []));
  const s = list.find((r) => r.key === 'studio');
  $('studio-conn').replaceChildren(h('span', { class: `dot ${s.on ? 'dot-studio' : ''}` }), s.on ? s.text : t('shell.conn.off'));
}

export function toggleCenter(open = $('conn-center').classList.contains('hidden')) {
  $('conn-center').classList.toggle('hidden', !open);
  $('conn-btn').setAttribute('aria-expanded', String(open));
  if (open) {
    shell.parts.onCenterOpen?.();
    renderConnections();
    $('conn-center').querySelector('button, select')?.focus();
  }
}

/** The header of a phone has no room for the version button of the PC. */
const versionRow = () => settingRow(`⬆️ HOVIS Studio ${$('update-btn').textContent}`,
  h('button', { class: 'btn btn-small', onclick: () => $('update-btn').click() }, t('shell.update')));

export function setLang(code) {
  prefs.lang = code;
  savePrefs();
}

/* ---------- start ---------- */

/** @param {any} parts */
export function startShell(parts) {
  shell.parts = parts;
  $('brand-bori').append(createMascot({ size: 'tiny' }).el);
  $('brand').addEventListener('click', () => go('home'));
  $('lang-btn').addEventListener('click', () => { sound('click'); setLang(language() === 'ko' ? 'en' : 'ko'); });
  $('settings-btn').addEventListener('click', () => { sound('click'); openSettings({ extra: hasRemote ? versionRow : undefined }); });
  $('coach-btn').addEventListener('click', () => setCoach(false));
  $('conn-btn').addEventListener('click', (e) => { e.stopPropagation(); toggleCenter(); });
  $('studio-conn').addEventListener('click', (e) => { e.stopPropagation(); toggleCenter(); });
  document.addEventListener('pointerdown', (e) => {
    const center = $('conn-center');
    const from = /** @type {Element} */ (e.target);
    if (!center.classList.contains('hidden') && !center.contains(from) && !from.closest('#conn-btn, #studio-conn, #overlay')) toggleCenter(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('conn-center').classList.contains('hidden')) { toggleCenter(false); $('conn-btn').focus(); }
  });
  onLanguage(() => { render(); parts.renderHome(); });
  onPrefs('change', (_, changed) => { if (changed.includes('expert')) render(); });
}
