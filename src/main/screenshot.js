// @ts-check
'use strict';
/**
 * Dev-only: walks the screens and saves PNGs (npm run screenshot). Needs HOVIS_DRSIM_DIR for the
 * HOVIS robots; STUDIO_DEMO_MOTION may point at a .dmt to load into the editor.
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
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(dir, `${name}.png`), image.toPNG());
    console.log(`saved ${name}.png`);
  };
  win.webContents.on('console-message', (event) => {
    // @ts-ignore
    const { level, message } = event;
    if (level === 'error' || level === 'warning') console.log(`[renderer ${level}] ${message}`);
  });
  try {
    await new Promise((r) => win.webContents.once('did-finish-load', r));
    win.setContentSize(1440, 900);
    await wait(2500);
    const robots = await js('window.__studio.state.robots.map((r) => r.id)');
    console.log('robots', robots.length);
    const pick = async (re) => {
      const id = robots.find((r) => re.test(r));
      if (!id) return false;
      await js(`window.__studio.selectRobot(${JSON.stringify(id)})`);
      await wait(1500);
      return true;
    };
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
      await js(`(() => { const s = window.__studio.state; s.motions.push({ name: ${JSON.stringify(m.name)}, file: '', motion: ${JSON.stringify(m)}, dirty: false });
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
    if (await pick(/hovis_Fighter/)) await shot('4-fighter');
    if (await pick(/humanoid_genie/)) await shot('5-genie');
    if (await pick(/humanoid_20_eco/)) await shot('6-eco');
    await pick(/genibo/);
    await js("document.querySelector('.joint[data-id=\"5\"] input[type=range]').value = -60; document.querySelector('.joint[data-id=\"5\"] input[type=range]').dispatchEvent(new Event('input'))");
    await wait(500);
    await shot('7-genibo');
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
    await js("window.confirm = () => true; document.getElementById('download-btn').click()");
    await wait(4000);
    await shot('10-robot-downloaded');
  } catch (err) {
    console.error(err);
  } finally {
    app.quit();
  }
}

module.exports = { run };
