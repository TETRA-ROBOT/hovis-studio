// @ts-check
'use strict';
/** node:events, as far as the services use it. */
class EventEmitter {
  constructor() {
    /** @type {Map<string, { fn: (...args: any[]) => void, once: boolean }[]>} */
    Object.defineProperty(this, 'handlers', { value: new Map(), enumerable: false });
  }

  /** @param {string} event @param {(...args: any[]) => void} fn @param {boolean} [once] */
  add(event, fn, once = false) {
    const map = /** @type {any} */ (this).handlers;
    map.set(event, [...(map.get(event) ?? []), { fn, once }]);
    return this;
  }

  /** @param {string} event @param {(...args: any[]) => void} fn */
  on(event, fn) { return this.add(event, fn); }

  /** @param {string} event @param {(...args: any[]) => void} fn */
  once(event, fn) { return this.add(event, fn, true); }

  /** @param {string} event @param {(...args: any[]) => void} fn */
  off(event, fn) {
    const map = /** @type {any} */ (this).handlers;
    const list = map.get(event) ?? [];
    const at = list.findLastIndex((/** @type {any} */ h) => h.fn === fn);
    if (at >= 0) map.set(event, list.filter((/** @type {any} */ _h, /** @type {number} */ i) => i !== at));
    return this;
  }

  /** @param {string} event @param {(...args: any[]) => void} fn */
  removeListener(event, fn) { return this.off(event, fn); }

  /** @param {string} event @param {...any} args */
  emit(event, ...args) {
    const list = /** @type {any} */ (this).handlers.get(event) ?? [];
    if (!list.length && event === 'error') throw args[0] instanceof Error ? args[0] : new Error(String(args[0]));
    for (const h of list) {
      if (h.once) this.off(event, h.fn);
      h.fn.apply(this, args);
    }
    return list.length > 0;
  }
}

module.exports = { EventEmitter };
