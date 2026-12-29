// What the user chose, shared by every area: language, sound, expert mode, servo names, progress...
// Change the object, then call save(): it keeps the change, applies it and tells the listeners.
// The playground screens know the same object as state.settings.
import { setLanguage } from './i18n.js';
import { setSoundEnabled } from './sound.js';

const SAVE_DELAY_MS = 300;

export const prefs = {
  lang: 'ko', sound: true, expert: false,
  speedMs: 800, meta: {}, lastPort: '', lastBaud: 115200, // playground: move time, servo names and faces, last cable
  progress: {},                                           // first steps on the home screen
};

const files = (method, ...args) => globalThis.window?.playground?.files(method, ...args);
const listeners = new Set();
let loading = null;
let timer = null;
let known = print(); // what the listeners heard last

/** One string per preference, to see which ones changed (names and progress are objects). */
function print() { return Object.fromEntries(Object.entries(prefs).map(([key, value]) => [key, JSON.stringify(value)])); }

/** Reads the saved preferences once; later calls get the same promise. */
export function load() {
  loading ??= (async () => {
    const saved = await Promise.resolve(files('loadSettings')).catch(() => null);
    for (const [key, value] of Object.entries(saved ?? {})) {
      // A damaged settings file must not break the page: keep the default when the type is wrong.
      const wrong = key in prefs && (value === null || Array.isArray(value) || typeof value !== typeof prefs[key]);
      if (!wrong) prefs[key] = value;
    }
    apply();
    return prefs;
  })();
  return loading;
}

/** Makes language and sound follow the object, then tells the listeners which preferences changed. */
export function apply() {
  setLanguage(prefs.lang);
  setSoundEnabled(prefs.sound);
  const now = print();
  const changed = Object.keys(now).filter((key) => now[key] !== known[key]);
  known = now;
  if (changed.length) listeners.forEach((cb) => cb(prefs, changed));
}

/** Applies now and writes a moment later, so a slider or a name typed quickly is one write. */
export function save() {
  apply();
  clearTimeout(timer);
  timer = setTimeout(write, SAVE_DELAY_MS);
}

function write() {
  clearTimeout(timer);
  timer = null;
  return Promise.resolve(files('saveSettings', { ...prefs })).catch(() => undefined);
}

/** on('change', (prefs, changedKeys) => ...) → off */
export function on(event, cb) {
  if (event !== 'change') throw new Error(`prefs has no event "${event}"`);
  listeners.add(cb);
  return () => listeners.delete(cb);
}

// Closing the window right after a change must not lose it.
globalThis.window?.addEventListener?.('pagehide', () => { if (timer) write(); });
