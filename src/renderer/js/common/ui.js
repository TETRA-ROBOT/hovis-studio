// Tiny DOM helpers: h() builds elements, toast() shows a bubble, ask() opens a modal.
import { t } from './i18n.js';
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

/** kind: info | ok | warn | error */
export function toast(message, kind = 'info', emoji = '') {
  const icons = { info: '💬', ok: '🎉', warn: '⚠️', error: '😥' };
  const box = document.getElementById('toasts');
  const item = h('div', { class: `toast toast-${kind}`, role: 'status' },
    h('span', { class: 'toast-emoji' }, emoji || icons[kind]), h('span', {}, message));
  box.append(item);
  if (kind === 'error') sound('error');
  setTimeout(() => item.classList.add('toast-out'), kind === 'error' ? 6500 : 3200);
  setTimeout(() => item.remove(), kind === 'error' ? 7000 : 3700);
}

/** Modal with buttons; resolves with the clicked button's value (cancel/Esc -> null). */
export function modal({ title, emoji = '🤖', body, buttons }) {
  return new Promise((resolve) => {
    const close = (value) => { backdrop.remove(); document.removeEventListener('keydown', onKey); resolve(value); };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    const backdrop = h('div', { class: 'modal-backdrop', onclick: (e) => { if (e.target === backdrop) close(null); } },
      h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
        h('div', { class: 'modal-emoji' }, emoji),
        title ? h('h2', {}, title) : null,
        h('div', { class: 'modal-body' }, body),
        h('div', { class: 'modal-actions' }, (buttons ?? [{ label: t('common.ok'), value: true, primary: true }])
          .map((b) => h('button', { class: `btn ${b.primary ? 'btn-primary' : ''} ${b.danger ? 'btn-danger' : ''}`, onclick: () => close(b.value) }, b.label)))));
    document.body.append(backdrop);
    document.addEventListener('keydown', onKey);
    backdrop.querySelector('.modal-actions .btn-primary, .modal-actions .btn-danger')?.focus();
  });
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
    const { errorText } = await import('./i18n.js');
    toast(errorText(error), 'error');
    return undefined;
  }
}
