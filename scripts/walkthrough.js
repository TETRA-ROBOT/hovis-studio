// Dev only: goes through the whole app the way a beginner would, headless and with virtual devices,
// checks what should happen and takes a picture of every main screen.
//   node scripts/walkthrough.js <folder> [1440x900]      every part at the same time, each in an app of its own
//   WALK=joints node scripts/shots.js <folder> scripts/walkthrough.js      one part (without WALK: one after the other)
const { spawn } = require('node:child_process');
const path = require('node:path');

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
    /** Answers the open question with its main (last) button. */
    yes: async () => {
      if (await until('a question is open', "document.querySelector('#overlay .modal-actions .btn:last-child')")) await js("document.querySelector('#overlay .modal-actions .btn:last-child').click()");
    },
    quiet: async () => {
      if (!(await until('messages go away', "!document.querySelector('.toast')", 20000))) console.log(`     still there: ${await js("[...document.querySelectorAll('.toast')].map((e) => e.textContent).join(' | ')")}`);
    },
    go: async (area, tab) => { await js(`window.__app.go(${text(area)}, ${text(tab ?? null)} ?? undefined)`); await wait(450); },
    key: (code, key) => js(`document.dispatchEvent(new KeyboardEvent('keydown', { code: ${text(code)}, key: ${text(key)}, bubbles: true, cancelable: true }))`),
  };
}

const PARTS = {
  /** Home, then playing with virtual servos, then their dance on a 3D robot. */
  async play({ js, shot, wait, until, check, click, press, go, quiet }) {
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
    const inSight = (selector) => `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight; })()`;
    check('the servos and the play buttons are in sight together', (await js(inSight('#area-play .playbar'))) && (await js(inSight('#area-play .dial'))));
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
  },

  /** The other playground screens. */
  async care({ js, shot, wait, until, check, click, go }) {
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
    await wait(500);
    await shot('08-care');
    await go('play', 'learn');
    await wait(400);
    await shot('09-learn');
    await js("window.__app.expert(true)");
    await go('play', 'lab');
    await wait(900);
    await shot('10-lab');
    await click('#lang-btn');
    await wait(500);
    await shot('11-lab-english');
    await go('play', 'play');
    await wait(500);
    await shot('12-play-english');
  },

  /** The Studio: building, motions, blocks, loading a DRC-005T, zero calibration. */
  async studio({ js, shot, wait, until, check, click, go, quiet, yes, key }) {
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
    const blockText = "window.__blocks.workspace.getBlocksByType('hovis_motion')[0]?.getField('M').getText()";
    await js(`(() => { const ws = window.__blocks.workspace; ws.clear();
      Blockly.serialization.workspaces.load({ blocks: { languageVersion: 0, blocks: [{ type: 'hovis_motion', x: 60, y: 50, fields: { M: window.__studio.state.motions.at(-1).key } }] } }, ws); })()`);
    const name = await js(blockText);
    await click('#prog-run');
    await until('the motion block plays', 'window.__studio.state.playing');
    await click('#prog-stop');
    await until('a program that was stopped says so', "document.getElementById('prog-state').textContent === '멈췄어요'");
    await js("window.__studio.selectRobot('kit:3dof-gripper')");
    await until('a motion that another robot has not is marked in its block', `${blockText} === '(없음) ${name}'`);
    await js("window.__studio.selectRobot('kit:humanoid-20')");
    await until('the block has its motion back', `${blockText} === ${JSON.stringify(name)}`);
    await click('#motion-list li:last-child');
    await js(`(() => { const ws = window.__blocks.workspace; ws.clear(); const num = (n) => ({ shadow: { type: 'math_number', fields: { NUM: n } } });
      Blockly.serialization.workspaces.load({ blocks: { languageVersion: 0, blocks: [{ type: 'controls_repeat_ext', x: 60, y: 50,
        inputs: { TIMES: num(1), DO: { block: { type: 'hovis_joint', fields: { J: '4', MS: 300 }, inputs: { DEG: num(45) },
          next: { block: { type: 'hovis_wait', inputs: { MS: num(300) } } } } } }, next: { block: { type: 'hovis_home', fields: { MS: 300 } } } }] } }, ws); })()`);
    await wait(400);
    await click('#prog-run');
    await until('the program ran', "document.getElementById('prog-state').textContent === '끝났어요'");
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
    await wait(900);
    await key('Space', ' ');
    await wait(400);
    const stopped = await js(`${s}.now.base_yaw`);
    await wait(500);
    check('the space bar stops it on the way', stopped > 0 && stopped < 89 && Math.abs((await js(`${s}.now.base_yaw`)) - stopped) < 0.5, `${Number(stopped).toFixed(1)}°`);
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
};

module.exports = async (app) => {
  const size = /^(\d+)x(\d+)$/.exec(process.env.WALK_SIZE ?? '');
  if (size) app.win.setContentSize(Number(size[1]), Number(size[2]));
  const tools = helpers(app);
  const shot = async (name) => { await app.wait(400); await app.shot(name); }; // five apps at once: the last change takes a moment to reach the screen
  for (const name of process.env.WALK ? [process.env.WALK] : Object.keys(PARTS)) {
    await app.js("window.__app.go('home'); if (document.documentElement.lang !== 'ko') document.getElementById('lang-btn').click()");
    await app.wait(300);
    await PARTS[name]({ ...app, ...tools, shot }).catch((e) => tools.check(`${name} went through`, false, e.message));
  }
  if (tools.failures.length) process.exitCode = 1;
};

/** Every part in an app of its own, all at once. */
async function runAll(folder, size = '1440x900') {
  const runs = Object.keys(PARTS).map((name) => new Promise((resolve) => {
    let out = '';
    const child = spawn(process.execPath, [path.join(__dirname, 'shots.js'), folder, __filename], { env: { ...process.env, WALK: name, WALK_SIZE: size } });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { out += d; });
    child.on('close', (code) => {
      const bad = code !== 0 || /^FAIL|\[renderer/m.test(out);
      console.log(`── ${name}: ${bad ? 'PROBLEMS' : 'everything worked'}\n${out.split('\n').filter((line) => line && !line.startsWith('saved')).join('\n')}\n`);
      resolve(!bad);
    });
  }));
  if (!(await Promise.all(runs)).every(Boolean)) process.exitCode = 1;
}

if (require.main === module) runAll(path.resolve(process.argv[2] ?? 'screenshots'), process.argv[3]);
