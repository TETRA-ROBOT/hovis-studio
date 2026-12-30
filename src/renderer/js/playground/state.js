// What the playground screens share: the connection, the servo friends and their latest states, and a
// tiny pub/sub. What the user chose (state.settings) lives in common/prefs.js, for the whole app.
import { defaultName } from '../common/i18n.js';
import { prefs, save } from '../common/prefs.js';

const AVATARS = ['🐶', '🐱', '🐰', '🦊', '🐼', '🐸', '🐵', '🦁', '🐯', '🐨', '🐧', '🦖'];

export const state = {
  info: null,                 // from main: models, bauds, builtins, platform
  connection: null,           // { kind, label } while connected
  ids: [],                    // servo ids we play with
  states: new Map(),          // id -> latest ServoState
  opening: false,             // a connection is being opened
  search: null,               // the search for friends that is going on (see screens/connect.js)
  clashes: [],                // ids that several servos share, from the last search
  playing: '',                // the built-in motion being played, or 'draft' for one's own
  spinning: new Map(),        // id -> speed of the servos turning like a wheel
  settings: prefs,
};

const listeners = new Map();
/** Topics: connection, states, ids, meta, stop-all, searching (a search began), search (its progress), go (screen name), top (scroll up), event (for the home screen). */
export function on(topic, fn) {
  if (!listeners.has(topic)) listeners.set(topic, new Set());
  listeners.get(topic).add(fn);
  return () => listeners.get(topic).delete(fn);
}
export function emit(topic, payload) { listeners.get(topic)?.forEach((fn) => fn(payload)); }

export const saveSettings = save;

export function metaOf(id) {
  const meta = state.settings.meta[id] ?? {};
  return { name: meta.name || defaultName(id), emoji: meta.emoji || AVATARS[id % AVATARS.length] };
}

export function setMeta(id, patch) {
  state.settings.meta[id] = { ...state.settings.meta[id], ...patch };
  saveSettings();
  emit('meta', id);
}

export function nextAvatar(id) {
  const current = metaOf(id).emoji;
  setMeta(id, { emoji: AVATARS[(AVATARS.indexOf(current) + 1) % AVATARS.length] });
}

export const isSim = () => state.connection?.kind === 'sim';

const MOVES = new Set(['move', 'moveMany', 'spin', 'center', 'handTurn']);

/** Calls the main process. Every way the user has to move a servo passes here. */
export async function api(method, ...args) {
  const [id, speed] = args;
  if (method === 'spin' && speed) state.spinning.set(id, speed);
  else if (method === 'spin' || method === 'move') state.spinning.delete(id); // a position ends the wheel mode too
  else if (method === 'stop' || method === 'center') state.spinning.clear();
  const value = await window.playground.call(method, ...args);
  if (MOVES.has(method)) emit('event', 'moved');
  return value;
}

/** Plays a motion on the servos; `name` marks it in state.playing until the main process says it ended. */
export async function playMotion(motion, name, options) {
  // Marked after the reply: starting a motion first ends the one before, and that news must not clear the new mark.
  if (await api('playMotion', motion, options)) state.playing = name;
  emit('event', 'moved');
}
