// Tiny DOM helpers for every area: h() builds elements, toast() shows a bubble, modal() asks something.
import { errorText, t } from './i18n.js';
import { sound } from './sound.js';

/**
 * h('button', { class: 'btn', onclick }, 'text', child)
 * props: class, style (object), dataset (object), on* handlers, anything else = attribute.
 */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  applyProps(el, props);
  append(el, children);
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
export function svg(tag, props = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  applyProps(el, props);
  append(el, children);
  return el;
}

function applyProps(el, props) {
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.setAttribute('class', value);
    else if (key === 'style') Object.entries(value).forEach(([k, v]) => el.style.setProperty(k, v));
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'value' || key === 'checked' || key === 'disabled') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
}

function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export function clear(el) { while (el.firstChild) el.firstChild.remove(); return el; }

// ─── the layer above every area: toasts and modals ──────────────────────────

function overlay() {
  let el = document.getElementById('overlay');
  if (!el) document.body.append(el = h('div', { id: 'overlay' }));
  el.classList.add('pg');
  return el;
}

function toastBox() {
  let box = document.getElementById('toasts');
  if (!box) overlay().append(box = h('div', { id: 'toasts', 'aria-live': 'polite' }));
  return box;
}

/** kind: info | ok | warn | error */
export function toast(message, kind = 'info', emoji = '') {
  const icons = { info: '💬', ok: '🎉', warn: '⚠️', error: '😥' };
  const box = toastBox();
  const text = h('span', { class: 'toast-text' }, message);
  // The same news twice is one bubble that stays longer, not a pile.
  for (const old of [...box.children]) if (old.querySelector('.toast-text')?.textContent === text.textContent) old.remove();
  const item = h('div', { class: `toast toast-${kind}`, role: 'status' },
    h('span', { class: 'toast-emoji' }, emoji || icons[kind]), text);
  box.append(item);
  if (kind === 'error') sound('error');
  setTimeout(() => item.classList.add('toast-out'), kind === 'error' ? 6500 : 3200);
  setTimeout(() => item.remove(), kind === 'error' ? 7000 : 3700);
}

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';
/** Open modals and how to close them; the last one in the overlay is on top. */
const closers = new WeakMap();
const topModal = () => [...document.querySelectorAll('#overlay .modal-backdrop')].at(-1);

/** True while any question is open (also the Studio's own <dialog>s): keyboard shortcuts keep quiet. */
export const isModalOpen = () => Boolean(topModal() || document.querySelector('dialog[open]'));

/** True where a key writes or chooses something: text and number boxes, lists. */
export function isTyping(el = document.activeElement) {
  if (el?.tagName === 'INPUT') return !['range', 'button', 'submit', 'reset', 'checkbox'].includes(el.type);
  return ['TEXTAREA', 'SELECT'].includes(el?.tagName) || Boolean(el?.isContentEditable);
}

/** True where the space bar writes or chooses something. Everywhere else it means stop, also in a number box: no number has a space in it. (Those of the blocks are of type text.) */
export const takesSpace = (el = document.activeElement) => isTyping(el) && el.type !== 'number' && !el.classList.contains('blocklyHtmlInput');

/** For a stop: a joint's angle that was typed but not entered is dropped, or the next click anywhere would enter it. */
export function forgetTyped(el = document.activeElement) {
  if (!el?.matches('.joint input[type=number], .joint-row input[type=number]')) return;
  el.value = '';
  el.blur();
}

/**
 * Modal with buttons; resolves with the clicked button's value (Escape, a click outside -> null).
 * The promise also has close(value), for a modal that has to go away by itself.
 * @param {{ title?: string, emoji?: string, body?: any,
 *   buttons?: { label: string, value: any, primary?: boolean, danger?: boolean }[] }} options
 */
export function modal({ title, emoji = '🤖', body, buttons }) {
  const before = document.activeElement;
  const actions = (buttons ?? [{ label: t('common.ok'), value: true, primary: true }]).map((b) => ({ ...b,
    el: h('button', { class: `btn ${b.primary ? 'btn-primary' : ''} ${b.danger ? 'btn-danger' : ''}`, onclick: () => close(b.value) }, b.label) }));
  const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title || body?.textContent || null, tabindex: -1 },
    h('div', { class: 'modal-emoji', 'aria-hidden': 'true' }, emoji),
    title ? h('h2', {}, title) : null,
    h('div', { class: 'modal-body' }, body),
    h('div', { class: 'modal-actions' }, actions.map((b) => b.el)));
  // Only a click that starts outside closes it, not one that selects text in a box and ends outside.
  let outside = false;
  const backdrop = h('div', { class: 'modal-backdrop', onpointerdown: (e) => { outside = e.target === backdrop; },
    onclick: (e) => { if (outside && e.target === backdrop) close(null); } }, box);

  let resolve;
  const answer = new Promise((r) => { resolve = r; });
  const close = (value = null) => {
    if (!backdrop.isConnected) return;
    backdrop.remove();
    if (before?.isConnected) before.focus({ preventScroll: true });
    resolve(value);
  };
  closers.set(backdrop, close);
  overlay().append(backdrop);
  document.addEventListener('keydown', onModalKey, true);

  // A dangerous question starts on the safe answer: the space bar (our "stop everything" key) must not say yes.
  const risky = actions.some((b) => b.danger);
  const first = box.querySelector('.modal-body [autofocus]') ?? actions.find((b) => (risky ? !b.danger : b.primary))?.el ?? box;
  first.focus();
  return Object.assign(answer, { close });
}

/** One listener for every modal: Escape closes the top one, Tab stays inside, Enter in a text box = the main button. */
function onModalKey(e) {
  const backdrop = topModal();
  if (!backdrop || e.isComposing) return; // isComposing: this Enter only finishes a Korean syllable
  const box = backdrop.querySelector('.modal');
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closers.get(backdrop)?.(null);
  } else if (e.key === 'Enter' && e.target.matches?.('.modal-body input')) {
    e.preventDefault();
    box.querySelector('.modal-actions .btn-primary')?.click();
  } else if (e.key === 'Tab') {
    const items = [...box.querySelectorAll(FOCUSABLE)].filter((el) => !el.disabled && el.getClientRects().length);
    const at = items.indexOf(document.activeElement);
    const leaving = e.shiftKey ? at <= 0 : at === -1 || at === items.length - 1;
    if (!leaving) return;
    e.preventDefault();
    (items.at(e.shiftKey ? -1 : 0) ?? box).focus();
  }
}

export function confirmBox(message, { emoji = '🤔', danger = false } = {}) {
  return modal({ emoji, body: h('p', {}, message), buttons: [
    { label: t('common.cancel'), value: false },
    { label: t('common.ok'), value: true, primary: !danger, danger },
  ] });
}

/** Wraps an async action: shows a friendly error toast instead of throwing. */
export async function attempt(action, { ok } = {}) {
  try {
    const value = await action();
    if (ok) toast(ok, 'ok');
    return value;
  } catch (error) {
    toast(errorText(error), 'error');
    return undefined;
  }
}
