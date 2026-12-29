// 🎮 The playground area: which screen is open (connect, play, teach, care, learn, lab), its keys, and the
// wiring of main-process events into the store. The shell around it draws the header, tabs and settings.
import { attempt, clear, h, isModalOpen, takesSpace, toast } from '../common/ui.js';
import { errorText, onLanguage, t } from '../common/i18n.js';
import { load as loadPrefs, on as onPrefs } from '../common/prefs.js';
import { sound } from '../common/sound.js';
import { api, emit, on, state } from './state.js';
import { mountConnect } from './screens/connect.js';
import { mountPlay } from './screens/play.js';
import { lastDance, mountTeach } from './screens/teach.js';
import { mountCare } from './screens/care.js';
import { mountLab } from './screens/lab.js';
import { mountLearn } from './screens/learn.js';

/** offline: works without servos · friends: pointless until a servo answered · expert: only in expert mode */
const TABS = [
  { name: 'play', emoji: '🎮', mount: mountPlay, friends: true },
  { name: 'teach', emoji: '🎬', mount: mountTeach, friends: true },
  { name: 'care', emoji: '🛠️', mount: mountCare },
  { name: 'learn', emoji: '📚', mount: mountLearn, offline: true },
  { name: 'lab', emoji: '🔬', mount: mountLab, friends: true, expert: true },
];
const START = { name: 'connect', emoji: '🔌' };

/** Before connecting only the lessons (and a way back to the choice of servos) make sense. */
const visibleTabs = () => (state.connection
  ? TABS.filter((tab) => !tab.expert || state.settings.expert)
  : [START, ...TABS.filter((tab) => tab.offline)]);

/**
 * @param {HTMLElement} root the area; it gets a still sky background and one scrolling element inside
 * @param {{ onChange?: () => void, openInStudio?: (motion: any) => void,
 *   goTo?: (area: string, tab?: string) => void, onEvent?: (name: string) => void }} [hooks]
 *   onChange: tabs, open screen or connection changed · openInStudio: show a motion on a 3D robot ·
 *   goTo: open another area · onEvent: 'moved' (first time), 'motion-played' and 'motion-saved' (the user's own), 'lesson-read'
 */
export function createPlayground(root, hooks = {}) {
  const main = h('div', { class: 'screen' });
  const scroller = h('div', { class: 'pg-scroll', tabindex: -1 }, main);
  root.classList.add('pg', 'pg-area');
  root.replaceChildren(scroller);

  let active = false;    // between show() and hide()
  let name = 'connect';  // the open screen, or the one to come back to
  let screen = null;     // the mounted screen: { unmount }
  let wanted = '';       // asked for before anybody was connected; opens after connecting
  let ready = null;
  let started = false;
  let moved = false;
  let simFirst = false;
  let visits = 0;        // show() calls, so only the last of several quick ones opens a screen
  const changed = () => { if (started) hooks.onChange?.(); }; // the shell is not there before it calls start() or show()

  // ─── screens ───────────────────────────────────────────────
  /** What to open for the screen asked for: without servos only lessons, without expert mode no lab. */
  function pick(next) {
    if (TABS.some((tab) => tab.name === next && tab.offline)) return next;
    if (!state.connection) {
      if (next !== 'connect') wanted = next;
      return 'connect';
    }
    if (next === 'connect') return state.ids.length ? 'play' : 'connect';
    return visibleTabs().some((tab) => tab.name === next) ? next : 'care';
  }

  function close() {
    screen?.unmount();
    screen = null;
    clear(main);
  }

  function open(next, options = {}) {
    close();
    name = next;
    screen = next === 'connect'
      ? mountConnect(main, { onConnected, ...options })
      : TABS.find((tab) => tab.name === next).mount(main, { hooks });
    scroller.scrollTo(0, 0);
    // Keys belong to the new screen now, not to the tab that was clicked (Enter would press it again).
    if (!isModalOpen()) scroller.focus({ preventScroll: true });
    changed();
  }

  function onConnected() {
    const next = pick(wanted || 'play');
    wanted = '';
    open(next);
  }

  /** The same screen again: in the new language, with or without the expert tools. */
  function redraw() {
    if (screen) open(pick(name));
    else changed();
  }

  // ─── what the shell calls ──────────────────────────────────
  function activate() {
    if (active) return;
    active = true;
    document.addEventListener('keydown', onKey);
  }

  /** Facts from the main process and the saved preferences, once. */
  function prepare() {
    ready ??= Promise.all([window.playground.call('info'), loadPrefs()]).then(async ([info]) => {
      if (info.connected) await rejoin(info);
      state.info = info;
    });
    return ready.catch((error) => { ready = null; throw error; });
  }

  /**
   * Gets everything ready once, when the app starts. Nothing is drawn, heard or listened to before show().
   * It never rejects: what went wrong is told by show(), which tries again.
   * @param {{ autoSim?: boolean }} [options] autoSim: the first show() goes straight to the virtual servos
   */
  async function start({ autoSim = false } = {}) {
    started = true;
    simFirst = autoSim;
    await prepare().catch(() => undefined);
    if (active) return; // show() was faster and goes on by itself
    name = pick(name);
    changed(); // maybe the main process kept its servos
  }

  /**
   * The user came here, or picked a tab.
   * @param {string} [next] @param {{ autoSim?: boolean }} [options] autoSim: go straight to the virtual servos
   *   when nobody is connected
   */
  async function show(next = name, { autoSim = simFirst } = {}) {
    started = true;
    simFirst = false;
    activate();
    const visit = ++visits;
    if (!state.info) await attempt(prepare); // when that fails, the start screen still opens
    if (active && visit === visits) enter(next, autoSim); // unless they left or picked something else meanwhile
  }

  function enter(next, autoSim) {
    if (next !== name) wanted = '';
    const target = pick(next);
    const skipQuestion = autoSim && target === 'connect' && !state.connection && !state.search && !state.opening;
    if (!screen || target !== name || skipQuestion) open(target, { autoSim });
  }

  function hide() {
    if (!active) return;
    active = false;
    document.removeEventListener('keydown', onKey);
    close();
    // Out of sight, and the space bar no longer reaches them: what turns by itself stops. The servos stay connected.
    if (state.connection) api('stopMotion').catch(() => undefined);
    for (const id of state.spinning.keys()) api('spin', id, 0).catch(() => undefined);
  }

  async function disconnect() {
    sound('boop');
    await api('disconnect').catch(() => undefined);
    drop();
  }

  // ─── connection ────────────────────────────────────────────
  /** The servos are gone: asked for, unplugged, or the cable went to the Studio. */
  function drop() {
    Object.assign(state, { connection: null, ids: [], search: null, playing: '' });
    state.states.clear();
    state.spinning.clear();
    wanted = '';
    if (screen) open('connect');
    else {
      name = pick(name);
      changed();
    }
  }

  /** The page was loaded again while the main process kept its servos; the next status poll names them all. */
  async function rejoin(info) {
    state.connection = { kind: info.kind, label: info.label };
    state.ids = info.ids ?? await new Promise((resolve) => {
      const off = on('states', (states) => { off(); resolve(states.map((s) => s.id)); });
      setTimeout(() => { off(); resolve([]); }, 800);
    });
  }

  window.playground.on('states', (states) => {
    for (const s of states) state.states.set(s.id, s);
    emit('states', states);
  });
  window.playground.on('motion-end', () => { state.playing = ''; });
  window.playground.on('disconnected', (reason) => {
    if (!state.connection) return;
    const code = typeof reason === 'string' ? reason : reason?.code;
    toast(errorText(typeof reason === 'string' ? { code } : reason), code === 'port_taken' ? 'info' : 'error', '🔌');
    drop();
  });

  on('connection', (connection) => { state.connection = connection; changed(); });
  on('ids', changed);
  on('go', (next) => show(next));
  on('top', () => scroller.scrollTo(0, 0));
  on('event', (event) => {
    if (event === 'moved' && moved) return;
    moved ||= event === 'moved';
    hooks.onEvent?.(event);
  });
  onLanguage(redraw);
  onPrefs('change', (_prefs, keys) => { if (keys.includes('expert')) redraw(); });

  /** Space = everybody freeze, whatever is focused (a kid hits it in a hurry), except while typing or answering. */
  function onKey(e) {
    if (e.code !== 'Space' || !state.connection || takesSpace() || isModalOpen()) return;
    if (e.target.type !== 'checkbox') e.preventDefault(); // a checkbox has no other key: it is ticked as well
    if (e.repeat) return;
    if (name === 'play') emit('stop-all');
    else api('stop').catch(() => undefined);
  }

  return {
    start, show, hide, disconnect,
    /** @returns {{ name: string, emoji: string, label: string, enabled: boolean }[]} */
    tabs: () => visibleTabs().map((tab) => ({
      name: tab.name, emoji: tab.emoji, label: t(`nav.${tab.name}`), enabled: !tab.friends || state.ids.length > 0 })),
    current: () => name,
    connection: () => state.connection,
    dance: lastDance,
    isActive: () => active,
  };
}
