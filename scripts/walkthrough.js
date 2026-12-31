// Dev only: goes through the whole app the way a beginner would, headless and with virtual devices,
// checks what should happen and takes a picture of every main screen.
//   node scripts/walkthrough.js <folder> [1440x900]      every part in an app of its own, five at a time
//   WALK=joints node scripts/shots.js <folder> scripts/walkthrough.js      only one part
const { spawn } = require('node:child_process');
const path = require('node:path');

/** The 3D pictures are drawn by the processor here: more apps than this would only wait for each other. */
const AT_ONCE = 5;

/** Helpers for one running app. @param {{ js: (code: string) => Promise<any>, wait: (ms: number) => Promise<void> }} app */
function helpers({ js, wait }) {
  const failures = [];
  const say = (ok, what, detail = '') => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail === '' ? '' : ` (${detail})`}`);
    if (!ok) failures.push(what);
  };
  const text = JSON.stringify;
  /** Waits until an expression in the page is true. */
  const until = async (what, code, ms = 8000) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(60)) if (await js(`Boolean(${code})`)) return true;
    say(false, `timed out: ${what}`);
    return false;
  };
  return {
    failures, until, check: (what, ok, detail) => say(Boolean(ok), what, detail),
    click: (selector) => js(`(() => { const e = document.querySelector(${text(selector)}); if (!e) throw new Error('nothing to click: ' + ${text(selector)}); e.click(); })()`),
    /** Clicks the first visible button whose text contains this. */
    press: (label, inside = 'body') => js(`(() => { const e = [...document.querySelectorAll(${text(`${inside} button`)})].find((b) => b.offsetParent && b.textContent.includes(${text(label)}));
      if (!e) throw new Error('no button: ' + ${text(label)}); e.click(); })()`),
    /** Answers the open question (the top one) with its main (last) button. */
    yes: async () => {
      if (await until('a question is open', "document.querySelector('#overlay .modal-actions .btn:last-child')")) await js("[...document.querySelectorAll('#overlay .modal-actions .btn:last-child')].at(-1).click()");
    },
    quiet: async () => {
      if (!(await until('messages go away', "!document.querySelector('.toast')", 20000))) console.log(`     still there: ${await js("[...document.querySelectorAll('.toast')].map((e) => e.textContent).join(' | ')")}`);
    },
    go: async (area, tab) => { await js(`window.__app.go(${text(area)}, ${text(tab ?? null)} ?? undefined)`); await wait(450); },
    /** Presses a key where the cursor is; the letter is written unless the page says no, as with a real keyboard. */
    key: (code, key) => js(`(() => { const e = document.activeElement ?? document.body;
      if (e.dispatchEvent(new KeyboardEvent('keydown', { code: ${text(code)}, key: ${text(key)}, bubbles: true, cancelable: true })) && ${text(key)}.length === 1) document.execCommand('insertText', false, ${text(key)}); })()`),
    /** Puts a value into a field, as typing does; `nth` when there are several. */
    type: (selector, value, nth = 0) => js(`(() => { const e = document.querySelectorAll(${text(selector)})[${nth}]; if (!e) throw new Error('nothing to type into: ' + ${text(selector)});
      e.value = ${text(String(value))}; for (const what of ['input', 'change']) e.dispatchEvent(new Event(what, { bubbles: true })); })()`),
    /** Waits until a message says this. */
    told: (what, words, ms) => until(what, `document.getElementById('toasts').textContent.includes(${text(words)})`, ms),
  };
}

const PARTS = {
  /** Home, then playing with virtual servos, then their dance on a 3D robot. */
  async play({ js, shot, wait, until, check, click, press, go, quiet, type }) {
    await until('home is open', "document.body.dataset.area === 'home' && document.querySelectorAll('.home-step').length === 6");
    await shot('01-home');
    await click('.home-main');
    await until('virtual servos are connected', "window.__app.playground.connection()?.kind === 'sim'", 15000);
    await until('servo cards', "document.querySelectorAll('#area-play .servo-card').length >= 3", 15000);
    check('one click leads from home to playing', (await js('window.__app.place().tab')) === 'play');
    await press('춤', '#area-play');
    await wait(900);
    await shot('02-play');
    await press('멈춰', '#area-play');
    const [one, angle] = ['#area-play .servo-card[data-id="1"]', (deg) => `document.querySelector('#area-play .servo-card[data-id="1"] .dial-label').textContent === '${deg}°'`];
    await press('+90°', one);
    await until('a servo turns to 90°', angle(90));
    await click(`${one} .color-dot[data-color="red"]`);
    await until('and shines red', `document.querySelector('${one} .color-dot.active')?.dataset.color === 'red'`);
    await press('바퀴', one);
    await type(`${one} .wheel-slider`, 600);
    await until('as a wheel it goes on turning', `!(${angle(90)}) && !(${angle(0)})`);
    await press('멈춤', one);
    await wait(400);
    const rest = await js(`document.querySelector('${one} .dial-label').textContent`);
    await wait(400);
    check('and stops when it is told to', (await js(`document.querySelector('${one} .dial-label').textContent`)) === rest, rest);
    await go('play', 'teach');
    for (const pose of [[1, 40, 2, -30, 3, 60], [1, -40, 2, 30, 3, -20], [1, 30, 2, 30, 3, 30], [1, 0, 2, 0, 3, 0]]) {
      await js(`window.playground.call('moveMany', [${[0, 2, 4].map((i) => `{ id: ${pose[i]}, angle: ${pose[i + 1]} }`).join(',')}], 250)`);
      await wait(420);
      await click('.btn-snap');
      await wait(120);
    }
    await until('four poses', "document.querySelectorAll('#area-play .film .frame').length === 4");
    await go('home');
    await click('.home-step[data-step="motion"]');
    await until('the next step at home brings the dance to the Studio', "document.querySelector('.bridge-robots')");
    check('every robot with enough joints is offered', (await js("document.querySelectorAll('.bridge-robot').length")) > 10);
    await press('취소', '#overlay');
    await go('play', 'teach');
    await wait(500);
    const inSight = (selector) => `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight + 1; })()`; // a phone has parts of a pixel
    await until('the servos and the play buttons are in sight together', `${inSight('#area-play .playbar')} && ${inSight('#area-play .dial')}`);
    await shot('03-teach');
    await press('3D 로봇', '#area-play');
    await until('robot question', "document.querySelector('.bridge-robots')");
    await wait(250);
    await shot('04-to-3d');
    await click('#overlay .modal-actions .btn-primary');
    await until('the dance is in the Studio', "document.body.dataset.area === 'studio' && window.__studio.state.motions.some((m) => m.motion.frames.length === 4)");
    await quiet();
    await shot('05-studio-motion');
    check('the playground stays connected meanwhile', await js("window.__app.playground.connection()?.kind === 'sim'"));
    await click('#play-btn');
    await until('it was played', "document.getElementById('time-label').textContent && !window.__studio.state.playing");
    await click('#conn-btn');
    await wait(300);
    await shot('06-connections');
    await click('#conn-btn');
    await go('home');
    await wait(300);
    await shot('07-home-progress');
    const done = await js("[...document.querySelectorAll('.home-step.done')].map((e) => e.dataset.step)");
    check('the steps that were done are ticked', ['play', 'motion'].every((x) => done.includes(x)), done.join(', '));
    await click('#motion-list li'); // another motion than the dance
    await click('.home-step[data-step="motion"]');
    await until('the step opens the dance that is there already', "document.body.dataset.area === 'studio' && window.__studio.state.motions.length === 2 && window.__studio.state.active === 1");
  },

  /** The Studio: building, motions, blocks, loading a DRC-005T, zero calibration. */
  async studio({ js, shot, wait, until, check, click, go, quiet, yes, key, told }) {
    await js("window.__studio.selectRobot('kit:humanoid-20')");
    await go('studio', 'build');
    await js("document.querySelectorAll('#build-steps li')[4]?.click()");
    await wait(400);
    await shot('13-build');
    await click('#build-demo-take');
    await go('studio', 'motion');
    await js('window.__studio.selectFrame(2)');
    await quiet();
    const list = await js("document.querySelector('.joints-box').getBoundingClientRect().height");
    check('there is room for the list of joints', list >= 200, `${Math.round(list)} px`);
    await shot('14-motion');
    await go('studio', 'blocks');
    const blockTexts = "window.__blocks.workspace.getAllBlocks(true).map((b) => (b.getField('M') ?? b.getField('J'))?.getText()).filter(Boolean).join(' | ')";
    /** A program that plays a motion of the list, and then what comes `next`. */
    const programWithMotion = (nth, next) => js(`(() => { const ws = window.__blocks.workspace; ws.clear();
      Blockly.serialization.workspaces.load({ blocks: { languageVersion: 0, blocks: [{ type: 'hovis_motion', x: 60, y: 50, fields: { M: window.__studio.state.motions.at(${nth}).key }, next: ${JSON.stringify(next)} }] } }, ws); })()`);
    await programWithMotion(-1, { block: { type: 'hovis_joint', fields: { J: '15', MS: 300 } } });
    const wanted = await js(blockTexts);
    const name = await js('window.__studio.state.motions.at(-1).name');
    await click('#prog-run');
    await until('the motion block plays', 'window.__studio.state.playing');
    await click('#prog-stop');
    await until('a program that was stopped says so', "document.getElementById('prog-state').textContent === '멈췄어요'");
    await js("window.__studio.selectRobot('kit:3dof-gripper')");
    await until('blocks keep the motion and the joint that another robot has not', `${blockTexts} === '(없음) ${name} | (없음) 15'`);
    await js("window.__studio.selectRobot('kit:humanoid-20')");
    await until('and have them back with their own robot', `${blockTexts} === ${JSON.stringify(wanted)}`);
    await programWithMotion(0, { block: { type: 'hovis_joint', fields: { J: '15', MS: 300 } } });
    await js("window.__studio.selectRobot('kit:3dof-gripper')");
    await until('a motion nobody has touched is as good as the one of the other robot', `${blockTexts} === '새 모션 1 | (없음) 15'`);
    await click('#prog-run');
    await told('and the program runs there, up to the joint that is missing', '15번 관절이 없어요');
    await js("window.__studio.selectRobot('kit:humanoid-20')");
    await js(`(() => { const ws = window.__blocks.workspace; ws.clear();
      Blockly.serialization.workspaces.load({ blocks: { languageVersion: 0, blocks: [{ type: 'hovis_joint', x: 60, y: 50, fields: { J: '4', MS: 5000 } }] } }, ws); })()`);
    await click('#prog-run');
    await js("window.__blocks.workspace.getTopBlocks()[0].getField('MS').showEditor()");
    await until('a number of a block is open', "document.activeElement.classList.contains('blocklyHtmlInput')");
    await key('Space', ' ');
    await key('Space', ' ');
    await until('the space bar stops the program there, too', '!window.__studio.state.running');
    await js('Blockly.WidgetDiv.hide()');
    check('and leaves the number alone', (await js("window.__blocks.workspace.getTopBlocks()[0].getFieldValue('MS')")) === 5000);
    await click('#motion-list li:last-child');
    await js(`(() => { const ws = window.__blocks.workspace; ws.clear(); const num = (n) => ({ shadow: { type: 'math_number', fields: { NUM: n } } });
      Blockly.serialization.workspaces.load({ blocks: { languageVersion: 0, blocks: [{ type: 'controls_repeat_ext', x: 60, y: 50,
        inputs: { TIMES: num(1), DO: { block: { type: 'hovis_joint', fields: { J: '4', MS: 300 }, inputs: { DEG: num(45) },
          next: { block: { type: 'hovis_wait', inputs: { MS: num(300) } } } } } }, next: { block: { type: 'hovis_home', fields: { MS: 300 } } } }] } }, ws); })()`);
    await wait(400);
    await click('#prog-run');
    await until('the program ran', "document.getElementById('prog-state').textContent === '끝났어요'");
    await quiet();
    await shot('15-blocks');
    await js("window.studio.call('connect', 'virtual', 115200)");
    await until('virtual DRC-005T', 'window.__studio.state.connection?.virtual');
    await go('studio', 'robot');
    await click('#download-btn');
    await yes();
    await until('motions are in the virtual robot', "document.querySelectorAll('#robot-motions li[value]').length > 0", 40000);
    await quiet();
    await shot('16-load-robot');
    await click('#play-motion');
    await until('the robot plays a motion from its memory', "window.__studio.state.stored.has('motion') && window.__studio.state.playing");
    await js("document.getElementById('live-toggle').focus()"); // on a box, too
    await key('Space', ' ');
    await until('the space bar stops the robot', "/멈추라고/.test(document.getElementById('toasts').textContent) && !window.__studio.state.stored.size && !window.__studio.state.playing");
    await js('document.activeElement.blur()');
    await quiet();
    await go('studio', 'calib');
    await click('#calib-read');
    await until('servos were read', "document.querySelectorAll('#calib-rows td.ok, #calib-rows td.warn').length > 10");
    await shot('17-calibration');
    await click('#calib-apply');
    await yes();
    await until('the servos that were off are corrected', "document.querySelectorAll('#calib-rows td.warn').length === 0 && document.querySelectorAll('#calib-rows td.ok').length > 10", 20000);
    check('nothing went wrong', !(await js("document.querySelector('#calib-rows td.bad')")));
    await click('#lang-btn');
    await quiet();
    for (const [tab, name] of [['build', '18-build-english'], ['motion', '19-motion-english'], ['blocks', '20-blocks-english'], ['calib', '21-calibration-english']]) {
      await go('studio', tab);
      await wait(400);
      await shot(name);
    }
    check('the block program survived the change of language', (await js('window.__blocks.workspace.getAllBlocks().length')) >= 4);
    await go('studio', 'blocks');
    const gap = await js("(() => { const top = (e) => e.getBoundingClientRect().top; return top(window.__blocks.workspace.getTopBlocks(true)[0].getSvgRoot()) - top(document.getElementById('blockly')); })()");
    check('and is not pushed into the corner', gap > 10, `${Math.round(gap)} px below the edge`);
  },

  /** Joint control of both robots, which the app only knows from their definition files. */
  async joints({ js, shot, wait, until, check, click, press, go, quiet, key }) {
    const s = 'window.__app.joints.s';
    await go('robot', 'joints');
    await until('both robots are offered', "document.querySelectorAll('.robot-card').length >= 2");
    const connect = async (id) => {
      await click(`.robot-card[data-robot="${id}"]`);
      await until(`${id} is loaded`, `${s}.robot?.def.id === '${id}'`);
      await click('#joints-virtual');
      await until(`virtual ${id} answers`, `${s}.link?.kind === 'virtual' && ${s}.status`);
    };
    const reached = (name, deg) => `Math.abs((${s}.now['${name}'] ?? 999) - (${deg})) < 1`;
    await connect('hovis_lite');
    await js('window.__app.joints.move({ right_shoulder_pitch: -60, left_elbow: 40, head_yaw: 25 })');
    await until('three joints of HOVIS Lite moved together', `${reached('head_yaw', 25)} && ${reached('right_shoulder_pitch', -60)} && ${reached('left_elbow', 40)}`);
    await js("window.__app.joints.select('right_shoulder_pitch')");
    await wait(300);
    await shot('22-joints-hovis-lite');

    await connect('arm_s');
    await click('[data-pose="ready"]');
    await until('Arm S takes the ready pose', `${reached('shoulder', 22)} && !${s}.status.moving`);
    await js("window.__app.joints.select('shoulder')");
    await wait(900);
    const pair = await js(`${s}.status.servos.filter((x) => x.joint === 'shoulder')`);
    check('both servos of the shoulder follow it', pair.length === 2 && Math.abs(pair[0].angle - pair[1].angle) < 1, pair.map((x) => `${x.name} ${x.position} = ${x.angle.toFixed(1)}°`).join(', '));
    check('they turn in opposite directions', (pair[0].position - 512) * (pair[1].position - 512) < 0);
    await shot('23-joints-arm-s');

    const before = await js(`${s}.now.shoulder`);
    await js(`(() => { const e = document.querySelector('.joint-row[data-joint="shoulder"] input[type=number]'); e.value = '150'; e.dispatchEvent(new Event('change')); })()`);
    await wait(700);
    check('a command past the limit does not move the robot', Math.abs((await js(`${s}.now.shoulder`)) - before) < 0.5);
    check('and says why', await js("/110/.test(document.querySelector('.toast')?.textContent ?? '')"));
    await shot('24-joints-over-limit');
    const refused = await js("window.robots.call('move', { shoulder: 150 }, 1).then(() => null, (e) => e.code)");
    check('the app service refuses it too', refused === 'over_limit', refused);
    await press('힘빼기', '#tab-joints');
    await until('relaxed', `${s}.status.torque === false`);
    await press('힘주기', '#tab-joints');
    await until('holding', `${s}.status.torque === true`);
    await js('window.__app.joints.move({ base_yaw: 90 }, { least: 3 })');
    await js("(() => { const e = document.querySelector('.joint-row[data-joint=\"shoulder\"] input[type=number]'); e.focus(); e.select(); document.execCommand('insertText', false, '30'); })()"); // in a number box, too
    const held = await js(`${s}.now.shoulder`);
    await wait(900);
    await key('Space', ' ');
    await wait(400);
    const stopped = await js(`${s}.now.base_yaw`);
    await wait(500);
    check('the space bar stops it on the way', stopped > 0 && stopped < 89 && Math.abs((await js(`${s}.now.base_yaw`)) - stopped) < 0.5, `${Number(stopped).toFixed(1)}°`);
    await js('document.activeElement.blur()');
    await wait(400);
    check('and the angle that was only typed is dropped', Math.abs((await js(`${s}.now.shoulder`)) - held) < 0.5);
    await quiet();
    await js("document.getElementById('joints-unverified')?.setAttribute('open', ''); document.getElementById('joints-unverified')?.scrollIntoView()");
    await wait(200);
    await shot('25-joints-unverified');
    await click('#lang-btn');
    await wait(400);
    await js("document.getElementById('tab-joints').scrollTop = 0");
    await shot('26-joints-english');
  },

  /** The fleet screen with the practice robot: walking, a map, a goal. */
  async fleet({ js, shot, wait, until, check, click, go, quiet }) {
    const st = 'window.__fleet.status.get(window.__fleet.selected)';
    await go('robot', 'fleet');
    await shot('27-fleet-empty');
    await click('#fleet-practice');
    await until('practice HOVIS is connected', st, 10000);
    await js("document.getElementById('fleet-motion-no').value = ''");
    await click('#fleet-motion-play');
    await until('no motion without a number', "/번호를 적어/.test(document.getElementById('toasts').textContent)");
    check('and the robot stands still', (await js(`${st}.mode`)) !== 'motion', await js(`${st}.mode`));
    await click('#fleet-mapping');
    await until('mapping started', `${st}?.mapping`);
    const drive = async (vx, wz, ms) => {
      for (const end = Date.now() + ms; Date.now() < end; await wait(150)) await js(`window.studio.call('fleetDrive', window.__fleet.selected, ${vx}, 0, ${wz})`);
    };
    await drive(0.1, 0, 2600);
    await drive(0, 0.6, 1300);
    await drive(0.1, 0, 2600);
    await until('there is a map', 'window.__fleet.map', 10000);
    const steps = await js(`${st}.steps`);
    check('it walked', steps > 0, `${steps} steps`);
    await until('it stands still again', `${st}.mode !== 'walking'`);
    const from = await js(`(({ x, y }) => ({ x, y }))(${st})`);
    await js(`window.studio.call('fleetGoto', window.__fleet.selected, ${from.x} + 0.3, ${from.y}, 0)`);
    await until('it reaches a goal by itself', `${st}.goal_state === 'reached'`, 40000);
    await js("window.studio.call('fleetGoto', window.__fleet.selected, 3.4, 0, 0)");
    await until('it finds the way through the door to a place behind a wall', "window.__fleet.plan.some(([x, y]) => x > 2.4 && y > 1.7)");
    await click('#fleet-fit');
    await quiet();
    await shot('28-fleet');
    await click('#lang-btn');
    await wait(500);
    await shot('29-fleet-english');
  },

  /** The rest of the fleet screen: measuring a step, and finding the way on a map that was saved. */
  async maps({ js, win, wait, until, check, click, go, yes, type, told }) {
    const st = 'window.__fleet.status.get(window.__fleet.selected)';
    await go('robot', 'fleet');
    await click('#fleet-practice');
    await until('practice HOVIS is connected', st, 10000);
    await click('#fleet-mapping'); // only with a map the lidar can tell how far it went
    await until('there is a map', `${st}?.mapping && ${st}.pose_frame === 'map' && window.__fleet.map`, 10000);
    const forward = `${st}.walks.find((w) => w.walk === 'forward')`;
    const before = await js(`${forward}.dx`);
    await type('#walk-cal-count', 3);
    await click('#walk-cal-run');
    await until('three steps are measured with the lidar', "Number(document.getElementById('walk-cal-dx').value) > 5 && !window.__fleet.walkCal?.running", 15000);
    await click('#walk-cal-save');
    await yes();
    await until('the robot keeps how far a step really goes', `${forward}.dx < ${before} - 0.004`);
    check('the walking step is corrected', true, `${(before * 100).toFixed(1)} → ${((await js(`${forward}.dx`)) * 100).toFixed(1)} cm`);

    await type('#fleet-map-name', '우리집 거실');
    await click('#fleet-save-map');
    await until('the robot keeps the map', "[...document.getElementById('fleet-nav-map').options].some((o) => o.value === '우리집 거실')");
    await type('#fleet-nav-map', '우리집 거실');
    await click('#fleet-nav-start');
    await yes();
    await told('finding the way on the saved map', '지도로 길찾기를 켰어요');
    await click('#fleet-fit');
    await wait(500);
    /** Clicks a place on the map with the real mouse. */
    const tap = async (x, y) => {
      const at = await js(`(() => { const r = document.getElementById('fleet-canvas').getBoundingClientRect(); const v = window.__fleet.view;
        return { x: Math.round(r.left + r.width / 2 + (${x} - v.cx) * v.scale), y: Math.round(r.top + r.height / 2 - (${y} - v.cy) * v.scale) }; })()`);
      for (const event of ['mouseMove', 'mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type: event, ...at, button: 'left', clickCount: 1 });
      await wait(200);
    };
    const near = (x, y, m) => `Math.hypot(${st}.x - (${x}), ${st}.y - (${y})) < ${m}`;
    await click('#fleet-pose-mode');
    await tap(1.6, 0);
    await until('the robot is told where it stands', near(1.6, 0, 0.1));
    await click('#fleet-goal-mode');
    await tap(1.3, 0);
    await until('and walks to the goal picked on the map', `${st}.goal_state === 'reached' && ${near(1.3, 0, 0.15)}`, 30000);
    await click('#fleet-nav-stop');
    await until('finding the way is off again', `!${st}.navigating`);
  },

  /** Home without a dance, then looking after servos and learning about them. */
  async care({ js, shot, wait, until, check, click, press, go, yes, type, told, quiet }) {
    await click('.home-step[data-step="motion"]');
    await until('without a dance, putting it on a robot begins with making one', "window.__app.place().tab === 'teach' && document.querySelector('.btn-snap')", 20000);
    check('and says so', await js("/찰칵/.test(document.getElementById('toasts').textContent)"));
    await go('home');
    await click('.home-second');
    await until('for the own servos a cable can be chosen', "window.__app.place().tab === 'connect' && document.querySelector('#area-play .choice-real') && !window.__app.playground.connection()");
    await go('home');
    await click('.home-main');
    await until('servo cards', "document.querySelectorAll('#area-play .servo-card').length >= 3", 20000);
    await go('play', 'care');
    await until('the check-up shows model and voltage', "/DRS-\\d{4}.*\\d V/s.test(document.querySelector('.care .health').textContent)");
    await shot('08-care');
    await js("document.querySelectorAll('.care .pick')[2].click()");
    await type('.care .num-input.big', 7);
    await press('바꾸기', '.care .care-card');
    await yes();
    await told('a servo gets another number', '3번 친구가 이제 7번이에요');
    await press('다시 시작하기', '.care');
    await told('and starts again', '다시 시작했어요');
    await press('다시 찾기', '.care');
    await told('looking for servos finds all three', '3명 찾았어요', 30000);
    check('the changed one by its new number', await js("/#7/.test(document.querySelector('.care .picker').textContent) && !/#3/.test(document.querySelector('.care .picker').textContent)"));
    await click('#settings-btn');
    await js("[...document.querySelectorAll('.settings .switch')].at(-1).click()");
    await until('expert mode asks a grown-up first', "document.querySelector('#overlay .num-input.big')");
    await js("(() => { const e = document.querySelector('#overlay .num-input.big'); const [, a, b] = /(\\d+) × (\\d+)/.exec(e.closest('.modal').textContent); e.value = a * b; })()");
    await yes();
    await until('and is on after the right answer', "[...document.querySelectorAll('.settings .switch')].at(-1).classList.contains('on')");
    await yes();
    const gain = "document.querySelector('.gain-grid input')?.value";
    await until('the tools for experts read the gains', gain);
    const before = await js(gain);
    await type('.gain-grid input', 555);
    await press('쓰기', '.care-card:has(.gain-grid)');
    await told('and write them', '썼어요!');
    await press('읽기', '.care-card:has(.gain-grid)');
    await until('the servo has the new one', `${gain} === '555'`);
    await press('공장 초기화', '.care');
    await yes();
    await told('a factory reset', '처음 상태로 돌아갔어요');
    await press('읽기', '.care-card:has(.gain-grid)');
    await until('brings the old one back', `${gain} === '${before}'`);

    await go('play', 'learn');
    await quiet();
    await shot('09-learn');
    await press('전압', '.learn-nav');
    const sum = "document.querySelector('.calc-out')?.textContent ?? ''";
    await until('the calculator starts with four servos', `(${sum}).includes('서보 4개')`);
    await type('.calc-inputs input', 10);
    await until('and works out the power for ten', `(${sum}).includes('서보 10개')`);
    await press('프로그래밍', '.learn-nav');
    await until('a packet is there to look at', "document.querySelector('.packet-hex')");
    await press('불 켜기', '.learn');
    await until('one that switches a light on', "/RAM_WRITE/.test(document.querySelector('.packet-out').textContent)");
    await press('이 패킷 보내기', '.learn');
    await until('the servo shines green', "window.playground.call('readMemory', 1, 'ram').then((r) => r.values.ledControl === 1)");
    // our own observer hears of it right after the one of the lesson
    await js(`new Promise((seen) => { const end = document.querySelector('.learn-end'); end.scrollIntoView();
      new IntersectionObserver((list, self) => { if (list.some((e) => e.isIntersecting)) { self.disconnect(); seen(); } }).observe(end); })`);
    await go('home');
    check('a lesson read to its end is ticked at home', await js(`document.querySelector('.home-step[data-step="learn"]').classList.contains('done')`));
  },

  /** The laboratory for experts: registers, graph, check-up by repetition, packets. */
  async lab({ js, shot, wait, until, check, click, press, go, yes, type, told, quiet }) {
    await click('.home-main');
    await until('servo cards', "document.querySelectorAll('#area-play .servo-card').length >= 3", 20000);
    await press('모두 힘주기', '#area-play');
    await js('window.__app.expert(true)');
    await go('play', 'lab');
    await until('the table of registers', "document.querySelectorAll('.reg-table tbody tr').length > 30");
    await shot('10-lab');
    const led = '.reg-input[data-key="ledControl"]';
    await type(led, 2);
    await js(`document.querySelector('${led}').closest('tr').querySelector('button').click()`);
    await told('a register is written', '= 2');
    await until('the table shows its new value', `document.querySelector('${led}').closest('tr').children[2].textContent === '2'`);
    await press('RAM → EEP', '.lab');
    await yes();
    await told('RAM is kept in EEP', 'EEP 에 저장했어요');

    await press('그래프', '.lab-nav');
    const pos = "Number(/pos (\\d+)/.exec(document.querySelector('.readout').textContent)?.[1] ?? NaN)";
    await until('the graph draws what comes in', `${pos} > 0`);
    await press('▶ A', '.lab');
    await until('and shows the servo turn to one side', `${pos} < 400`);
    await press('▶ C', '.lab');
    await until('and to the other', `${pos} > 600`);

    await press('반복 점검', '.lab-nav');
    for (const nth of [1, 3, 5]) await type('.aging-grid input', 200, nth);
    await type('.lab-side > .inline input', 50, 1);
    await type('.lab-side > .inline input', 1, 2);
    await press('점검 시작', '.lab');
    await until('a check-up of one round ends well', "/모두 목표에 잘 도착했어요/.test(document.querySelector('.verdict').textContent) && /점검 시작/.test(document.querySelector('.lab-side .btn-primary').textContent)", 20000);

    await press('패킷 창', '.lab-nav');
    await wait(300);
    await type('.send-row .num-input', 2);
    await js("[...document.querySelectorAll('.send-row button')].at(-1).click()");
    await told('a servo answers a packet made by hand', '대답 1개를 받았어요');
    await until('and the window shows question and answer', "document.querySelector('.console-log .pkt.tx') && document.querySelector('.console-log .pkt.rx')");

    await press('레지스터', '.lab-nav');
    await click('#lang-btn');
    await quiet();
    await shot('11-lab-english');
    await go('play', 'play');
    await wait(500);
    await shot('12-play-english');
  },
};

module.exports = async (app) => {
  const name = process.env.WALK;
  if (!PARTS[name]) throw new Error(`WALK is one of ${Object.keys(PARTS).join(', ')}`);
  const size = /^(\d+)x(\d+)$/.exec(process.env.WALK_SIZE ?? '');
  if (size) app.win.setContentSize(Number(size[1]), Number(size[2]));
  const tools = helpers(app);
  const shot = async (name) => { await app.wait(400); await app.shot(name); }; // several apps at once: the last change takes a moment to reach the screen
  await app.js("window.__app.go('home'); if (document.documentElement.lang !== 'ko') document.getElementById('lang-btn').click()");
  await app.wait(300);
  await PARTS[name]({ ...app, ...tools, shot }).catch((e) => tools.check(`${name} went through`, false, e.message));
  if (tools.failures.length) process.exitCode = 1;
};

/** Every part in an app of its own, a few at a time. */
async function runAll(folder, size = '1440x900') {
  require('electron'); // after a fresh install this unpacks Electron: once here, not in every app at the same time
  const waiting = Object.keys(PARTS);
  const run = (name) => new Promise((resolve) => {
    let out = '';
    const child = spawn(process.execPath, [path.join(__dirname, 'shots.js'), folder, __filename], { env: { ...process.env, WALK: name, WALK_SIZE: size } });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { out += d; });
    child.on('close', (code) => {
      const bad = code !== 0 || /^FAIL|\[renderer/m.test(out);
      console.log(`── ${name}: ${bad ? 'PROBLEMS' : 'everything worked'}\n${out.split('\n').filter((line) => line && !line.startsWith('saved')).join('\n')}\n`);
      if (bad) process.exitCode = 1;
      resolve();
    });
  });
  const worker = async () => { while (waiting.length) await run(waiting.shift()); };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
}

if (require.main === module) runAll(path.resolve(process.argv[2] ?? 'screenshots'), process.argv[3]);
