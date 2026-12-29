// @ts-check
'use strict';
/**
 * The one owner of settings.json in the app's userData folder. The Studio keeps its things at the top
 * level (drsimFolders, fleet, update, robotFolders); what the page remembers (language, sound, servo
 * names, progress...) is under `prefs`. Keys nobody here knows stay as they are, so an older or newer
 * version of the app can share the file.
 */
const fs = require('node:fs');
const path = require('node:path');

/** What the standalone HerkuleX Playground app kept in its own settings.json. */
const OLD_PLAYGROUND = Object.freeze({
  lang: 'string', sound: 'boolean', expert: 'boolean', speedMs: 'number', meta: 'object', lastPort: 'string', lastBaud: 'number',
});

/** @param {any} v @returns {v is Record<string, any>} */
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** @param {string} file @returns {Record<string, any> | null | undefined} undefined = no such file, null = damaged */
function read(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
  try {
    const values = JSON.parse(text);
    return isObject(values) ? values : null;
  } catch {
    return null;
  }
}

class SettingsStore {
  /** @param {string} file */
  constructor(file) {
    this.file = file;
    const values = read(file);
    /** @type {Record<string, any>} */
    this.values = values ?? {};
    if (values === null) this.keepDamaged();
  }

  /** @param {string} key @param {any} [fallback] @returns {any} a copy: changing it changes nothing here */
  get(key, fallback) {
    const value = this.values[key];
    return value === undefined ? fallback : structuredClone(value);
  }

  /** Kept on disk right away. @param {string} key @param {any} value undefined removes the key */
  set(key, value) {
    if (value === undefined) delete this.values[key];
    else this.values[key] = structuredClone(value);
    this.write();
  }

  /** @returns {Record<string, any>} */
  all() {
    return structuredClone(this.values);
  }

  /** Written beside the old file, then renamed over it: a power cut leaves the old or the new one, never half of one. */
  write() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(this.values, null, 2), { flush: true });
    fs.renameSync(temp, this.file);
  }

  /** A file that cannot be read is set aside before the next write replaces it; the robot addresses in it may be worth saving. */
  keepDamaged() {
    try {
      fs.copyFileSync(this.file, `${this.file}.broken`);
    } catch { /* nothing more to do for it */ }
  }

  /**
   * First start of this app: takes over the language, servo names and so on of the standalone
   * HerkuleX Playground app. Once `prefs` exist, that file is never looked at again.
   * @param {string} file the old app's settings.json
   */
  importPlayground(file) {
    if (this.values.prefs !== undefined) return;
    const old = read(file) ?? {};
    const prefs = Object.fromEntries(Object.entries(OLD_PLAYGROUND)
      .filter(([key, type]) => (type === 'object' ? isObject(old[key]) : typeof old[key] === type))
      .map(([key]) => [key, old[key]]));
    if (!Object.keys(prefs).length) return;
    try {
      this.set('prefs', prefs);
    } catch { /* a profile that cannot be written must not stop the app; it is known for this run */ }
  }
}

module.exports = { SettingsStore };
