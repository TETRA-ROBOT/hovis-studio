// @ts-check
'use strict';
/**
 * Dev-only: drives the UI through every screen with virtual servos and saves PNGs.
 *   npm run screenshot            (writes to ./screenshots)
 * Started by main.js only when PLAYGROUND_SCREENSHOT_DIR is set.
 */
const fs = require('node:fs/promises');
const path = require('node:path');
const { app } = require('electron');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(win, dir) {
  await fs.mkdir(dir, { recursive: true });
  const js = (code) => win.webContents.executeJavaScript(code);
  const shot = async (name) => {
    const image = await win.webContents.capturePage();
    await fs.writeFile(path.join(dir, `${name}.png`), image.toPNG());
    console.log(`saved ${name}.png`);
  };
  // Lessons scroll, so grow the window to the page height for one shot.
  const tallShot = async (name) => {
    const height = await js('Math.min(3600, document.documentElement.scrollHeight)');
    win.setContentSize(1280, Math.max(860, height));
    await wait(600);
    await shot(name);
    win.setContentSize(1280, 860);
    await wait(300);
  };
  win.webContents.on('console-message', (event) => {
    // @ts-ignore electron 35+: event carries level/message
    const { level, message } = event;
    if (level === 'error' || level === 'warning') console.log(`[renderer ${level}] ${message}`);
  });
  try {
    await new Promise((r) => win.webContents.once('did-finish-load', r));
    win.setContentSize(1280, 860);
    await wait(800);
    await shot('1-connect');
    await js("document.querySelector('.choice-real').click()");
    await wait(700);
    await shot('1b-serial');
    await js("[...document.querySelectorAll('.actions .btn')].find((b) => b.textContent.includes('←')).click()");
    await wait(300);
    await js("document.querySelector('.choice-sim').click()");
    await wait(600);
    await shot('2-scan');
    await wait(2500);
    await js("document.querySelectorAll('.servo-card')[1]?.querySelector('.color-dot[data-color=red]')?.click()");
    await js("window.playground.call('move', 1, 60, 600)");
    await js("window.playground.call('move', 3, -45, 600)");
    await js("window.playground.call('torque', 2, false)");
    await wait(1200);
    await shot('3-play');
    await js("window.__playground.go('teach')");
    await wait(500);
    await js("document.querySelector('.btn-snap').click()");
    await js("window.playground.call('moveMany', [{id:1,angle:-40},{id:2,angle:30},{id:3,angle:90}], 300)");
    await wait(700);
    await js("document.querySelector('.btn-snap').click()");
    await wait(400);
    await shot('4-teach');
    await js("window.__playground.state.learnLesson = 'connect'; window.__playground.go('learn')");
    await wait(800);
    await js("document.querySelectorAll('.learn-card details')[2]?.setAttribute('open', '')");
    await tallShot('11-learn-connect');
    await js("document.querySelectorAll('.learn-nav .seg')[1].click()");
    await wait(900);
    await js("document.querySelectorAll('.learn-card details')[2]?.setAttribute('open', '')");
    await tallShot('12-learn-power');
    await js("document.querySelectorAll('.learn-nav .seg')[2].click()");
    await wait(1000);
    await tallShot('13-learn-code');
    await js("window.__playground.state.settings.expert = true; window.__playground.go('care')");
    await wait(900);
    await shot('5-care');
    await js("window.__playground.go('lab')");
    await wait(900);
    await shot('7-lab-registers');
    await js("document.querySelectorAll('.lab-nav .seg')[1].click()");
    await wait(300);
    await js("[...document.querySelectorAll('.lab-side .btn-primary')].find((b) => b.textContent.includes('🔁')).click()");
    await wait(4500);
    await shot('8-lab-graph');
    await js("document.querySelectorAll('.lab-nav .seg')[2].click()");
    await wait(300);
    await js("document.querySelector('.lab-side .btn-big').click()");
    await wait(4000);
    await shot('9-lab-aging');
    await js("document.querySelector('.lab-side .btn-big').click()");
    await js("document.querySelectorAll('.lab-nav .seg')[3].click()");
    await wait(300);
    await js("document.querySelector('.chart-toggles, .lab-toolbar input[type=checkbox]').click()");
    await wait(1500);
    await shot('10-lab-console');
    await js("window.__playground.state.settings.lang = 'en'; window.__playground.applySettings(); window.__playground.go('play')");
    await wait(600);
    await shot('6-play-en');
    await js("window.__playground.state.learnLesson = 'code'; window.__playground.go('learn')");
    await wait(1000);
    await shot('14-learn-en');
  } catch (error) {
    console.error('screenshot failed:', error);
    process.exitCode = 1;
  }
  app.quit();
}

module.exports = { run };
