// 🕹️ Remote: the phone as the remote control of a HOVIS robot. Only the Android app has it: its screens are
// drawn by Android (android/.../ui/RemotePanel.kt) over an empty area of this page, under the same header and tabs.
// src/android/remote.js puts window.phoneRemote there; on a computer there is none and nothing here does anything.
import { h } from './common/ui.js';
import { language, onLanguage } from './common/i18n.js';

/** @type {any} */
const phone = globalThis.phoneRemote ?? null;
export const hasRemote = Boolean(phone);

/** What lies over the page and must not be hidden by the remote's screens. */
const ON_TOP = '#conn-center:not(.hidden), #overlay .modal-backdrop, dialog[open]';

let area = null;
let open = false;

function place() {
  if (!open) return phone.hide();
  const r = area.getBoundingClientRect();
  if (!r.width || !r.height) return undefined;
  return phone.show({ x: r.left, y: r.top, width: r.width, height: r.height, scale: window.devicePixelRatio, covered: Boolean(document.querySelector(ON_TOP)) });
}

/** @param {{ onChange: () => void }} options onChange: the remote got or lost its robot */
export function setupRemote({ onChange }) {
  if (!phone) return;
  area = h('section', { id: 'area-remote', class: 'area hidden' });
  document.getElementById('areas-body').append(area);
  new ResizeObserver(place).observe(area);
  const watch = new MutationObserver(() => { if (open) place(); });
  for (const id of ['conn-center', 'overlay', 'update-dialog']) {
    const el = document.getElementById(id);
    if (el) watch.observe(el, { childList: true, subtree: id === 'overlay', attributes: true, attributeFilter: ['class', 'open'] });
  }
  phone.language(language());
  onLanguage(() => phone.language(language()));
  phone.onState(onChange);
}

/** @param {boolean} on the remote's tab is the open one */
export function showRemote(on) {
  if (!phone || !area || on === open) return;
  open = on;
  area.classList.toggle('hidden', !on);
  place();
}

/** @returns {{ kind: 'bluetooth' | 'usb' | 'demo', name: string } | null} */
export const connection = () => phone?.state ?? null;
/** The page has its first screen: Android can take its own away. */
export const ready = () => phone?.ready();
export const cut = () => phone.cut();
export const openConnect = () => phone.open('connect');
