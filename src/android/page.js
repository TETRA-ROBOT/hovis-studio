// @ts-check
'use strict';
/**
 * What a phone has and a desktop window has not: a back button, and an app that is put away while a robot
 * moves. Loaded in Node by the tests too, so nothing of the page is touched before start().
 */

/** The same two questions as in main/main.js; the phone shows them. */
const LEAVE_WORDS = {
  busy: {
    ko: { message: '로봇과 일하는 중이에요.', detail: '지금 나가면 로봇 안의 모션이나 설정이 깨질 수 있어요. 끝날 때까지 기다려 주세요.', stay: '기다릴게요', leave: '그래도 나갈래요' },
    en: { message: 'The app is working on the robot.', detail: 'Leaving now can break the motions or settings inside the robot. Please wait until it is done.', stay: "I'll wait", leave: 'Leave anyway' },
  },
  unsaved: {
    ko: { message: '저장하지 않은 모션이 있어요.', detail: '지금 나가면 만든 모션이 사라져요. 스튜디오의 모션 화면에서 저장할 수 있어요.', stay: '돌아갈게요', leave: '저장 안 하고 나갈래요' },
    en: { message: 'There are motions you have not saved.', detail: 'If you leave now, they are gone. You can save them in the Motion screen of the Studio.', stay: 'Go back', leave: 'Leave without saving' },
  },
};

/** @param {{ native: import('./native').NativeBridge, backend: ReturnType<typeof import('../main/backend').createBackend> }} parts */
function start({ native, backend }) {
  const window = /** @type {any} */ (globalThis);
  const { document } = window;
  document.documentElement.classList.add('android');

  /** A message, the list of connections or the update window: whatever lies on top is closed first. */
  function closeTop() {
    const dialog = document.querySelector('dialog[open]');
    if (dialog) { dialog.close(); return true; }
    const open = document.querySelector('#overlay .modal-backdrop') || document.querySelector('#conn-center:not(.hidden)');
    if (!open) return false;
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    return true;
  }

  /** The page says with its beforeunload whether something would be lost, as it does to a browser. */
  function unsaved() {
    const event = new window.Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  }

  async function leave() {
    const why = backend.services.studio.busy ? 'busy' : unsaved() ? 'unsaved' : null;
    if (why && !(await native.call('ask', LEAVE_WORDS[why][document.documentElement.lang === 'en' ? 'en' : 'ko']))) return;
    window.dispatchEvent(new window.Event('pagehide')); // the page writes what it still holds
    await Promise.race([backend.close(), new Promise((r) => { setTimeout(r, 1500); })]);
    await native.call('finish');
  }

  let leaving = false;
  native.on('back', () => {
    if (closeTop() || leaving) return;
    if (window.__app && window.__app.place().area !== 'home') { window.__app.go('home'); return; }
    leaving = true;
    leave().catch((err) => console.error(err)).finally(() => { leaving = false; });
  });
  // The app goes to the background: buttons that are held down count as let go, so no robot walks on unseen.
  native.on('pause', () => { window.dispatchEvent(new window.Event('blur')); });
}

module.exports = { start, LEAVE_WORDS };
