// ⚙️ Settings: language, sound and expert mode. Expert tools can lock a servo out (ID, baud rate,
// factory reset), so turning them on asks a multiplication question first.
import { h, modal, toast } from './ui.js';
import { LANGUAGES, t } from './i18n.js';
import { sound } from './sound.js';
import { prefs, save } from './prefs.js';

/** @returns {Promise<boolean>} true when the sum was right */
export async function grownUpCheck() {
  const a = 3 + Math.floor(Math.random() * 7);
  const b = 3 + Math.floor(Math.random() * 7);
  const input = h('input', { type: 'number', class: 'num-input big', autofocus: true, 'aria-label': t('settings.gate', { a, b }) });
  const ok = await modal({ emoji: '🧑‍🔧', title: t('settings.gate', { a, b }), body: input, buttons: [
    { label: t('common.cancel'), value: false }, { label: t('common.ok'), value: true, primary: true }] });
  if (!ok) return false;
  if (Number(input.value) === a * b) return true;
  toast(t('settings.gateWrong'), 'warn', '🙅');
  return false;
}

/** One line of the dialog: a label and its control. */
export function settingRow(label, control) {
  return h('div', { class: 'setting-row' }, h('span', {}, label), control);
}

/** On/off switch. onChange(next) may ask something first; it stays as it was unless that returns true. */
export function switchButton(label, value, onChange) {
  const el = h('button', { class: 'switch', role: 'switch', 'aria-label': label, onclick: async () => {
    if (await onChange(!value)) { value = !value; draw(); }
  } }, h('span', { class: 'switch-knob' }));
  const draw = () => { el.classList.toggle('on', value); el.setAttribute('aria-checked', String(value)); };
  draw();
  return el;
}

/**
 * @param {{ extra?: () => any }} [options] extra(): more content from the shell (version, updates...),
 *   built again when the language changes
 */
export function openSettings({ extra } = {}) {
  const set = (patch) => { Object.assign(prefs, patch); save(); return true; };
  const dialog = modal({
    emoji: '⚙️', title: t('nav.settings'),
    body: h('div', { class: 'settings' },
      settingRow(`🌏 ${t('settings.lang')}`, h('div', { class: 'seg-row' }, LANGUAGES.map((l) => h('button', {
        class: `seg ${l.code === prefs.lang ? 'active' : ''}`, lang: l.code,
        onclick: () => {
          if (l.code === prefs.lang) return;
          sound('click');
          set({ lang: l.code });
          dialog.close();
          openSettings({ extra });
        },
      }, l.label)))),
      settingRow(`🔊 ${t('settings.sound')}`, switchButton(t('settings.sound'), prefs.sound, (on) => set({ sound: on }) && (sound('pop'), true))),
      settingRow(`🧑‍🔧 ${t('settings.expert')}`, switchButton(t('settings.expert'), prefs.expert,
        async (on) => ((on && !(await grownUpCheck())) ? false : set({ expert: on })))),
      h('p', { class: 'muted small' }, t('settings.expertDesc')),
      h('p', { class: 'muted small' }, t('settings.about')),
      extra?.()),
    buttons: [{ label: t('common.close'), value: true, primary: true }],
  });
  return dialog;
}
