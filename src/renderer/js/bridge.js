// "3D 로봇에 입혀 보기": takes a motion made in the playground to the Studio's motion editor.
import { state, addMotion, homePose, playMotion, robotName, selectRobot, stopMoving } from './app.js';
import { h, modal, toast } from './common/ui.js';
import { t } from './common/i18n.js';

const { servoIds, toStudioMotion, suggestRobots } = globalThis.HovisMotionBridge;
let asking = false;

/** Asks which robot should do it, the closest ones first. The one that is open in the Studio is chosen already. @returns {Promise<string | null>} robot id */
async function chooseRobot(servos) {
  const robots = suggestRobots(await window.studio.call('listRobots'), servos);
  if (!robots.length) return null;
  let picked = (robots.find((r) => r.id === state.robot?.id) ?? robots[0]).id;
  const list = h('div', { class: 'bridge-robots', role: 'radiogroup' }, robots.map((r) => h('button', {
    class: `bridge-robot ${r.id === picked ? 'active' : ''}`, role: 'radio', 'aria-checked': String(r.id === picked),
    onclick: (e) => {
      picked = r.id;
      for (const b of list.children) {
        b.classList.toggle('active', b === e.currentTarget);
        b.setAttribute('aria-checked', String(b === e.currentTarget));
      }
    },
  }, h('b', {}, robotName(r)), h('span', {}, t('bridge.dof', { n: r.dof })))));
  const answer = modal({
    emoji: '🤖', title: t('bridge.title'),
    body: h('div', {}, h('p', {}, t('bridge.desc', { n: servos })), list, h('p', { class: 'muted small' }, t('bridge.lights'))),
    buttons: [{ label: t('common.cancel'), value: false }, { label: t('common.ok'), value: true, primary: true }],
  });
  list.querySelector('.active').scrollIntoView({ block: 'nearest' });
  return (await answer) ? picked : null;
}

/** "번개춤", then "번개춤 2": two of the same name could not be told apart in the list and in blocks. @param {string} name */
function freeName(name) {
  const taken = new Set(state.motions.map((m) => m.name));
  let free = name;
  for (let n = 2; taken.has(free); n += 1) free = `${name} ${n}`;
  return free;
}

/** @param {any} motion of the playground @param {() => void} show goes to the Studio's motion screen @returns {Promise<boolean>} false: nothing to show, or cancelled */
export async function openInStudio(motion, show) {
  const servos = motion?.frames ? servoIds(motion).length : 0;
  if (!servos) {
    toast(t('bridge.none'), 'warn');
    return false;
  }
  if (asking) return false; // a double click asks once
  asking = true;
  const id = await chooseRobot(servos).finally(() => { asking = false; });
  if (!id) return false;
  stopMoving();
  if (state.robot?.id !== id) await selectRobot(id);
  const { motion: made, clamped } = toStudioMotion(motion, state.robot, homePose());
  const name = freeName(`${motion.emoji ? `${motion.emoji} ` : ''}${motion.name}`);
  addMotion(name, made, { own: true });
  show();
  toast(t('bridge.done', { name }), 'ok', '🤖');
  if (clamped) toast(t('bridge.clamped', { n: clamped }), 'info', '📐');
  playMotion(made);
  return true;
}
