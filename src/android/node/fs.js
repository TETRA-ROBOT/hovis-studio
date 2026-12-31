// @ts-check
'use strict';
/**
 * node:fs, as far as the services use it. Two places look like one disk:
 *   /app/...   what the app brings along (robots, kits, sample dances): in the bundle, read only
 *   the rest   the app's own folders on the phone, and /picked/<n>/<name>: a file the user chose in Android's
 *              file window (StudioBridge.kt knows which one that is)
 */
const path = require('./path');

const APP = '/app';

/** @type {{ files: Record<string, string>, native: any }} files: name below /app → "text:..." or "base64:..." */
const disk = { files: {}, native: null };

/** @param {string} code @param {string} call @param {string} name */
const fail = (code, call, name) => Object.assign(new Error(`${code}: ${call} '${name}'`), { code });

/** The name inside the bundle, or null for a file of the phone. @param {string} name */
function inApp(name) {
  const clean = path.normalize(String(name));
  if (clean === APP) return '';
  return clean.startsWith(`${APP}/`) ? clean.slice(APP.length + 1) : null;
}

/** @param {string} own @returns {{ name: string, dir: boolean }[]} */
function listApp(own) {
  const prefix = own ? `${own}/` : '';
  /** @type {Map<string, boolean>} */
  const found = new Map();
  for (const file of Object.keys(disk.files)) {
    if (!file.startsWith(prefix)) continue;
    const [first, ...rest] = file.slice(prefix.length).split('/');
    found.set(first, rest.length > 0);
  }
  return [...found].map(([name, dir]) => ({ name, dir }));
}

/** @param {string} name @returns {{ dir: boolean } | null} */
function look(name) {
  const own = inApp(name);
  if (own !== null) {
    if (own in disk.files) return { dir: false };
    return listApp(own).length ? { dir: true } : null;
  }
  try {
    return JSON.parse(disk.native.now('fsStat', String(name)));
  } catch {
    return null;
  }
}

/** @param {any} options */
const encodingOf = (options) => (typeof options === 'string' ? options : options?.encoding);

/** @param {string} name @param {any} [options] @returns {any} */
function readFileSync(name, options) {
  const own = inApp(name);
  let bytes;
  if (own !== null) {
    const kept = disk.files[own];
    if (kept === undefined) throw fail('ENOENT', 'open', name);
    if (kept.startsWith('text:') && encodingOf(options)) return kept.slice(5);
    bytes = kept.startsWith('text:') ? Buffer.from(kept.slice(5), 'utf8') : Buffer.from(kept.slice(7), 'base64');
  } else bytes = Buffer.from(disk.native.now('fsRead', String(name)), 'base64');
  const encoding = encodingOf(options);
  return encoding ? bytes.toString(encoding) : bytes;
}

/** @param {string} name */
function mustBeOurs(name) {
  if (inApp(name) !== null) throw fail('EROFS', 'write', name);
}

/** @param {string} name @param {any} data @param {any} [_options] */
function writeFileSync(name, data, _options) {
  mustBeOurs(name);
  const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data);
  disk.native.now('fsWrite', String(name), bytes.toString('base64'));
}

/** @param {string} name @param {any} [options] @returns {any[]} */
function readdirSync(name, options) {
  const own = inApp(name);
  if (!look(name)?.dir) throw fail('ENOENT', 'scandir', name);
  const list = own !== null ? listApp(own) : JSON.parse(disk.native.now('fsList', String(name)));
  list.sort((/** @type {any} */ a, /** @type {any} */ b) => (a.name < b.name ? -1 : 1));
  if (!options?.withFileTypes) return list.map((/** @type {any} */ e) => e.name);
  return list.map((/** @type {any} */ e) => ({ name: e.name, isDirectory: () => e.dir, isFile: () => !e.dir }));
}

/** @param {string} name */
const existsSync = (name) => look(name) !== null;

/** @param {string} name */
function statSync(name) {
  const it = look(name);
  if (!it) throw fail('ENOENT', 'stat', name);
  return { isFile: () => !it.dir, isDirectory: () => it.dir };
}

/** @param {string} name @param {any} [_options] always with the folders above it */
function mkdirSync(name, _options) {
  mustBeOurs(name);
  disk.native.now('fsMkdir', String(name));
}

/** @param {string} from @param {string} to */
function renameSync(from, to) {
  mustBeOurs(from);
  mustBeOurs(to);
  disk.native.now('fsRename', String(from), String(to));
}

/** @param {string} from @param {string} to */
const copyFileSync = (from, to) => writeFileSync(to, readFileSync(from));

/** @param {string} name */
function realpathSync(name) {
  if (inApp(name) !== null) {
    if (!look(name)) throw fail('ENOENT', 'realpath', name);
    return path.normalize(String(name));
  }
  return disk.native.now('fsRealpath', String(name));
}

const promises = {
  readFile: async (/** @type {string} */ name, /** @type {any} */ options) => readFileSync(name, options),
  writeFile: async (/** @type {string} */ name, /** @type {any} */ data) => writeFileSync(name, data),
  readdir: async (/** @type {string} */ name, /** @type {any} */ options) => readdirSync(name, options),
  mkdir: async (/** @type {string} */ name) => mkdirSync(name),
};

module.exports = {
  disk, promises, readFileSync, writeFileSync, readdirSync, existsSync, statSync, mkdirSync, renameSync, copyFileSync, realpathSync,
};
