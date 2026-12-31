// @ts-check
'use strict';
/** node:path for the names a phone uses: "/" between folders, nothing else. */

/** @param {string} path */
function normalize(path) {
  const absolute = path.startsWith('/');
  /** @type {string[]} */
  const out = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..' && out.length && out[out.length - 1] !== '..') out.pop();
    else if (part !== '..' || !absolute) out.push(part);
  }
  return (absolute ? '/' : '') + out.join('/') || (absolute ? '/' : '.');
}

/** @param {...string} parts */
const join = (...parts) => normalize(parts.filter(Boolean).join('/') || '.');

/** @param {string} path @param {string} [ext] */
function basename(path, ext = '') {
  const name = path.replace(/\/+$/, '').split('/').pop() ?? '';
  return ext && name !== ext && name.endsWith(ext) ? name.slice(0, -ext.length) : name;
}

/** @param {string} path */
function dirname(path) {
  const at = path.replace(/\/+$/, '').lastIndexOf('/');
  return at < 0 ? '.' : path.slice(0, at) || '/';
}

/** @param {string} path */
function extname(path) {
  const name = basename(path);
  const at = name.lastIndexOf('.');
  return at <= 0 ? '' : name.slice(at);
}

module.exports = { sep: '/', normalize, join, basename, dirname, extname, resolve: join };
