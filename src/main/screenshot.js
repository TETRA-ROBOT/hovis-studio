// @ts-check
'use strict';
/**
 * Dev-only: walks the screens and saves PNGs (npm run screenshot). Needs HOVIS_DRSIM_DIR for the
 * HOVIS robots; STUDIO_DEMO_MOTION may point at a .dmt to load into the editor.
 * STUDIO_SCRIPT=<file.js> runs your own walk-through instead: module.exports = async ({ js, shot, wait, win }) => {}.
 * STUDIO_KIT=<kit id> (or "all") only checks built-in kits: every assembly step, the finished robot
 * from front and side, and every demo frame, as kit-<id>-*.png.
 */
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const dmt = require('../core/dmt');
const { toPlain } = require('./studio-service');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(win, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const js = (code) => win.webContents.executeJavaScript(code);
  const shot = async (name) => {
    win.webContents.invalidate(); // a hidden or idle window may otherwise hand back its last frame
    const painted = await js('new Promise((r) => { const t = setTimeout(() => r(false), 1000); requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(t); r(true); })); })');
    if (!painted) console.log(`(no frame painted before ${name})`);
    let image = await win.webContents.capturePage();
    const width = Number(process.env.STUDIO_SHOT_WIDTH) || 0; // README pictures: 1440 wide whatever the screen scale
    if (width && image.getSize().width > width) image = image.resize({ width, quality: 'best' });
    fs.writeFileSync(path.join(dir, `${name}.png`), image.toPNG());
    console.log(`saved ${name}.png`);
  };
  win.webContents.on('console-message', (event) => {
    // @ts-ignore
    const { level, message } = event;
    if (level === 'error' || level === 'warning') console.log(`[renderer ${level}] ${message}`);
  });
  /** Answers every question of the page with its main (last) button, so nothing waits for a person. */
  const yesToAll = () => js("new MutationObserver(() => document.querySelector('#overlay .modal-actions .btn:last-child')?.click()).observe(document.getElementById('overlay'), { childList: true, subtree: true }); 0");
  try {
    await new Promise((r) => win.webContents.once('did-finish-load', r));
    win.setContentSize(1440, 900);
    if (process.env.STUDIO_SCRIPT) {
      await wait(1200);
      await require(path.resolve(process.env.STUDIO_SCRIPT))({ js, shot, wait, win });
      return;
    }
    await wait(2500);
    const robots = await js('window.__studio.state.robots.filter((r) => !r.missing).map((r) => r.id)');
    console.log('robots', robots.length);
    const kitShots = async (id) => {
      const name = id.slice(4);
      await js(`window.__studio.selectRobot(${JSON.stringify(id)})`);
      await wait(1200);
      await js("window.__studio.setTab('build')");
      await wait(500);
      const steps = await js('(window.__studio.state.robot.kit.steps || []).length');
      for (let i = 0; i <= steps; i += 1) {
        await js(`(() => { const li = document.querySelectorAll('#build-steps li')[${i}]; if (li) li.click(); else { for (let k = 0; k < 99; k += 1) document.getElementById('build-next').click(); } })()`);
        await wait(350);
        await shot(`kit-${name}-step-${i + 1 > steps ? 'done' : i + 1}`);
      }
      for (const v of ['front', 'side']) {
        await js(`window.__studio.viewer.view('${v}')`);
        await wait(300);
        await shot(`kit-${name}-${v}`);
      }
      await js("document.getElementById('build-demo-take').click(); window.__studio.setTab('motion')");
      await wait(600);
      const frames = await js('window.__studio.state.motions[window.__studio.state.active].motion.frames.length');
      for (let k = 0; k < frames; k += 1) {
        await js(`window.__studio.selectFrame(${k})`);
        await wait(350);
        await shot(`kit-${name}-demo-${k + 1}`);
      }
    };
    const pick = async (re) => {
      const id = robots.find((r) => re.test(r));
      if (!id) return false;
      await js(`window.__studio.selectRobot(${JSON.stringify(id)})`);
      await wait(1500);
      return true;
    };
    if (process.env.STUDIO_FLEET) {
      // 관제 tab against a robot (or `node scripts/fake-hovis.js 9090 lite 8`) at STUDIO_FLEET.
      await yesToAll();
      await js("window.__studio.setTab('fleet')");
      await wait(600);
      await shot('fleet-1-empty');
      await js(`(async () => { for (const r of await window.studio.call('fleetList')) await window.studio.call('fleetRemove', r.id); })()`);
      await js(`(() => { document.getElementById('fleet-add').classList.remove('hidden');
        document.getElementById('fleet-add-name').value = '거실 Lite';
        document.getElementById('fleet-add-address').value = ${JSON.stringify(process.env.STUDIO_FLEET)};
        document.getElementById('fleet-add').requestSubmit(); })()`);
      await wait(2000);
      await shot('fleet-2-connected');
      await js("window.studio.call('fleetMapping', window.__fleet.selected, false)"); // a fresh map, also when the robot was still mapping
      await wait(300);
      await js("document.getElementById('fleet-mapping').click()");
      await wait(500);
      const id = await js('window.__fleet.selected');
      const drive = async (vx, vy, wz, ms) => {
        const end = Date.now() + ms;
        while (Date.now() < end) {
          await js(`window.studio.call('fleetDrive', ${JSON.stringify(id)}, ${vx}, ${vy}, ${wz})`);
          await wait(200);
        }
      };
      await drive(0.1, 0, 0, 3000);
      await drive(0, 0, 0.6, 1200);
      await drive(0.1, 0, 0, 2500);
      await shot('fleet-3-mapping');
      await drive(0, 0, 0.6, 1500);
      await drive(0.1, 0, 0, 3500);
      await wait(1500);
      await js("document.getElementById('fleet-fit').click()");
      await wait(400);
      await shot('fleet-4-map');

      // nav2: a real mouse press and drag on the map in goal mode (truth (1.2, 2.4) = map (0.6, 1.8))
      const at = async (x, y) => js(`(() => { const c = document.getElementById('fleet-canvas').getBoundingClientRect(), v = window.__fleet.view;
        return [Math.round(c.left + c.width / 2 + (${x} - v.cx) * v.scale), Math.round(c.top + c.height / 2 - (${y} - v.cy) * v.scale)]; })()`);
      await js("document.getElementById('fleet-follow').checked = false; document.getElementById('fleet-goal-mode').click()");
      await wait(300);
      const [gx, gy] = await at(0.6, 1.8);
      win.webContents.sendInputEvent({ type: 'mouseDown', x: gx, y: gy, button: 'left', clickCount: 1 });
      for (let k = 1; k <= 4; k += 1) {
        win.webContents.sendInputEvent({ type: 'mouseMove', x: gx + 10 * k, y: gy, button: 'left' });
        await wait(30);
      }
      await shot('fleet-5-aim');
      win.webContents.sendInputEvent({ type: 'mouseUp', x: gx + 40, y: gy, button: 'left', clickCount: 1 });
      await wait(2500);
      await shot('fleet-6-goal-moving');
      for (let k = 0; k < 40 && (await js(`window.__fleet.status.get(window.__fleet.selected)?.goal_state`)) === 'moving'; k += 1) await wait(500);
      await shot('fleet-7-goal-done');

      // 걸음 보정: walk 5 steps forward, the measured distance fills in from the map pose
      await js(`(() => { document.getElementById('walk-cal-walk').value = 'forward'; document.getElementById('walk-cal-walk').dispatchEvent(new Event('change'));
        document.getElementById('walk-cal-count').value = '5'; document.getElementById('walk-cal-run').click();
        document.getElementById('walk-cal-run').closest('.box').scrollIntoView(); })()`);
      await wait(1500);
      await shot('fleet-8-walk-cal-running');
      for (let k = 0; k < 40 && (await js(`!!window.__fleet.status.get(window.__fleet.selected)?.calibrating`)); k += 1) await wait(500);
      await wait(800);
      await shot('fleet-9-walk-cal-done');

      // 영점 보정 through the robot's computer
      const many = robots.find((r) => /humanoid_20\.dhf$/.test(r))
        || await js("window.__studio.state.robots.filter((r) => r.family === 'kit').sort((a, b) => b.dof - a.dof)[0]?.id");
      if (many) await js(`window.__studio.selectRobot(${JSON.stringify(many)})`);
      await wait(1200);
      await js("window.__studio.setTab('calib')");
      await wait(600);
      await js(`(() => { const s = document.getElementById('calib-source'); s.dispatchEvent(new Event('focus')); })()`);
      await wait(400);
      await js(`(() => { const s = document.getElementById('calib-source'); s.value = ${JSON.stringify(id)}; s.dispatchEvent(new Event('change')); })()`);
      await js("document.getElementById('calib-read').click()");
      await wait(1500);
      await shot('calib-1-fleet-read');
      await js("document.getElementById('calib-apply').click()");
      for (let k = 0; k < 60 && (await js("/중…/.test(document.getElementById('calib-state').textContent)")); k += 1) await wait(500);
      await shot('calib-1b-fleet-applied');
      await calibUsb();
      return;
    }
    if (process.env.STUDIO_README) {
      // the pictures in README.md, with the built-in 20-axis humanoid (no DR-SIM needed)
      await yesToAll();
      await pick(/^kit:humanoid-20$/);
      await js("window.__studio.setTab('build')");
      await wait(500);
      await js("document.querySelectorAll('#build-steps li')[4]?.click()");
      await wait(600);
      await shot('studio-build');
      await js("document.getElementById('build-demo-take').click(); window.__studio.setTab('motion')");
      await wait(800);
      await js('window.__studio.selectFrame(2)');
      await wait(2600); // let the toast go
      await shot('studio-motion');
      await js("window.__studio.setTab('blocks')");
      await wait(600);
      await js(`(() => { const ws = Blockly.getMainWorkspace(); ws.clear();
        const num = (n) => ({ shadow: { type: 'math_number', fields: { NUM: n } } });
        Blockly.serialization.workspaces.load({ blocks: { languageVersion: 0, blocks: [{ type: 'controls_repeat_ext', x: 60, y: 50,
          inputs: { TIMES: num(3), DO: { block: { type: 'hovis_motion', next: { block: { type: 'hovis_joint', inputs: { DEG: num(45) },
            next: { block: { type: 'hovis_wait', inputs: { MS: num(500) } } } } } } } },
          next: { block: { type: 'hovis_home' } } }] } }, ws);
        const m = ws.getBlocksByType('hovis_motion')[0]; const opts = m.getField('M').getOptions();
        m.setFieldValue(opts[opts.length - 1][1], 'M'); })()`);
      await wait(600);
      await shot('studio-blocks');
      await js("window.studio.call('connect', 'virtual', 115200)");
      await wait(800);
      await js("window.__studio.setTab('robot')");
      await wait(500);
      await js("document.getElementById('download-btn').click()");
      for (let k = 0; k < 120 && !(await js("/넣었어요/.test(document.getElementById('download-state').textContent)")); k += 1) await wait(500);
      for (let k = 0; k < 40 && (await js("/중…/.test(document.getElementById('download-state').textContent)")); k += 1) await wait(500);
      await wait(2800);
      await shot('studio-download');
      await js("window.__studio.setTab('calib')");
      await wait(600);
      await calibUsb();
      return;
    }
    if (process.env.STUDIO_UPDATE_URL) {
      // the update dialog against scripts/fake-release.js: the start-up check opens it by itself
      await wait(3500);
      await shot('update-1-dialog');
      // download (not install) through the same code, with progress in the dialog
      const { Updater } = require('./updater');
      const u = new Updater((event, payload) => win.webContents.send(event, payload));
      const r = await u.check();
      const done = u.download();
      await wait(800);
      await shot('update-2-downloading');
      const file = await done;
      const sha = require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');
      console.log('update', r.latest, r.kind, path.basename(file), u.release.asset.digest === `sha256:${sha}` ? 'sha256 ok' : 'sha256 MISMATCH');
      await wait(300);
      await shot('update-3-downloaded');
      fs.rmSync(file, { force: true });
      return;
    }
    if (process.env.STUDIO_CALIB) {
      if (!(await pick(/humanoid_20\.dhf$/))) await pick(/^kit:humanoid-20$/);
      await yesToAll();
      await js("window.__studio.setTab('calib')");
      await wait(600);
      await calibUsb();
      return;
    }
    async function calibUsb() {
      // 영점 보정 over USB with the virtual robot
      await js(`(async () => { await window.studio.call('connect', 'virtual', 115200);
        const s = document.getElementById('calib-source'); s.dispatchEvent(new Event('focus'));
        await new Promise((r) => setTimeout(r, 300)); s.value = 'usb'; s.dispatchEvent(new Event('change')); })()`);
      await wait(800);
      await js("document.getElementById('calib-read').click()");
      await wait(1500);
      await shot('calib-2-usb-read');
      await js("document.getElementById('calib-apply').click()");
      for (let k = 0; k < 60 && (await js("/중…/.test(document.getElementById('calib-state').textContent)")); k += 1) await wait(500);
      await wait(300);
      await shot('calib-3-usb-applied');
    }
    if (process.env.STUDIO_KIT) {
      const want = process.env.STUDIO_KIT;
      for (const id of robots.filter((r) => r.startsWith('kit:') && (want === 'all' || r === `kit:${want}`))) {
        await kitShots(id);
      }
      return;
    }
    await pick(/humanoid_20\.dhf$/);
    await shot('1-motion-lite');
    if (process.env.STUDIO_LEGS) {
      for (const v of ['front', 'side']) {
        await js(`window.__studio.viewer.view('${v}'); window.__studio.viewer.orbit.dist = 600; window.__studio.viewer.orbit.target.y = -150; window.__studio.viewer.updateCamera()`);
        await wait(300);
        await shot(`legs-${v}`);
      }
      return;
    }
    const demo = process.env.STUDIO_DEMO_MOTION;
    if (demo && fs.existsSync(demo)) {
      const m = toPlain(dmt.parseDmt(fs.readFileSync(demo), path.basename(demo, '.dmt')));
      await js(`(() => { const s = window.__studio.state; s.motions.push({ key: 'demo', name: ${JSON.stringify(m.name)}, file: '', motion: ${JSON.stringify(m)}, dirty: false });
        s.active = s.motions.length - 1; s.frame = -1; window.__studio.refresh(); })()`);
      await wait(300);
      await js('window.__studio.selectFrame(3)');
      await wait(800);
      await shot('2-motion-frame');
    }
    await js(`(() => { const r = document.querySelector('.joint[data-id="1"] input[type=range]');
      const v = Number(r.value), lo = Number(r.min), hi = Number(r.max);
      r.value = String(v + 60 <= hi ? v + 60 : v - 60 >= lo ? v - 60 : (lo + hi) / 2); r.dispatchEvent(new Event('input')); })()`);
    await js('window.__studio.viewer.highlight(1)');
    await wait(500);
    await shot('3-joint-edit');
    // Pose read: the virtual robot holds the edited pose; reset the 3D robot, then read the pose back.
    await js("window.studio.call('connect', 'virtual', 115200)");
    await wait(300); // the page learns of the connection by event
    await js('(() => { const s = window.__studio; s.state.live = true; s.setPose(s.state.pose); })()');
    await wait(400);
    const sent = await js('window.__studio.state.pose.slice(0, window.__studio.state.robot.motorCount)');
    await js("(() => { const s = window.__studio; s.state.live = false; document.getElementById('pose-home').click(); })()");
    await wait(300);
    await js("document.getElementById('pose-read').click()");
    await wait(800);
    const read = await js('window.__studio.state.pose.slice(0, window.__studio.state.robot.motorCount)');
    console.log('pose read', JSON.stringify(read) === JSON.stringify(sent.map((p) => Math.max(0, Math.min(1023, p)))) ? 'matches' : `differs ${sent} / ${read}`);
    await shot('3b-pose-read');
    await js("window.studio.call('disconnect')");
    if (process.env.STUDIO_REAL_ROBOT) {
      // A real DRC on a serial port: find it, then read its pose (read-only, nothing moves).
      await js("document.getElementById('teach').open = true; document.getElementById('teach-find').click()");
      for (let i = 0; i < 60 && !(await js('!!window.__studio.state.connection')); i += 1) await wait(500);
      await wait(300);
      await shot('3c-teach-found');
      const frames = await js('window.__studio.state.motions[window.__studio.state.active].motion.frames.length');
      await js("document.getElementById('teach-read').click()");
      await wait(1500);
      const after = await js('window.__studio.state.motions[window.__studio.state.active].motion.frames.length');
      console.log('real robot', JSON.stringify(await js('window.__studio.state.connection')), 'frames', frames, '->', after);
      await shot('3d-teach-read');
      await js("document.getElementById('teach').open = false; window.studio.call('disconnect')");
      await wait(300);
      return;
    }
    if (await pick(/hovis_Fighter/)) await shot('4-fighter');
    if (await pick(/^kit:1dof-servo$/)) {
      await js("window.__studio.setTab('build')");
      await wait(600);
      await shot('5-build');
      await js("window.__studio.setTab('motion')");
    }
    await pick(/humanoid_20\.dhf$/);
    await js("window.__studio.setTab('blocks')");
    await wait(800);
    await js(`Blockly.serialization.workspaces.load({ blocks: { blocks: [{ type: 'controls_repeat_ext', x: 30, y: 30,
      inputs: { TIMES: { shadow: { type: 'math_number', fields: { NUM: 3 } } }, DO: { block: { type: 'hovis_joint', fields: { J: '1', MS: 500 },
      inputs: { DEG: { shadow: { type: 'math_number', fields: { NUM: 60 } } } }, next: { block: { type: 'hovis_wait',
      inputs: { MS: { shadow: { type: 'math_number', fields: { NUM: 300 } } } }, next: { block: { type: 'hovis_home', fields: { MS: 600 } } } } } } } } }] } },
      window.__blocks.workspace)`);
    await wait(500);
    await js('window.__blocks.runProgram()');
    await wait(700);
    await shot('8-blocks');
    await js("document.getElementById('prog-stop').click()");
    await js("window.__studio.setTab('robot')");
    await js("window.studio.call('connect', 'virtual', 115200)");
    await wait(500);
    await shot('9-robot');
    await yesToAll();
    await js("document.getElementById('download-btn').click()");
    await wait(4000);
    await shot('10-robot-downloaded');
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    app.once('quit', () => app.exit(process.exitCode ?? 0)); // quit() alone always ends with 0
    app.quit();
  }
}

module.exports = { run };
