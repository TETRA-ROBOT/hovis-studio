// The button under a "voltage" problem: raises the servo's voltage limit for now (RAM) and clears the alarm.
import { h, attempt, confirmBox, toast } from '../../common/ui.js';
import { t } from '../../common/i18n.js';
import { sound } from '../../common/sound.js';
import { api } from '../state.js';

/** @param {number} id @param {string[]} problems the servo's problem codes @returns {HTMLElement | null} */
export function easeVoltageButton(id, problems) {
  if (!problems.includes('power')) return null;
  return h('button', { class: 'btn btn-small', onclick: async () => {
    sound('click');
    if (!(await confirmBox(t('card.easeConfirm', { id }), { emoji: '🔕', danger: true }))) return;
    const done = await attempt(() => api('easeVoltage', id));
    if (!done) return;
    sound('success');
    toast(t('card.eased', { id, max: done.maxVolts.toFixed(1) }), 'ok', '🔕');
  } }, `🔕 ${t('card.ease')}`);
}
