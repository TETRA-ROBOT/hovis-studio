// Shared app state + tiny pub/sub. Settings persist through the main process (files.js).
import { defaultName, setLanguage } from './i18n.js';
import { setSoundEnabled } from './sound.js';

const AVATARS = ['🐶', '🐱', '🐰', '🦊', '🐼', '🐸', '🐵', '🦁', '🐯', '🐨', '🐧', '🦖'];

export const state = {
  info: null,                 // from main: models, bauds, builtins, platform
  connection: null,           // { kind, label } while connected
  ids: [],                    // servo ids we play with
  states: new Map(),          // id -> latest ServoState
  settings: { lang: 'ko', sound: true, expert: false, speedMs: 800, meta: {}, lastPort: '', lastBaud: 115200 },
};

const listeners = new Map();
export function on(topic, fn) {
  if (!listeners.has(topic)) listeners.set(topic, new Set());
  listeners.get(topic).add(fn);
  return () => listeners.get(topic).delete(fn);
}
export function emit(topic, payload) { listeners.get(topic)?.forEach((fn) => fn(payload)); }

let saveTimer = null;
export function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => window.playground.files('saveSettings', state.settings).catch(() => undefined), 300);
}

export async function loadSettings() {
  const saved = await window.playground.files('loadSettings').catch(() => ({}));
  state.settings = { ...state.settings, ...saved, meta: { ...(saved?.meta ?? {}) } };
  applySettings();
}

export function applySettings() {
  setLanguage(state.settings.lang);
  setSoundEnabled(state.settings.sound);
}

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
export const api = (method, ...args) => window.playground.call(method, ...args);
